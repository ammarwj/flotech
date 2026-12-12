<?php

namespace App\Services;

use App\Jobs\SendBroadcastEmailJob;
use App\Models\Event;
use App\Models\EventBroadcast;
use App\Models\EventBroadcastRecipient;
use App\Models\User;
use App\Support\BroadcastAudiences;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The only thing that turns ticked audiences into letters.
 *
 * `preview()` and `create()` resolve the audience through **one** method, which
 * is the `plan-orders/discount-preview` pattern: a count the organizer read on
 * screen and a set the sender actually used must come from the same query, or
 * the confirmation dialog quotes a number nobody was ever going to receive.
 */
class EventBroadcastService
{
    /**
     * What ticking these keys would reach, right now.
     *
     * @param  list<string>  $keys
     * @return array{
     *   audiences: list<array{key: string, label: string, count: int, skipped: int}>,
     *   recipients: int,
     *   skipped_no_email: int,
     * }
     */
    public function preview(Event $event, array $keys): array
    {
        $resolved = $this->resolve($event, $keys);

        return [
            'audiences' => $resolved['audiences'],
            'recipients' => count($resolved['recipients']),
            'skipped_no_email' => $resolved['skipped_no_email'],
        ];
    }

    /**
     * Every audience this event can be written to, each counted on its own.
     *
     * Each rail is resolved alone rather than together, which is why these
     * numbers are not expected to add up to a `preview()` total: counted alone
     * there is nobody to deduplicate against, so the checkbox says what that
     * rail holds, and the preview says what the ticked set actually reaches. Two
     * different questions — the screen labels them as such rather than printing
     * one number twice.
     *
     * @return list<array{key: string, label: string, group: string, count: int, skipped: int}>
     */
    public function summary(Event $event): array
    {
        $out = [];

        foreach (BroadcastAudiences::availableFor($event) as $key => $entry) {
            $resolved = $this->resolve($event, [$key]);

            $out[] = [
                'key' => $key,
                'label' => $entry['label'],
                'group' => $entry['group'],
                'count' => count($resolved['recipients']),
                'skipped' => $resolved['skipped_no_email'],
            ];
        }

        return $out;
    }

    /**
     * Write the broadcast and queue it.
     *
     * The recipient rows are a **snapshot**: they are written inside the same
     * transaction as the broadcast, and the workers read those rows rather than
     * asking the audience again. The audience moves continuously — a team pays
     * its invoice in the same minute — so resolving a second time in the job
     * would make "terkirim ke 412" a statement about a set that no longer
     * exists. Same call `withdrawals` makes about its bank details.
     *
     * Jobs are dispatched `afterCommit` so a rolled-back transaction cannot
     * leave a worker looking for rows that were never written.
     *
     * @param  list<string>  $keys
     */
    public function create(Event $event, ?User $author, string $subject, string $body, array $keys): EventBroadcast
    {
        $resolved = $this->resolve($event, $keys);

        return DB::transaction(function () use ($event, $author, $subject, $body, $resolved) {
            $broadcast = EventBroadcast::create([
                'event_id' => $event->id,
                'created_by' => $author?->id,
                'subject' => $subject,
                'body' => $body,
                // Stored in the catalogue's order, not the payload's, so the log
                // reads the same way the dedupe ran.
                'audiences' => array_column($resolved['audiences'], 'key'),
                'recipients_total' => count($resolved['recipients']),
                'skipped_no_email' => $resolved['skipped_no_email'],
            ]);

            $now = Carbon::now();

            // Chunked because an event with two thousand buyers is one insert
            // otherwise, and Postgres' parameter limit is counted per statement,
            // not per row.
            foreach (array_chunk($resolved['recipients'], 500) as $chunk) {
                EventBroadcastRecipient::insert(array_map(fn (array $row): array => [
                    'id' => (string) Str::uuid7(),
                    'broadcast_id' => $broadcast->id,
                    'email' => $row['email'],
                    'name' => $row['name'],
                    'audience' => $row['audience'],
                    'status' => 'pending',
                    'created_at' => $now,
                    'updated_at' => $now,
                ], $chunk));
            }

            // One job per address, the SendCertificateJob shape: a transport
            // refusal then fails and retries that one letter instead of a
            // thousand-recipient job that cannot say where it stopped.
            $broadcast->recipients()->pending()->select('id')->chunkById(500, function ($rows) {
                foreach ($rows as $row) {
                    SendBroadcastEmailJob::dispatch($row->id)->afterCommit();
                }
            });

            return $broadcast;
        });
    }

    /**
     * The audience, deduplicated, with each address attributed to the first rail
     * that claimed it.
     *
     * Dedupe runs in catalogue order rather than payload order so two organizers
     * ticking the same boxes in a different sequence get the same attribution.
     * Addresses are lowercased, because the unique index that enforces
     * "one letter per person" is case-sensitive in Postgres while mailboxes are
     * not — `Budi@x.com` and `budi@x.com` are one person and would otherwise be
     * two rows.
     *
     * @param  list<string>  $keys
     * @return array{
     *   audiences: list<array{key: string, label: string, count: int, skipped: int}>,
     *   recipients: list<array{email: string, name: ?string, audience: string}>,
     *   skipped_no_email: int,
     * }
     */
    protected function resolve(Event $event, array $keys): array
    {
        $catalog = BroadcastAudiences::availableFor($event);

        $seen = [];
        $recipients = [];
        $audiences = [];
        $skipped = 0;

        foreach ($catalog as $key => $entry) {
            if (! in_array($key, $keys, true)) {
                continue;
            }

            $result = ($entry['resolve'])($event);
            $added = 0;

            foreach ($result['recipients'] as $row) {
                $email = mb_strtolower(trim($row['email']));

                if ($email === '' || isset($seen[$email])) {
                    continue;
                }

                $seen[$email] = true;
                $recipients[] = ['email' => $email, 'name' => $row['name'], 'audience' => $key];
                $added++;
            }

            $audiences[] = [
                'key' => $key,
                'label' => $entry['label'],
                // What this rail contributed *after* dedupe, which is the number
                // that explains the total. A raw per-rail count would not add up
                // to it, and an organizer reading two numbers that disagree
                // trusts neither.
                'count' => $added,
                'skipped' => $result['skipped'],
            ];

            $skipped += $result['skipped'];
        }

        return [
            'audiences' => $audiences,
            'recipients' => $recipients,
            'skipped_no_email' => $skipped,
        ];
    }
}
