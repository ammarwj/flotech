<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Who one broadcast went to, one row per address — the send queue and the log
 * in the same table.
 *
 * **The unique index is the idempotency guarantee**, the same mechanism
 * `wallet_transactions (source_type, source_id, category)` uses: a worker
 * retried after a timeout must not post a second letter to somebody who already
 * has one, and a buyer who also manages a team must not receive two copies of
 * one letter. Dedupe therefore happens in the database, not in a PHP `unique()`
 * that only holds for the rows one request happened to see.
 *
 * `audience` records which rail first claimed the address, which is why dedupe
 * is "first match wins" rather than "last" — the order of
 * BroadcastAudiences::all() decides, and the organizer's report reads the rail
 * they actually ticked first.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('event_broadcast_recipients', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignUuid('broadcast_id')->constrained('event_broadcasts')->cascadeOnDelete();
            $table->string('email');
            $table->string('name')->nullable();
            $table->string('audience', 32);
            // pending → sent | failed. Written only after the transport has
            // taken the message (SendCertificateJob's reason for `sendNow()`),
            // so a failed send leaves the row re-sendable instead of silently
            // marked delivered.
            $table->string('status', 10)->default('pending');
            $table->text('error')->nullable();
            $table->timestamp('sent_at')->nullable();
            $table->timestamps();

            $table->unique(['broadcast_id', 'email']);
            $table->index(['broadcast_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('event_broadcast_recipients');
    }
};
