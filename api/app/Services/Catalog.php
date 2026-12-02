<?php

namespace App\Services;

use App\Models\ConfigOption;
use App\Models\Sport;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;

/**
 * The single reader for admin-managed configuration: sports (and their stat
 * columns) plus the reference options — tournament formats, tiebreakers, draw
 * methods, knockout rounds, sponsor tiers.
 *
 * Read on nearly every request (validation rules, standings, schedule), so it's
 * cached wholesale and flushed explicitly on every admin write and by the
 * seeders. Flushing is explicit rather than via model events because
 * DatabaseSeeder runs WithoutModelEvents.
 */
class Catalog
{
    private const KEY = 'catalog';

    /** @var array<string, mixed>|null in-request memo */
    private static ?array $memo = null;

    public static function flush(): void
    {
        self::$memo = null;
        Cache::forget(self::KEY);
    }

    /**
     * @return array{sports: array<int, array<string, mixed>>, options: array<string, array<int, array<string, mixed>>>}
     */
    public static function data(): array
    {
        if (self::$memo !== null) {
            return self::$memo;
        }

        return self::$memo = Cache::rememberForever(self::KEY, function () {
            $sports = Sport::with(['stats', 'positions', 'officialRoles'])
                ->where('is_active', true)
                ->orderBy('sort_order')
                ->get()
                ->map(fn (Sport $s) => [
                    'slug' => $s->slug,
                    'name' => $s->name,
                    'color' => $s->color,
                    'icon' => $s->icon,
                    'scoring' => $s->scoring,
                    'participant_modes' => $s->participantModes(),
                    'discipline_config' => $s->disciplineConfig(),
                    'period_config' => $s->periodConfig(),
                    'squad_config' => $s->squadConfig(),
                    'default_match_minutes' => $s->default_match_minutes,
                    'stats' => $s->stats->map(fn ($stat) => [
                        'key' => $stat->stat_key,
                        'label' => $stat->label,
                        'short' => $stat->short,
                        'role' => $stat->role,
                        'allows_negative' => $stat->allowsNegative(),
                        'fair_play_weight' => $stat->fair_play_weight,
                    ])->values()->all(),
                    'positions' => $s->positions->map(fn ($position) => [
                        'key' => $position->position_key,
                        'label' => $position->label,
                    ])->values()->all(),
                    'official_roles' => $s->officialRoles->map(fn ($role) => [
                        'key' => $role->role_key,
                        'label' => $role->label,
                    ])->values()->all(),
                ])
                ->values()
                ->all();

            $options = ConfigOption::where('is_active', true)
                ->orderBy('sort_order')
                ->get()
                ->groupBy('group')
                ->map(fn ($rows) => $rows->map(fn (ConfigOption $o) => [
                    'key' => $o->key,
                    'label' => $o->label,
                    'description' => $o->description,
                    'meta' => $o->meta ?? [],
                ])->values()->all())
                ->all();

            return ['sports' => $sports, 'options' => $options];
        });
    }

    // ---- Sports ----

    /**
     * @return Collection<int, array<string, mixed>>
     */
    public static function sports(): Collection
    {
        return collect(self::data()['sports']);
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function sport(?string $slug): ?array
    {
        return self::sports()->firstWhere('slug', $slug);
    }

    /**
     * The stat columns of a sport, primary first. Empty for an unknown sport.
     *
     * @return array<int, array{key: string, label: string, short: string, role: ?string, allows_negative: bool, fair_play_weight: int}>
     */
    public static function statColumns(?string $slug): array
    {
        return self::sport($slug)['stats'] ?? [];
    }

    /**
     * The lowest value a stat may be typed as: 0 normally, −999 for the few
     * that run both ways (basketball's efisiensi, index).
     *
     * The one answerer, read off the catalog's own flag rather than a stat_key
     * literal — an admin renames keys from /admin/sports, and a sport whose
     * column is called `efisiensi_tim` would silently lose its minus sign. The
     * write door and the editor both ask this, so the floor the form offers
     * cannot differ from the floor the API enforces.
     */
    public static function statFloor(?string $slug, string $key): int
    {
        foreach (self::statColumns($slug) as $stat) {
            if ($stat['key'] === $key) {
                return ($stat['allows_negative'] ?? false) ? -999 : 0;
            }
        }

        return 0;
    }

    /**
     * @return array<int, string>
     */
    public static function statKeys(?string $slug): array
    {
        return array_column(self::statColumns($slug), 'key');
    }

    /** The stat the leaderboard ranks by. */
    public static function primaryStatKey(?string $slug): ?string
    {
        return self::statColumns($slug)[0]['key'] ?? null;
    }

    /** The stat key carrying a role ('goal' / 'assist'), if the sport tracks it. */
    public static function statKeyForRole(?string $slug, string $role): ?string
    {
        foreach (self::statColumns($slug) as $stat) {
            if ($stat['role'] === $role) {
                return $stat['key'];
            }
        }

        return null;
    }

    /**
     * This sport's default card thresholds, as stored. Empty means the fallbacks
     * in DisciplineRules::DEFAULTS apply — and note that empty is *not* the same
     * as "this sport has no cards": that question is answered by whether a stat
     * carries the 'yellow' or 'red' role.
     *
     * @return array<string, mixed>
     */
    public static function disciplineConfig(?string $slug): array
    {
        return self::sport($slug)['discipline_config'] ?? [];
    }

    /**
     * This sport's default period shape, as stored. Empty means the fallbacks in
     * MatchClockRules::DEFAULTS apply — and empty is *not* the same as "this
     * sport has no clock": that question is answered by `scoring`, since a set
     * sport counts games rather than minutes.
     *
     * @return array<string, mixed>
     */
    public static function periodConfig(?string $slug): array
    {
        return self::sport($slug)['period_config'] ?? [];
    }

    /**
     * This sport's default squad shape, as stored. Empty means the fallbacks in
     * SquadRules::DEFAULTS apply — and, exactly as above, empty is *not* the
     * same as "this sport has no team sheet": that question is answered by
     * `scoring` too, and by the same gate, on purpose.
     *
     * @return array<string, mixed>
     */
    public static function squadConfig(?string $slug): array
    {
        return self::sport($slug)['squad_config'] ?? [];
    }

    /** stat_key => disciplinary weight, for the fair-play tiebreaker. */
    public static function fairPlayWeights(?string $slug): array
    {
        $out = [];
        foreach (self::statColumns($slug) as $stat) {
            if ((int) $stat['fair_play_weight'] > 0) {
                $out[$stat['key']] = (int) $stat['fair_play_weight'];
            }
        }

        return $out;
    }

    /**
     * The positions a player of this sport can hold. Empty for an unknown sport
     * — and for one the admin hasn't given any, which means no position may be
     * set on its rosters at all.
     *
     * @return array<int, array{key: string, label: string}>
     */
    public static function positions(?string $slug): array
    {
        return self::sport($slug)['positions'] ?? [];
    }

    /**
     * @return array<int, string>
     */
    public static function positionKeys(?string $slug): array
    {
        return array_column(self::positions($slug), 'key');
    }

    /**
     * The human label behind a stored position key, or null when there is
     * none — same reasoning as officialRoleLabel(): the key is a slug nobody
     * typed, so printing it raw looks like a bug. Callers decide the fallback.
     */
    public static function positionLabel(?string $slug, ?string $key): ?string
    {
        if ($key === null || $key === '') {
            return null;
        }

        foreach (self::positions($slug) as $position) {
            if ($position['key'] === $key) {
                return $position['label'];
            }
        }

        return null;
    }

    /**
     * The roles a team official of this sport can hold. Empty for an unknown
     * sport and for one the admin hasn't given any — an official may still be
     * named there, they just carry no role, the same way a position works.
     *
     * @return array<int, array{key: string, label: string}>
     */
    public static function officialRoles(?string $slug): array
    {
        return self::sport($slug)['official_roles'] ?? [];
    }

    /**
     * @return array<int, string>
     */
    public static function officialRoleKeys(?string $slug): array
    {
        return array_column(self::officialRoles($slug), 'key');
    }

    /**
     * The human label behind a stored role key, or null when there is none —
     * the sport has no catalogue, the official carries no role, or the key was
     * renamed out from under an old row.
     *
     * Null rather than the raw key: the key is a slug the organizer never typed
     * ("head_coach"), and printing it on an ID card looks like a bug. Callers
     * decide what an unlabelled official is called.
     */
    public static function officialRoleLabel(?string $slug, ?string $key): ?string
    {
        if ($key === null || $key === '') {
            return null;
        }

        foreach (self::officialRoles($slug) as $role) {
            if ($role['key'] === $key) {
                return $role['label'];
            }
        }

        return null;
    }

    /**
     * How this sport is scored, or null when nothing defines it.
     *
     * Null rather than a guess, unlike isSetBased() below: the three gates that
     * ask this have to be able to tell "no such sport" from "a sport that holds
     * no matches", and a default would answer both the same way.
     */
    public static function scoringOf(?string $slug): ?string
    {
        return self::sport($slug)['scoring'] ?? null;
    }

    public static function isSetBased(?string $slug): bool
    {
        return (self::sport($slug)['scoring'] ?? 'goal') === 'set';
    }

    /**
     * Whether this sport holds matches at all.
     *
     * The landing place for every gate that wants to ask "is there anything to
     * schedule, rank or score here?", and it exists because isSetBased() above
     * **defaults to `goal`** for an unknown sport. That default is a safe answer
     * to its own question and a dangerous one to this one: a gate written as
     * `! isSetBased($slug)` reads a fun run as a running-score sport and
     * switches on the clock and the team sheet for an entrant who has no
     * players at all. Both gates that were written that way now read `scoring`
     * positively instead (see MatchClockRules and SquadRules), and this is where
     * the next one lands rather than growing a third copy of the negation.
     *
     * **Not the ticket gate.** It was, for as long as there were only twelve
     * sports — see sellsTickets() below for why that stopped being true.
     */
    public static function isCompetitive(?string $slug): bool
    {
        return in_array(self::scoringOf($slug), ['goal', 'set'], true);
    }

    /**
     * Whether this sport may sell spectator tickets.
     *
     * A second question, and keeping it separate from isCompetitive() above is
     * load-bearing: the two were one function until `scoring: 'ticket'` existed,
     * agreeing for every sport because none of them could answer them
     * differently. A fun run has nothing to schedule *and* no gated venue to
     * sell a seat to — its runners carry their own QR, minted by markPaid() and
     * scanned at /race-scan. An Acara Umum has nothing to schedule either, and
     * tickets are the entire event.
     *
     * Folded back together, the ticket gate would 422 the one kind of event
     * whose whole purpose is the ticket gate — with a message pointing at a
     * Peserta Lomba page it does not have.
     *
     * Spelled as a positive list for the reason the docblock above gives: the
     * negation (`!== 'none'`) would have admitted `ticket` silently, and will
     * admit whatever the fifth value turns out to be.
     */
    public static function sellsTickets(?string $slug): bool
    {
        return in_array(self::scoringOf($slug), ['goal', 'set', 'ticket'], true);
    }

    /**
     * Whether anybody registers for this sport at all.
     *
     * The third question, and the three are genuinely independent rather than a
     * flag and its two negations: a competition answers yes to all of them, a
     * fun run takes entrants and sells no ticket, and an Acara Umum sells
     * tickets and takes no entrant. Each pair of sports agrees on two of the
     * three, which is why one gate could stand in for another for twelve sports
     * and then quietly stop.
     *
     * Read by **both** halves of the pair the public page needs —
     * `Event::registrationIsPubliclyOpen()` and the
     * `online_registration_enabled` flag in PublicEventResource — so an event
     * nobody can register for never advertises a form and never announces one as
     * closed either. One reader was not enough, and the gap was visible on the
     * page: with only the first, an Acara Umum printed "Pendaftaran ditutup"
     * over a door that never existed. Both reading this function is what keeps
     * them from disagreeing about whether there is a door at all.
     *
     * The window columns are untouched for every kind: this says the door does
     * not exist, not that it is shut. The organizer's own entry path
     * (`isRegistrationOpen()`) stays open, the same asymmetry
     * `online_registration` already documents.
     */
    public static function takesEntrants(?string $slug): bool
    {
        return in_array(self::scoringOf($slug), ['goal', 'set', 'none'], true);
    }

    /**
     * The entrant shapes this sport can be run with. Squad-only for an unknown
     * sport, which is the safe answer: it is what every category already is.
     *
     * @return array<int, string>
     */
    public static function participantModes(?string $slug): array
    {
        $modes = self::sport($slug)['participant_modes'] ?? null;

        return $modes ?: ['team'];
    }

    /**
     * @return array<int, string>
     */
    public static function sportSlugs(): array
    {
        return self::sports()->pluck('slug')->all();
    }

    // ---- Reference options ----

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function options(string $group): array
    {
        return self::data()['options'][$group] ?? [];
    }

    /**
     * Valid keys of a group — what Rule::in() validates against.
     *
     * @return array<int, string>
     */
    public static function keys(string $group): array
    {
        return array_column(self::options($group), 'key');
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function option(string $group, ?string $key): ?array
    {
        foreach (self::options($group) as $option) {
            if ($option['key'] === $key) {
                return $option;
            }
        }

        return null;
    }

    /**
     * The engine that runs a tournament format. A format is a *preset*: several
     * of them may share one engine ("Liga 2 Putaran" and "Liga" are both
     * `league`). Falls back to the key itself, so the built-in formats keep
     * working even if the row is missing.
     */
    public static function engineOf(?string $format): ?string
    {
        return self::option('tournament_format', $format)['meta']['engine'] ?? $format;
    }

    /**
     * A format's default bracket_config, merged into new events.
     *
     * @return array<string, mixed>
     */
    public static function formatDefaults(?string $format): array
    {
        return self::option('tournament_format', $format)['meta']['defaults'] ?? [];
    }

    /**
     * The comparator a tiebreaker runs. A tiebreaker is a *preset*: "Selisih
     * Gol" and "Selisih Game" both compare the match score, they just name it
     * differently. Falls back to the key itself, so the built-in tiebreakers
     * keep working even if the row is missing.
     */
    public static function comparatorOf(?string $key): ?string
    {
        return self::option('tiebreaker', $key)['meta']['comparator'] ?? $key;
    }

    /**
     * Tiebreaker keys that make sense for a standings context (goal | set |
     * rubber), in catalog order — which is also their default priority.
     *
     * A row without `applies_to` fits every context (head to head, undian).
     * Passing no context returns the lot, which is what validation wants: the
     * request being validated doesn't know the sport yet.
     *
     * @return array<int, string>
     */
    public static function tiebreakerKeys(?string $context = null): array
    {
        $keys = [];

        foreach (self::options('tiebreaker') as $option) {
            $scope = $option['meta']['applies_to'] ?? [];

            if ($context === null || $scope === [] || in_array($context, $scope, true)) {
                $keys[] = $option['key'];
            }
        }

        return $keys;
    }

    /** Teams held by a knockout entry round (round_of_16 → 16). */
    public static function roundSize(?string $key): ?int
    {
        $size = self::option('knockout_round', $key)['meta']['size'] ?? null;

        return $size === null ? null : (int) $size;
    }

    /**
     * Knockout entry rounds as key => size, largest bracket last.
     *
     * @return array<string, int>
     */
    public static function roundSizes(): array
    {
        $out = [];
        foreach (self::options('knockout_round') as $option) {
            $out[$option['key']] = (int) ($option['meta']['size'] ?? 0);
        }

        return $out;
    }
}
