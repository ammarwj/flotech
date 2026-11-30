<?php

namespace App\Http\Resources;

use App\Models\Sport;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * @mixin Sport
 */
class SportResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'slug' => $this->slug,
            'name' => $this->name,
            'color' => $this->color,
            'icon' => $this->icon,
            'scoring' => $this->scoring,
            'participant_modes' => $this->participantModes(),
            // Cast so an empty rulebook serializes as {} and the admin form can
            // bind to it, rather than arriving as [].
            'discipline_config' => (object) $this->disciplineConfig(),
            // Null, bukan {}, dan bedanya dibaca form: cabang berskor set memang
            // tidak punya babak sama sekali, sementara {} berarti "punya, tapi
            // ikut default". `MatchClockRules::enabled` menjawab yang pertama
            // dari `scoring`, jadi yang tersimpan null tetap null di sini.
            'period_config' => $this->periodConfig() ? (object) $this->periodConfig() : null,
            // Bentuk dan alasan yang sama dengan `period_config` di atas: null
            // berarti cabang ini tidak menurunkan susunan pemain sama sekali,
            // {} berarti punya tapi ikut default.
            'squad_config' => $this->squadConfig() ? (object) $this->squadConfig() : null,
            'default_match_minutes' => (int) $this->default_match_minutes,
            'is_active' => (bool) $this->is_active,
            'sort_order' => (int) $this->sort_order,
            'stats' => $this->whenLoaded('stats', fn () => $this->stats->map(fn ($s) => [
                'id' => $s->id,
                'stat_key' => $s->stat_key,
                'label' => $s->label,
                'short' => $s->short,
                'role' => $s->role,
                'allows_negative' => $s->allowsNegative(),
                'fair_play_weight' => (int) $s->fair_play_weight,
                'sort_order' => (int) $s->sort_order,
            ])),
            'positions' => $this->whenLoaded('positions', fn () => $this->positions->map(fn ($p) => [
                'id' => $p->id,
                'position_key' => $p->position_key,
                'label' => $p->label,
                'sort_order' => (int) $p->sort_order,
            ])),
            'official_roles' => $this->whenLoaded('officialRoles', fn () => $this->officialRoles->map(fn ($r) => [
                'id' => $r->id,
                'role_key' => $r->role_key,
                'label' => $r->label,
                'sort_order' => (int) $r->sort_order,
            ])),
        ];
    }
}
