<?php

namespace App\Http\Resources;

use App\Models\EventBroadcast;
use App\Support\BroadcastAudiences;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * @mixin EventBroadcast
 */
class EventBroadcastResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        // Derived from the recipient rows, never stored: there is no `status`
        // column precisely so these three numbers cannot be contradicted by a
        // fourth. The client phrases them ("Terkirim 412 dari 418"); the server
        // does not pre-chew it into a word, because "selesai" and "412 of 418
        // with 6 failures" are different things to whoever has to act.
        $progress = $this->progress();

        return [
            'id' => $this->id,
            'subject' => $this->subject,
            'body' => $this->body,
            // Resolved to labels here rather than in the client: the keys are a
            // server catalogue, and a second table of labels on the client would
            // be the thing that drifts — the same call formatPlanFeature() makes
            // about feature labels.
            'audiences' => collect($this->audiences ?? [])
                ->map(fn (string $key): array => [
                    'key' => $key,
                    // A key whose catalogue entry is gone keeps its raw value
                    // rather than vanishing — the retired-plan precedent: a
                    // letter that went out is a fact, and a log row that quietly
                    // drops the audience it was sent to is worse than an
                    // unfamiliar string.
                    'label' => BroadcastAudiences::label($key) ?? $key,
                ])
                ->values(),
            'recipients_total' => $this->recipients_total,
            'skipped_no_email' => $this->skipped_no_email,
            'pending_count' => $progress['pending'],
            'sent_count' => $progress['sent'],
            'failed_count' => $progress['failed'],
            'author_name' => $this->whenLoaded('author', fn () => $this->author?->full_name),
            'created_at' => $this->created_at,
        ];
    }
}
