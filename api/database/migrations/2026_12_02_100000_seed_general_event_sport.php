<?php

use App\Services\Catalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The thirteenth sport, and the first one whose tickets are the entire event.
 *
 * An "Acara Umum" holds no fixture and takes no entrant: people buy a
 * spectator ticket and show the QR at the door. Two real requests asked for it
 * — a closing ceremony run alongside a tournament (the tournament is its own
 * event, with its own plan, because plans belong to events) and an organizer
 * who already has a website and uses nothing here but the ticket gate.
 *
 * `scoring: 'ticket'` rather than an `events.event_kind` column beside
 * `sport_type`: see the Sport::SCORING docblock. The short version is that two
 * columns describing one thing need a rule for which one wins, and every gate
 * would have to read both and agree about it.
 *
 * This is the value that split `isCompetitive()` from `sellsTickets()`. Those
 * two had been one function since tickets were gated at all, correct for twelve
 * sports because none of them could answer the two questions differently: a
 * fun run has nothing to schedule *and* nothing to sell a spectator ticket to.
 * This one has nothing to schedule and nothing *but* tickets, so a single
 * reader would refuse the one event whose whole purpose is the ticket gate.
 *
 * Seeded here rather than appended to SportSeeder for the reason
 * seed_fun_run_sport and create_sport_official_roles_table already give: the
 * seeder updateOrCreate's EVERY sport, so running it against production to add
 * one row would reset every edit an admin has made to the other twelve.
 *
 * `participant_modes: ['single']` is unread by anything here — nobody enters an
 * event like this — but it is the value that leaves `usesSquadFields()` and
 * `showsPlayerStats()` switched off with nothing added to either gate, the same
 * row-of-data-instead-of-a-branch that fun_run uses.
 *
 * No stats, no positions, no official roles, all three config columns null, and
 * `default_match_minutes` 0: nothing is played, so there is no duration to
 * default, and a plausible-looking 90 here would invite the next reader to
 * wonder what it schedules.
 *
 * Idempotent. It never touches the row if it is already there — an admin who
 * renamed or deactivated it keeps that decision.
 */
return new class extends Migration
{
    private const SLUG = 'general_event';

    public function up(): void
    {
        if (DB::table('sports')->where('slug', self::SLUG)->exists()) {
            return;
        }

        $now = now();

        // Last in the list rather than wedged among the ball sports: the order
        // is what the landing page and every sport dropdown render, and a
        // non-competitive entry in the middle of them reads as a mistake.
        $order = (int) DB::table('sports')->max('sort_order') + 1;

        DB::table('sports')->insert([
            'id' => (string) Str::uuid(),
            'slug' => self::SLUG,
            'name' => 'Acara Umum',
            'color' => '#6366F1',
            'icon' => '🎟️',
            'scoring' => 'ticket',
            'participant_modes' => json_encode(['single']),
            // All three null: no cards to accumulate, no clock to run, no
            // starting lineup to name. See the class docblock.
            'discipline_config' => null,
            'period_config' => null,
            'squad_config' => null,
            'default_match_minutes' => 0,
            'is_active' => true,
            'sort_order' => $order,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        Catalog::flush();
    }

    /**
     * Only an unused sport goes back, the same rule SportController::destroy
     * enforces: an event already held in it would lose the slug its rows name.
     */
    public function down(): void
    {
        if (DB::table('events')->where('sport_type', self::SLUG)->exists()) {
            return;
        }

        DB::table('sports')->where('slug', self::SLUG)->delete();

        Catalog::flush();
    }
};
