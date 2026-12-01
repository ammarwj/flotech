<?php

use App\Services\Catalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The own-goal column, for the three football codes.
 *
 * Only those three: an own goal is a goal credited to the other side, which is
 * a thing that happens in sepak bola, futsal and mini soccer and has no meaning
 * at all in a set sport or in basket — a column there would be one more box the
 * panitia has to be taught to leave alone. The three are named by **slug**
 * rather than derived from `scoring = 'goal'`, because basket is a running-score
 * sport too and would otherwise be handed the column by inference.
 *
 * Seeded here rather than by re-running SportSeeder, the precedent
 * create_sport_official_roles_table set and add_allows_negative repeated: the
 * seeder rewrites every column of every sport, so running it in production to
 * pick up one row per sport would overwrite an admin's edits everywhere else.
 *
 * No schema change — `sport_stats.role` is already a string, and the role is
 * only validated against SportStat::ROLES at the write door.
 */
return new class extends Migration
{
    /** @var array<int, string> */
    private const SLUGS = ['football', 'futsal', 'mini_soccer'];

    private const STAT = [
        'stat_key' => 'own_goals',
        'label' => 'Gol Bunuh Diri',
        'short' => 'GBD',
    ];

    public function up(): void
    {
        foreach (self::SLUGS as $slug) {
            $this->addTo($slug);
        }

        // Remembered forever, so without this the new column stays invisible to
        // the editors until some admin write happens to flush it.
        Catalog::flush();
    }

    /**
     * Give one sport its own-goal column, after the ones it already has.
     *
     * Idempotent, and it never touches a row that is already there: an admin may
     * have renamed the label, and the key is the part the stats hang off.
     * Appended rather than inserted beside Gol — the lowest sort_order is the
     * primary stat the leaderboard ranks by, and slipping a column ahead of it
     * would silently re-rank every table in flight.
     */
    private function addTo(string $slug): void
    {
        $sportId = DB::table('sports')->where('slug', $slug)->value('id');

        if (! $sportId) {
            return;
        }

        $exists = DB::table('sport_stats')
            ->where('sport_id', $sportId)
            ->where('stat_key', self::STAT['stat_key'])
            ->exists();

        if ($exists) {
            return;
        }

        $next = (int) DB::table('sport_stats')->where('sport_id', $sportId)->max('sort_order') + 1;

        DB::table('sport_stats')->insert([
            'id' => (string) Str::uuid(),
            'sport_id' => $sportId,
            ...self::STAT,
            'role' => 'own_goal',
            // A tally of incidents, never below zero — unlike basket's
            // efisiensi, which is what that flag exists for.
            'allows_negative' => false,
            // Not a booking. fair_play_weight is the standings tiebreaker, and
            // an own goal is a misfortune rather than an offence.
            'fair_play_weight' => 0,
            'sort_order' => $next,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function down(): void
    {
        // The rows stay, the precedent the retired `basic` plan set and
        // add_allows_negative repeated: a match somewhere may already carry an
        // own goal, and dropping the column it hangs off would leave that
        // number unreadable. Reverting only takes the crossing-over away, and
        // `role` is validated at the write door rather than in the schema — so
        // nothing here has to be undone for the old code to run.
    }
};
