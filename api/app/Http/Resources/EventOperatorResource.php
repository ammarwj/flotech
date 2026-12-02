<?php

namespace App\Http\Resources;

use App\Support\Presence;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * @mixin \App\Models\EventOperator
 */
class EventOperatorResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'event_id' => $this->event_id,
            'user' => [
                'id' => $this->user->id,
                'full_name' => $this->user->full_name,
                'email' => $this->user->email,
                // The decision itself, not the ingredients. A client that
                // compared `last_seen_at` to its own clock would be a second
                // reader of Presence::ONLINE_MINUTES — and it reads a clock
                // the server does not control, so a phone an hour out of sync
                // would paint every operator online. `last_seen_at` ships
                // beside it only for the "Aktif 3 menit lalu" wording, which
                // is relative and so cannot contradict the badge.
                'online' => Presence::isOnline($this->user),
                'last_seen_at' => $this->user->last_seen_at?->toIso8601String(),
            ],
            'can_ticketing' => $this->can_ticketing,
            'can_scheduling' => $this->can_scheduling,
            'can_registration' => $this->can_registration,
            'can_documents' => $this->can_documents,
            'invited_by' => $this->invitedBy?->full_name,
            'created_at' => $this->created_at,
        ];
    }
}
