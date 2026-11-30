<?php

use App\Services\Catalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Stats that may legitimately go below zero — basketball's efisiensi and index
 * are the first, and a bad night really does produce −4.
 *
 * It is a per-stat flag rather than a per-sport one because the two live side by
 * side in the same column set: poin, rebound and assist can never be negative,
 * and accepting −3 rebounds would be accepting a typo nobody can spot
 * afterwards. Read off the catalog the way `role` is, so a stat an admin adds
 * tomorrow declares its own floor without a deploy.
 *
 * The value columns move to a **signed** smallint for the same reason
 * `standing_adjustments.points` is signed: `unsignedSmallInteger` is this
 * schema's default, and under it a −4 cannot be stored at all. On Postgres the
 * two already compile to the same `smallint` — this migration is a no-op there
 * — but the declaration is what keeps the intent readable, and what keeps the
 * feature working on an engine that honours the modifier.
 */
return new class extends Migration
{
    /**
     * Basketball's two two-way columns, appended after whatever it already has.
     *
     * Seeded here rather than by re-running SportSeeder, the precedent
     * create_sport_official_roles_table set: the seeder rewrites every column of
     * every sport, so running it in production to pick up two rows would
     * overwrite an admin's edits everywhere else.
     *
     * @var array<int, array{stat_key: string, label: string, short: string}>
     */
    private const BASKETBALL_STATS = [
        ['stat_key' => 'efficiency', 'label' => 'Efisiensi', 'short' => 'EFF'],
        ['stat_key' => 'index_rating', 'label' => 'Index', 'short' => 'IDX'],
    ];

    public function up(): void
    {
        Schema::table('sport_stats', function (Blueprint $table) {
            $table->boolean('allows_negative')->default(false)->after('role');
        });

        foreach (['player_match_stats', 'official_match_stats'] as $name) {
            Schema::table($name, function (Blueprint $table) {
                $table->smallInteger('value')->default(0)->change();
            });
        }

        $this->seedBasketballStats();

        // Remembered forever, so without this the new flag stays invisible to
        // the gate until some admin write happens to flush it.
        Catalog::flush();
    }

    /**
     * Give basketball its efisiensi and index columns, after the ones it has.
     *
     * Idempotent, and it never touches a row that is already there: an admin may
     * have renamed either label, and the key is the part the stats hang off.
     * Sorted to the end so existing columns keep the order the leaderboard ranks
     * by — the lowest sort_order is the primary stat, and inserting ahead of
     * Poin would silently re-rank every basketball table in flight.
     */
    private function seedBasketballStats(): void
    {
        $sportId = DB::table('sports')->where('slug', 'basketball')->value('id');

        if (! $sportId) {
            return;
        }

        $next = (int) DB::table('sport_stats')->where('sport_id', $sportId)->max('sort_order') + 1;

        foreach (self::BASKETBALL_STATS as $stat) {
            $exists = DB::table('sport_stats')
                ->where('sport_id', $sportId)
                ->where('stat_key', $stat['stat_key'])
                ->exists();

            if ($exists) {
                continue;
            }

            DB::table('sport_stats')->insert([
                'id' => (string) Str::uuid(),
                'sport_id' => $sportId,
                ...$stat,
                'role' => null,
                'allows_negative' => true,
                'fair_play_weight' => 0,
                'sort_order' => $next++,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    public function down(): void
    {
        // The catalog rows stay, the precedent the retired `basic` plan set: a
        // match somewhere may already carry an efisiensi, and dropping the
        // column it hangs off would leave that number unreadable. Without the
        // flag they simply stop accepting a minus sign.
        Schema::table('sport_stats', function (Blueprint $table) {
            $table->dropColumn('allows_negative');
        });

        foreach (['player_match_stats', 'official_match_stats'] as $name) {
            Schema::table($name, function (Blueprint $table) {
                $table->unsignedSmallInteger('value')->default(0)->change();
            });
        }

        Catalog::flush();
    }
};
