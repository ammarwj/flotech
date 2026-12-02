<?php

namespace App\Support;

use App\Models\MatchRubber;
use App\Services\Catalog;

/**
 * How a sport is scored. Goal-based sports use a single final score; set-based
 * sports (racket sports, volleyball) are scored per set and the match score is
 * the number of sets won.
 *
 * Which sport is which comes from the catalog (`sports.scoring`), so a sport
 * declares its scoring style when the admin creates it.
 */
class MatchScoring
{
    public static function isSetBased(?string $sport): bool
    {
        return Catalog::isSetBased($sport);
    }

    /**
     * Count of sets won by each side.
     *
     * @param  array<int, array{home: int, away: int}>  $sets
     * @return array{home: int, away: int}
     */
    public static function setsWon(array $sets): array
    {
        $home = 0;
        $away = 0;

        foreach ($sets as $set) {
            if ($set['home'] > $set['away']) {
                $home++;
            } elseif ($set['away'] > $set['home']) {
                $away++;
            }
        }

        return ['home' => $home, 'away' => $away];
    }

    /**
     * Whether a set scoreline went to the deciding set — the one question the
     * volleyball points scale turns on.
     *
     * Derived from the margin rather than from a configured best-of, and that is
     * what makes it one rule instead of two: a match is in its decider exactly
     * when the loser is one set behind, which is 2-1 in a best-of-three and 3-2
     * in a best-of-five, while 3-1 is neither. Asking the organizer for the
     * format would add a second fact that the sets already carry and that could
     * disagree with them.
     *
     * The loser needing at least one set is load-bearing: a walkover is stored
     * 1-0, whose margin is also one, and a side that never took a set did not
     * push anybody to a decider.
     */
    public static function wentToDecider(int $won, int $lost): bool
    {
        return $lost >= 1 && $won - $lost === 1;
    }

    /**
     * A tie's scoreline: how many partai each side won. "Spanyol 3-0 Argentina"
     * is this, not a run of sets.
     *
     * @param  iterable<MatchRubber>  $rubbers
     * @return array{home: int, away: int}
     */
    public static function rubbersWon(iterable $rubbers): array
    {
        $home = 0;
        $away = 0;

        foreach ($rubbers as $rubber) {
            if ($rubber->home_score > $rubber->away_score) {
                $home++;
            } elseif ($rubber->away_score > $rubber->home_score) {
                $away++;
            }
        }

        return ['home' => $home, 'away' => $away];
    }

    /**
     * Every point scored across the sets of one match. "3-0" says nothing about
     * how close the sets were, and this is what does.
     *
     * @param  array<int, array{home: int, away: int}>  $sets
     * @return array{home: int, away: int}
     */
    public static function setPoints(array $sets): array
    {
        $home = 0;
        $away = 0;

        foreach ($sets as $set) {
            $home += (int) $set['home'];
            $away += (int) $set['away'];
        }

        return ['home' => $home, 'away' => $away];
    }

    /**
     * Every point scored across every set of every partai. Two squads can split
     * a tie 3-3, and this is what separates them in the table.
     *
     * @param  iterable<MatchRubber>  $rubbers
     * @return array{home: int, away: int}
     */
    public static function rubberPoints(iterable $rubbers): array
    {
        $home = 0;
        $away = 0;

        foreach ($rubbers as $rubber) {
            $points = self::setPoints($rubber->sets ?? []);
            $home += $points['home'];
            $away += $points['away'];
        }

        return ['home' => $home, 'away' => $away];
    }

    /**
     * Sets won by each side across every partai of a tie — the middle tier of a
     * squad table, between the partai won and the raw points.
     *
     * @param  iterable<MatchRubber>  $rubbers
     * @return array{home: int, away: int}
     */
    public static function rubberSets(iterable $rubbers): array
    {
        $home = 0;
        $away = 0;

        foreach ($rubbers as $rubber) {
            $won = self::setsWon($rubber->sets ?? []);
            $home += $won['home'];
            $away += $won['away'];
        }

        return ['home' => $home, 'away' => $away];
    }
}
