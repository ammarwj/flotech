<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * One letter an organizer sent to one event's participants.
 *
 * The row *is* the record: there is deliberately no `status` and no `sent_at`
 * column. "Still going out" is "a recipient row is still pending", and a column
 * that can disagree with the count of its own rows is a stored ban under
 * another name (see the DisciplineService memo note in CLAUDE.md). The resource
 * publishes the three counts instead.
 *
 * `audiences` is the catalogue keys the organizer ticked, kept for the log only
 * — who actually received it is the recipients table, snapshotted at send time.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('event_broadcasts', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('event_id')->constrained()->cascadeOnDelete();
            // Who sent it. nullOnDelete, not cascade: a letter that went out is
            // a fact about the event, and a staff account being removed later
            // must not erase it — the same call `withdrawals` makes about the
            // admin who approved one.
            $table->foreignUuid('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->string('subject', 150);
            $table->text('body');
            $table->json('audiences');
            // What the preview said when the organizer pressed send, including
            // the addresses it could not reach (offline teams have no email at
            // all). Kept because the recipients table only holds rows that
            // *were* written, so without it "sent to 412 of 1837" loses its
            // denominator the moment the audience moves.
            $table->unsignedInteger('recipients_total')->default(0);
            $table->unsignedInteger('skipped_no_email')->default(0);
            $table->timestamps();

            $table->index(['event_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('event_broadcasts');
    }
};
