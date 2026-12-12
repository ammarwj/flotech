<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * One address one broadcast was written to — the send queue and the log in the
 * same row.
 *
 * `status` is written only after the transport has taken the message, the same
 * call SendCertificateJob documents: a failed send has to leave the row
 * re-sendable rather than marked delivered. The unique index on
 * `(broadcast_id, email)` is what makes a retried worker safe.
 */
class EventBroadcastRecipient extends Model
{
    use HasUuids;

    protected $fillable = [
        'broadcast_id',
        'email',
        'name',
        'audience',
        'status',
        'error',
        'sent_at',
    ];

    protected function casts(): array
    {
        return [
            'sent_at' => 'datetime',
        ];
    }

    public function broadcast(): BelongsTo
    {
        return $this->belongsTo(EventBroadcast::class, 'broadcast_id');
    }

    /** Rows a worker may still send. */
    public function scopePending(Builder $query): Builder
    {
        return $query->where('status', 'pending');
    }

    public function markSent(): void
    {
        $this->update(['status' => 'sent', 'error' => null, 'sent_at' => Carbon::now()]);
    }

    /**
     * Record a refusal from the transport.
     *
     * The message is truncated: a provider can return a wall of SMTP text, and
     * the column is read by an organizer, not a log aggregator.
     */
    public function markFailed(string $error): void
    {
        $this->update(['status' => 'failed', 'error' => mb_substr($error, 0, 500)]);
    }
}
