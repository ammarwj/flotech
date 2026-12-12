<?php

namespace App\Http\Resources;

use App\Models\EventBroadcastRecipient;
use App\Support\BroadcastAudiences;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * One address a broadcast was written to.
 *
 * `audience` is published as a label, not a raw key, for the reason
 * `EventBroadcastResource` already gives: `BroadcastAudiences` is the only thing
 * that knows what `teams_unpaid` is called, and a second spelling in the client
 * drifts the moment a label is edited. An unknown key keeps its raw value rather
 * than rendering blank — a row written before a key was retired should still say
 * which rail carried it.
 *
 * `error` is deliberately included. The whole reason this dialog exists is the
 * handful of addresses that did not arrive, and "gagal" with no reason attached
 * sends the organizer to a support thread to ask what we already know.
 *
 * @mixin EventBroadcastRecipient
 */
class EventBroadcastRecipientResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'email' => $this->email,
            'name' => $this->name,
            'audience' => $this->audience,
            'audience_label' => BroadcastAudiences::label($this->audience) ?? $this->audience,
            'status' => $this->status,
            'error' => $this->error,
            'sent_at' => $this->sent_at?->toIso8601String(),
        ];
    }
}
