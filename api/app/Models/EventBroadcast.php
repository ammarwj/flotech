<?php

namespace App\Models;

use App\Support\HtmlSanitizer;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * One announcement an organizer sent to one event's participants.
 *
 * There is no `status` column and no `sent_at`: both are derived from the
 * recipient rows (see `progress()`), because a column that can disagree with the
 * count of its own children is the stored-ban mistake with another name. The
 * resource publishes the three counts and lets the client phrase it.
 */
class EventBroadcast extends Model
{
    use HasUuids;

    protected $fillable = [
        'event_id',
        'created_by',
        'subject',
        'body',
        'audiences',
        'recipients_total',
        'skipped_no_email',
    ];

    protected function casts(): array
    {
        return [
            'audiences' => 'array',
            'recipients_total' => 'integer',
            'skipped_no_email' => 'integer',
        ];
    }

    /**
     * The letter is rich text, and it is sanitised on WRITE.
     *
     * The same invariant `events.description` is written under, and the same
     * mechanism: the column holds only what has been through
     * `App\Support\HtmlSanitizer`, so the mail view, the organizer's history
     * list and anything added later are safe without knowing this exists. A
     * filter on the read side would have to be remembered at each of them, and
     * the one that forgets is the one that mails an injected tag to every
     * participant.
     *
     * On the attribute rather than in the service for the reason written on
     * `Event::description()`: a column with several writers — a resend, a draft,
     * a console fix — must not depend on each of them remembering.
     */
    protected function body(): Attribute
    {
        return Attribute::set(fn (?string $value) => [
            'body' => $value === null ? null : HtmlSanitizer::clean($value),
        ]);
    }

    public function event(): BelongsTo
    {
        return $this->belongsTo(Event::class);
    }

    public function author(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function recipients(): HasMany
    {
        return $this->hasMany(EventBroadcastRecipient::class, 'broadcast_id');
    }

    /**
     * How far along this send is, counted from the rows themselves.
     *
     * One grouped query rather than three counts, and asked here rather than in
     * the resource so the organizer's list and any future reader cannot phrase
     * the same three numbers from different queries.
     *
     * @return array{pending: int, sent: int, failed: int}
     */
    public function progress(): array
    {
        $counts = $this->recipients()
            ->selectRaw('status, count(*) as total')
            ->groupBy('status')
            ->pluck('total', 'status');

        return [
            'pending' => (int) ($counts['pending'] ?? 0),
            'sent' => (int) ($counts['sent'] ?? 0),
            'failed' => (int) ($counts['failed'] ?? 0),
        ];
    }
}
