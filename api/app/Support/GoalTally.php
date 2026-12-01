<?php

namespace App\Support;

/**
 * Who a recorded goal belongs to on the scoreboard, and how many assists that
 * leaves room for.
 *
 * It exists because an own goal is the one stat whose value counts for the
 * **other** side: a 2-1 in which one of the two came off a defender's shin is
 * recorded as one goal by the home squad and one own goal by the away squad, and
 * every reader of those rows has to do the same crossing-over. There are two
 * readers — MatchStatService::assistError() at the write door and the stat
 * editor's tally chips on screen — and the shape of that bug is already written
 * up for `effective_payment_method`: a second copy of the arithmetic drifts, and
 * the drift shows up as a form that reports "2/3 gol" over a payload the API
 * accepts (or refuses). Mirrored in `goalTally()` in web/lib/scoring.ts, the way
 * statFloor() is.
 *
 * Nothing here looks for a stat_key literal. Which column *is* the goal and
 * which one is the own goal comes from `sport_stats.role`, because an admin
 * renames keys from /admin/sports — a reader keyed on `own_goals` would silently
 * stop crossing them over the day somebody spells it `gol_bunuh_diri`.
 *
 * A sport without an own-goal column (every sport but the three football codes,
 * as shipped) passes a null key and gets exactly the arithmetic it had before.
 */
class GoalTally
{
    /**
     * The scoreline the recorded stats add up to, per team.
     *
     * @param  array<string, array<string, int>>  $tally  team_id => [stat_key => total]
     * @return array<string, int> team_id => goals credited to that team
     */
    public static function expected(
        array $tally,
        ?string $goalKey,
        ?string $ownGoalKey,
        string $homeId,
        string $awayId,
    ): array {
        $of = fn (string $team, ?string $key) => $key === null ? 0 : (int) ($tally[$team][$key] ?? 0);

        return [
            $homeId => $of($homeId, $goalKey) + $of($awayId, $ownGoalKey),
            $awayId => $of($awayId, $goalKey) + $of($homeId, $ownGoalKey),
        ];
    }

    /**
     * The most assists one side may be credited with.
     *
     * An own goal carries no assist — nobody sets up a goal against their own
     * keeper — so the ceiling is the goals that side's *own players* scored, not
     * the number beside its name on the scoreboard. Taking the scoreline raw
     * would hand a team an extra assist for every own goal the opposition gave
     * it, which is the quiet half of this feature: the payload would be accepted
     * and the sheet would claim an assist on a goal no teammate touched.
     *
     * While the match is unfinished the scoreline is not yet the truth, so the
     * recorded scorers are, exactly as before.
     *
     * @param  int  $scored  goals recorded for this side's own players
     * @param  int|null  $score  the ratified scoreline, or null when not final
     * @param  int  $conceded  own goals the OPPOSITION recorded, i.e. the part of
     *                         $score that no player of this side scored
     */
    public static function assistCeiling(int $scored, ?int $score, int $conceded): int
    {
        if ($score === null) {
            return $scored;
        }

        return max(0, $score - $conceded);
    }
}
