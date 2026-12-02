<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * A sport an event can be held in. Rows here replace what used to be the
 * hardcoded Sports/SportStats/MatchScoring constants, so a new sport is added
 * from the admin panel rather than a deploy.
 */
class Sport extends Model
{
    use HasUuids;

    /**
     * How a match is scored — and whether there is a match at all.
     *
     * Two of the four answers are not scoring styles, and that is the point of
     * keeping this one column: it says what *shape* of event the sport holds.
     *
     * - `goal`/`set` — fixtures, a table, a bracket, team entries, tickets.
     * - `none` — no fixture, no table, no bracket (a fun run, a charity ride).
     *   Its entrants live in `race_categories`/`race_entries` and carry a QR of
     *   their own, so it sells no spectator tickets at all.
     * - `ticket` — no fixture and no entrants either: spectator tickets *are*
     *   the whole event (a closing ceremony, a gala, a seminar).
     *
     * One column rather than a separate `is_competitive` boolean or an
     * `events.event_kind` beside it, because either would be a second reader of
     * a question this column already answers, and the two would drift the way
     * two readers of `stage` did.
     *
     * Two gates read it, and `ticket` is the case that proved they are **two
     * different questions**: `Catalog::isCompetitive()` answers "is there
     * anything to schedule, rank or score here?" and `Catalog::sellsTickets()`
     * answers "may this event sell spectator tickets?". They agreed for all
     * twelve sports that predate `ticket`, which is exactly why folding them
     * was safe until it wasn't. Every other gate reads `scoring` **positively**
     * (`=== 'goal'` in MatchClockRules/SquadRules) — never `! isSetBased()` or
     * `!== 'none'`, both of which let a new value through as enabled.
     *
     * SportRequest validates against this constant, so widening it here is the
     * whole of the server-side change.
     */
    public const SCORING = ['goal', 'set', 'none', 'ticket'];

    /** What a single entrant is: one player, a pair, or a squad. */
    public const MODES = ['single', 'double', 'team'];

    protected $fillable = [
        'slug',
        'name',
        'color',
        'icon',
        'scoring',
        'participant_modes',
        'discipline_config',
        'period_config',
        'squad_config',
        'default_match_minutes',
        'is_active',
        'sort_order',
    ];

    protected function casts(): array
    {
        return [
            'participant_modes' => 'array',
            'discipline_config' => 'array',
            'period_config' => 'array',
            'squad_config' => 'array',
            'default_match_minutes' => 'integer',
            'is_active' => 'boolean',
            'sort_order' => 'integer',
        ];
    }

    /**
     * Squad-only unless the admin said otherwise — a sport predating this column
     * fields teams, never lone players.
     *
     * @return array<int, string>
     */
    public function participantModes(): array
    {
        return $this->participant_modes ?: ['team'];
    }

    public function supportsMode(string $mode): bool
    {
        return in_array($mode, $this->participantModes(), true);
    }

    /**
     * This sport's default card thresholds. Empty means "no opinion" — the
     * fallbacks in DisciplineRules::DEFAULTS apply — which is also what a sport
     * that books nobody returns.
     *
     * @return array<string, mixed>
     */
    public function disciplineConfig(): array
    {
        return $this->discipline_config ?: [];
    }

    /**
     * Bentuk babak cabang ini. Kosong berarti "tidak berpendapat" — fallback di
     * MatchClockRules::DEFAULTS yang berlaku — dan itu juga yang dikembalikan
     * cabang set, yang tidak punya babak sama sekali.
     *
     * @return array<string, mixed>
     */
    public function periodConfig(): array
    {
        return $this->period_config ?: [];
    }

    /**
     * Bentuk susunan pemain cabang ini. Kosong berarti "tidak berpendapat" —
     * fallback di `SquadRules::DEFAULTS` yang berlaku — dan itu juga yang
     * dikembalikan cabang set, yang tidak menurunkan inti/cadangan sama sekali.
     *
     * @return array<string, mixed>
     */
    public function squadConfig(): array
    {
        return $this->squad_config ?: [];
    }

    public function stats(): HasMany
    {
        return $this->hasMany(SportStat::class)->orderBy('sort_order');
    }

    public function positions(): HasMany
    {
        return $this->hasMany(SportPosition::class)->orderBy('sort_order');
    }

    public function officialRoles(): HasMany
    {
        return $this->hasMany(SportOfficialRole::class)->orderBy('sort_order');
    }

    public function isSetBased(): bool
    {
        return $this->scoring === 'set';
    }
}
