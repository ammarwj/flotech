<?php

namespace App\Http\Resources;

use App\Models\User;
use App\Support\Presence;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * A logged-in user with their active device sessions, for the admin "Sesi Aktif"
 * page. Expects the `refreshTokens` relation to be eager-loaded already, filtered
 * to the active (non-revoked, non-expired) sessions.
 *
 * @mixin User
 */
class ActiveSessionResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        // Threshold lives in Presence, not here: EventOperatorResource reads
        // the same one, and two spellings of "online" would let this page and
        // the organizer's operators page disagree about the same person.
        $online = Presence::isOnline($this->resource);

        // Collapse token churn into real devices: rotation and repeated logins
        // (without logout) leave many active tokens for the same browser/IP. Keep
        // the most recent token per (ip, device) so the list reads as devices, not
        // raw sessions.
        $devices = $this->refreshTokens
            ->sortByDesc('created_at')
            ->unique(fn ($token) => $token->ip_address.'|'.$token->device_info)
            ->values();

        return [
            'id' => $this->id,
            'full_name' => $this->full_name,
            'email' => $this->email,
            'role' => $this->role,
            'avatar_url' => $this->avatar_url,
            'online' => $online,
            'last_seen_at' => $this->last_seen_at?->toIso8601String(),
            'session_count' => $devices->count(),
            'sessions' => $devices->map(fn ($token) => [
                'id' => $token->id,
                'device_info' => $token->device_info,   // raw user-agent
                'ip_address' => $token->ip_address,
                'login_at' => $token->created_at?->toIso8601String(),
            ])->values(),
        ];
    }
}
