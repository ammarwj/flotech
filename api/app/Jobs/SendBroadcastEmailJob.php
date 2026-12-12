<?php

namespace App\Jobs;

use App\Mail\EventBroadcastMail;
use App\Models\EventBroadcastRecipient;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Mail;
use Throwable;

/**
 * Posts one broadcast to one address.
 *
 * Takes the recipient **id**, not the model: SerializesModels would re-fetch the
 * row anyway, and an id keeps the payload small for the thousand of these a big
 * event queues at once.
 *
 * `pending` is re-checked after the row is loaded, which is the second half of
 * the idempotency the unique index starts: a worker killed after the transport
 * accepted the message but before `markSent()` committed will run again, and
 * without the check the organizer's participants get the letter twice. A row
 * that is no longer pending is silently done.
 *
 * `sendNow()`, not `send()` — EventBroadcastMail is ShouldQueue, so a plain
 * send would re-queue the mail and return before transport, marking a letter
 * sent that has not gone out. The same reason SendCertificateJob gives.
 */
class SendBroadcastEmailJob implements ShouldQueue
{
    use Queueable;

    /**
     * Three attempts with a widening wait: provider throttling is the common
     * failure here, and a letter that did not go out is worth retrying — unlike
     * a validation error, which will fail the same way forever.
     */
    public int $tries = 3;

    /** @var list<int> */
    public array $backoff = [30, 300];

    public function __construct(public string $recipientId) {}

    public function handle(): void
    {
        $recipient = EventBroadcastRecipient::with('broadcast.event.organization')->find($this->recipientId);

        if (! $recipient || $recipient->status !== 'pending' || ! $recipient->broadcast) {
            return;
        }

        Mail::to($recipient->email)->sendNow(new EventBroadcastMail($recipient));

        $recipient->markSent();
    }

    /**
     * Only once the queue has given up — and that is why the exception is not
     * caught in handle() to mark the row there.
     *
     * Writing `failed` on the first throw would fight the retry it is paired
     * with: the next attempt reads the row, finds it no longer `pending`, and
     * returns having sent nothing. The row stays pending between attempts so a
     * throttled provider gets its second chance, and only this hook — which
     * runs after the last one — records the address that could not be reached.
     */
    public function failed(Throwable $e): void
    {
        EventBroadcastRecipient::find($this->recipientId)?->markFailed($e->getMessage());
    }
}
