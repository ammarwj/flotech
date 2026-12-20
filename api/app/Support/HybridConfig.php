<?php

namespace App\Support;

use App\Models\EventCategory;
use App\Services\Catalog;

/**
 * Format configuration for an event, stored in `events.bracket_config`.
 *
 * Everything is optional — the defaults describe a plain single round-robin, so
 * league events can read the same object without ever having been configured.
 *
 * The *vocabulary* (which knockout rounds, tiebreakers and draw methods exist)
 * comes from the catalog, so an admin can rename, reorder or disable them. Both
 * that vocabulary and the points defaults follow the standings context: a
 * badminton event is offered "Selisih Game", never "Selisih Gol".
 */
class HybridConfig
{
    public function __construct(
        public readonly int $groups = 4,
        public readonly int $teamsPerGroup = 4,
        public readonly bool $homeAway = false,
        public readonly int $legs = 1,
        public readonly int $pointsWin = 3,
        public readonly int $pointsDraw = 1,
        public readonly int $pointsLose = 0,
        /**
         * What a win and a loss are worth when the match went to the deciding
         * set — volleyball's 3/2/1/0, where 2-0 pays 3-0 and 2-1 pays 2-1.
         *
         * Equal to pointsWin/pointsLose everywhere else, and that equality is
         * the whole mechanism: StandingService reads these two unconditionally,
         * so a football or badminton table cannot tell the feature exists and
         * there is no second branch to keep in step with the first. Which
         * categories get the volleyball defaults is asked once, by
         * EventCategory::usesTightSetPoints().
         */
        public readonly int $pointsWinTight = 3,
        public readonly int $pointsLoseTight = 0,
        /** Teams qualifying straight from each group's top places (1..teamsPerGroup). */
        public readonly int $topPerGroup = 2,
        /** Extra qualifiers taken from the best 2nd-placed teams across groups. */
        public readonly int $bestRunnersUp = 0,
        /** Extra qualifiers taken from the best 3rd-placed teams across groups. */
        public readonly int $bestThirds = 0,
        /** Entry round for the knockout stage, or null to size it automatically. */
        public readonly ?string $knockoutStart = null,
        public readonly string $drawMethod = 'random',
        /** Play an extra tie between the beaten semifinalists. */
        public readonly bool $thirdPlace = false,
        /** @var array<int, string> */
        public readonly array $tiebreakers = ['head_to_head', 'goal_difference', 'goals_scored', 'fair_play', 'penalty_shootout', 'drawing_lots'],
        /**
         * Rounds a Swiss category plans to play, or null to derive it from the
         * field size. Null rather than a number because the sensible answer
         * moves with the entry list, which is still filling when the category
         * is created.
         */
        public readonly ?int $swissRounds = null,
    ) {}

    public static function fromCategory(EventCategory $category): self
    {
        return self::fromArray(
            is_array($category->bracket_config) ? $category->bracket_config : [],
            $category->standingsContext(),
            $category->usesTightSetPoints(),
        );
    }

    /**
     * @param  array<string, mixed>  $raw
     * @param  string  $context  standings shape: goal | set | rubber. Decides
     *                           which tiebreakers exist and what the points
     *                           default to when the event never set them.
     * @param  bool  $tightSets  whether a win that went to the deciding set is
     *                           worth less here — see
     *                           EventCategory::usesTightSetPoints(). Only
     *                           moves the defaults; the stored values win.
     */
    public static function fromArray(array $raw, string $context = 'goal', bool $tightSets = false): self
    {
        $points = is_array($raw['points'] ?? null) ? $raw['points'] : [];
        $qual = is_array($raw['qualification'] ?? null) ? $raw['qualification'] : [];

        $known = Catalog::tiebreakerKeys($context);
        $drawMethods = Catalog::keys('draw_method');
        $rounds = array_keys(Catalog::roundSizes());

        // Say the stored order in the words this context can compute, keeping
        // the event's priorities: a football event that later changed sport
        // ranks on "Selisih Game" where it used to rank on "Selisih Gol". What
        // has no equivalent here (fair play, with no cards to count) is dropped.
        $tiebreakers = Tiebreakers::remap(
            is_array($raw['tiebreakers'] ?? null) ? $raw['tiebreakers'] : $known,
            $context,
        );

        $homeAway = (bool) ($raw['home_away'] ?? false);

        // A singles/doubles match cannot end level — there is no draw to award
        // a point for — so the default there is a plain 1 per win. Squad ties
        // *can* finish 1-1, so they keep football's 3/1/0.
        //
        // Volleyball is the third answer: it cannot draw either, but a win in
        // the deciding set is worth less than a straight one, so it defaults to
        // the FIVB scale — 3/0 for 2-0, 2/1 for 2-1. Everywhere else the tight
        // pair simply repeats win/lose, which is what lets StandingService read
        // them without asking whose table it is.
        $defaults = match (true) {
            $tightSets => ['win' => 3, 'draw' => 0, 'lose' => 0],
            $context === 'set' => ['win' => 1, 'draw' => 0, 'lose' => 0],
            default => ['win' => 3, 'draw' => 1, 'lose' => 0],
        };

        // Nothing here can earn a draw point, so a stored one was never chosen
        // for this category — it rode in from another sport's defaults, and so
        // did the 3 beside it. Drop the trio rather than leave a badminton table
        // paying 3 per win. An organizer who deliberately set 2/0/0 keeps it:
        // the tell is the impossible value, not a win worth anything but 1.
        if ($context === 'set' && (int) ($points['draw'] ?? 0) > 0) {
            $points = [];
        }

        return new self(
            groups: max(1, (int) ($raw['groups'] ?? 4)),
            teamsPerGroup: max(2, (int) ($raw['teams_per_group'] ?? 4)),
            homeAway: $homeAway,
            // Home & away implies two legs; an explicit `legs` still wins.
            legs: max(1, min(2, (int) ($raw['legs'] ?? ($homeAway ? 2 : 1)))),
            pointsWin: (int) ($points['win'] ?? $defaults['win']),
            pointsDraw: (int) ($points['draw'] ?? $defaults['draw']),
            pointsLose: (int) ($points['lose'] ?? $defaults['lose']),
            // Absent means "one step in from the plain pair" where a deciding
            // set pays differently, and "the plain pair itself" everywhere else
            // — the equality that lets StandingService read these two without
            // asking whose table it is.
            //
            // Derived from this row's own win/loss rather than read from a
            // second set of defaults, and that is what makes it one rule instead
            // of a list of scales to recognise. Production proved the list
            // wrong: the volleyball categories that needed fixing stored
            // {3, 0, 0}, not the badminton {1, 0, 0} that was guessed at, so a
            // tell matching a literal would have left them paying 3 for a
            // deciding-set win. One step in says 3/0 → 2/1 (the FIVB scale) and
            // a chosen 2/0 → 1/1, without having to know which is which.
            pointsWinTight: (int) ($points['win_tight'] ?? self::tightOf($points['win'] ?? $defaults['win'], -1, $tightSets)),
            pointsLoseTight: (int) ($points['lose_tight'] ?? self::tightOf($points['lose'] ?? $defaults['lose'], 1, $tightSets)),
            // Capped by the group itself, not by a constant: a single group of
            // eight sending its top four to the semifinals is a common league +
            // playoff shape, and the old cap of 3 left it no setting at all —
            // "best third place" cannot stand in, since with one group there is
            // only one third-placed team to pick from.
            topPerGroup: max(1, min(
                max(2, (int) ($raw['teams_per_group'] ?? 4)),
                (int) ($qual['top_per_group'] ?? 2),
            )),
            bestRunnersUp: max(0, (int) ($qual['best_runners_up'] ?? 0)),
            bestThirds: max(0, (int) ($qual['best_thirds'] ?? 0)),
            knockoutStart: in_array($raw['knockout_start'] ?? null, $rounds, true)
                ? $raw['knockout_start']
                : null,
            drawMethod: in_array($raw['draw_method'] ?? null, $drawMethods, true)
                ? $raw['draw_method']
                : ($drawMethods[0] ?? 'random'),
            tiebreakers: $tiebreakers ?: $known,
            thirdPlace: (bool) ($raw['third_place'] ?? false),
            // 0 and absent both mean "derive it": a Swiss event with zero
            // rounds is not a thing an organizer meant to configure.
            swissRounds: (int) ($raw['swiss_rounds'] ?? 0) > 0
                ? max(1, min(32, (int) $raw['swiss_rounds']))
                : null,
        );
    }

    /**
     * One step in from a plain win or loss, for a category where the deciding
     * set pays differently — and the value itself everywhere else.
     *
     * Clamped at zero because the step is only ever worth taking while there is
     * room for it: a competition that pays 0 for a win has nothing to take off
     * it, and a negative points column is not a thing this table can print.
     *
     * @param  int  $step  -1 for a win, +1 for a loss
     */
    private static function tightOf(int $plain, int $step, bool $tightSets): int
    {
        return $tightSets ? max(0, $plain + $step) : $plain;
    }

    /** Teams expected in the group stage. */
    public function totalTeams(): int
    {
        return $this->groups * $this->teamsPerGroup;
    }

    /**
     * How many teams reach the knockout stage: the automatic places per group
     * plus the best-ranked extras.
     */
    public function qualifierCount(): int
    {
        // Extras only count when that place doesn't already qualify: a "best
        // runner-up" is meaningless if every runner-up goes through anyway.
        // Mirrors qualifierSlots(), which skips them for the same reason.
        $extras = ($this->topPerGroup < 2 ? $this->bestRunnersUp : 0)
            + ($this->topPerGroup < 3 ? $this->bestThirds : 0);

        return $this->groups * $this->topPerGroup + $extras;
    }

    /**
     * Bracket size for the knockout stage: the configured entry round, or the
     * next power of two above the qualifier count. Teams beyond the bracket
     * size never happen (we cap qualifiers); a smaller field gets BYEs.
     */
    public function bracketSize(): int
    {
        $qualifiers = max(2, $this->qualifierCount());

        if ($this->knockoutStart !== null) {
            return max((int) Catalog::roundSize($this->knockoutStart), 2);
        }

        $size = 2;
        while ($size < $qualifiers) {
            $size *= 2;
        }

        return $size;
    }

    /**
     * Rounds to play in a Swiss category.
     *
     * The classic answer is ceil(log2(teams)) — enough rounds for one entrant to
     * separate from the rest — with a floor of 3, because a two-round "Swiss"
     * is a pair of friendlies with a table on top.
     */
    public function swissRoundCount(int $teams): int
    {
        return $this->swissRounds ?? max(3, (int) ceil(log(max(2, $teams), 2)));
    }

    /** Group labels: A, B, C, … */
    public function groupNames(): array
    {
        return array_map(fn ($i) => chr(65 + $i), range(0, $this->groups - 1));
    }

    /**
     * The qualification rules that span two fields, keyed by the path under
     * `bracket_config` they belong to. Empty when the config is sound.
     *
     * Both bounds are slots the standings cannot fill, and an unfillable slot
     * does not fail loudly: qualifierSlots() leaves it `team: null`, the bracket
     * is sized for it anyway, and the seed it was meant to face walks through on
     * a bye. That is how a one-group league asked for "best third place = 2"
     * and got a semifinal with three teams in it.
     *
     * An extra is only checked while it can matter — once its place already
     * qualifies the field is disabled in the form and ignored by
     * qualifierSlots(), and a stale number left behind there must not block the
     * save that fixed the config.
     *
     * @param  array<string, mixed>  $raw
     * @return array<string, string>
     */
    public static function qualificationErrors(array $raw): array
    {
        $qual = is_array($raw['qualification'] ?? null) ? $raw['qualification'] : [];
        // Same defaults fromArray() reads, so the check judges the config that
        // will actually be ranked.
        $groups = max(1, (int) ($raw['groups'] ?? 4));
        $teams = max(2, (int) ($raw['teams_per_group'] ?? 4));
        $top = (int) ($qual['top_per_group'] ?? 2);

        $errors = [];

        if ($top > $teams) {
            $errors['qualification.top_per_group'] =
                "Lolos otomatis paling banyak {$teams} tim, sesuai jumlah tim per grup.";
        }

        $extras = [
            2 => ['key' => 'best_runners_up', 'label' => 'Best Runner-up', 'place' => 'runner-up'],
            3 => ['key' => 'best_thirds', 'label' => 'Best Third Place', 'place' => 'peringkat 3'],
        ];

        foreach ($extras as $place => $extra) {
            $take = (int) ($qual[$extra['key']] ?? 0);

            if ($place <= $top || $take <= $groups) {
                continue;
            }

            $errors['qualification.'.$extra['key']] = $groups === 1
                ? "{$extra['label']} paling banyak 1 karena hanya ada 1 grup, jadi hanya ada satu tim {$extra['place']}. Untuk meloloskan lebih banyak tim, naikkan Lolos otomatis."
                : "{$extra['label']} paling banyak {$groups}, karena tiap grup hanya punya satu tim {$extra['place']}.";
        }

        return $errors;
    }

    /**
     * Validation rules for the `bracket_config` payload on event create/update.
     *
     * @return array<string, mixed>
     */
    public static function validationRules(): array
    {
        return [
            'bracket_config' => ['nullable', 'array'],
            'bracket_config.groups' => ['nullable', 'integer', 'min:1', 'max:32'],
            'bracket_config.teams_per_group' => ['nullable', 'integer', 'min:2', 'max:16'],
            'bracket_config.home_away' => ['nullable', 'boolean'],
            'bracket_config.legs' => ['nullable', 'integer', 'min:1', 'max:2'],
            'bracket_config.points' => ['nullable', 'array'],
            'bracket_config.points.win' => ['nullable', 'integer', 'min:0', 'max:10'],
            'bracket_config.points.draw' => ['nullable', 'integer', 'min:0', 'max:10'],
            'bracket_config.points.lose' => ['nullable', 'integer', 'min:0', 'max:10'],
            'bracket_config.points.win_tight' => ['nullable', 'integer', 'min:0', 'max:10'],
            'bracket_config.points.lose_tight' => ['nullable', 'integer', 'min:0', 'max:10'],
            'bracket_config.qualification' => ['nullable', 'array'],
            // Upper bound = `teams_per_group`'s own max. The real bound is the
            // group size, a cross-field rule — see qualificationErrors().
            'bracket_config.qualification.top_per_group' => ['nullable', 'integer', 'min:1', 'max:16'],
            'bracket_config.qualification.best_runners_up' => ['nullable', 'integer', 'min:0', 'max:32'],
            'bracket_config.qualification.best_thirds' => ['nullable', 'integer', 'min:0', 'max:32'],
            'bracket_config.knockout_start' => ['nullable', 'in:'.implode(',', array_keys(Catalog::roundSizes()))],
            'bracket_config.draw_method' => ['nullable', 'in:'.implode(',', Catalog::keys('draw_method'))],
            'bracket_config.third_place' => ['nullable', 'boolean'],
            'bracket_config.swiss_rounds' => ['nullable', 'integer', 'min:1', 'max:32'],
            'bracket_config.tiebreakers' => ['nullable', 'array'],
            'bracket_config.tiebreakers.*' => ['in:'.implode(',', Catalog::keys('tiebreaker'))],
        ];
    }
}
