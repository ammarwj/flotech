<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Where this fixture is being streamed — a YouTube, TikTok or Instagram link
 * the organizer pastes beside the kickoff time.
 *
 * **Per fixture, not per event**, and that is the shape of the thing rather
 * than a convenience: a tournament runs four courts at once, each with its own
 * channel, and a single link on `events` could only ever point at one of them.
 * Nothing is derived from an event-level default either — a second writer for
 * one question needs a "which wins" rule every surface then has to read the
 * same way, the `effective_payment_method` shape this codebase keeps refusing.
 *
 * Nullable with no default, like `venue` and `notes` beside it: no link is the
 * ordinary state, and null is what every reader already renders as "say
 * nothing". 2048 to match every other URL column on the platform
 * (`payment_proof_url`, `logo_url`) — a YouTube link with its tracking tail is
 * longer than people expect.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('matches', function (Blueprint $table) {
            $table->string('stream_url', 2048)->nullable()->after('notes');
        });
    }

    public function down(): void
    {
        Schema::table('matches', function (Blueprint $table) {
            $table->dropColumn('stream_url');
        });
    }
};
