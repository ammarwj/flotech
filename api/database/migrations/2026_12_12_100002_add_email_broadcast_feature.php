<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Puts `email_broadcast` in the catalogue on databases that were already
 * seeded.
 *
 * Here rather than "just run the seeders in production", the precedent being
 * create_sport_official_roles_table: PlanSeeder and FeatureDefinitionSeeder
 * rewrite *every* column of every plan and definition, so running them for two
 * rows would wipe whatever a super admin edited at /admin/plans. Both seeders
 * carry the same entries so a fresh database arrives at the same place.
 *
 * **Both tables, because a key needs both.** A value with no definition never
 * appears on a pricing card, and a definition with no value renders struck
 * through — the second being exactly right for `basic`/`starter`, which are not
 * touched here. Pro and Professional both get it: it sits in the catalogue so it
 * can be sold or withdrawn later without a deploy, but today it is not what
 * separates the tiers.
 */
return new class extends Migration
{
    public function up(): void
    {
        $now = now();

        if (! DB::table('feature_definitions')->where('feature_key', 'email_broadcast')->exists()) {
            DB::table('feature_definitions')->insert([
                'id' => (string) Str::uuid(),
                'feature_key' => 'email_broadcast',
                'feature_label' => 'Broadcast email peserta',
                // `platform` beside export_data and organizer_profile: it is a
                // tool the organizer uses, not a thing the event has. A group of
                // its own would render as a stray one-line heading on the card.
                'feature_group' => 'platform',
                'feature_type' => 'boolean',
                'description' => 'Kirim pengumuman ke email pembeli tiket, tim, dan peserta lomba sekaligus.',
                'sort_order' => 160,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        $plans = DB::table('plans')->whereIn('slug', ['pro', 'professional'])->pluck('id');

        foreach ($plans as $planId) {
            $exists = DB::table('plan_features')
                ->where('plan_id', $planId)
                ->where('feature_key', 'email_broadcast')
                ->exists();

            if ($exists) {
                continue;
            }

            DB::table('plan_features')->insert([
                'id' => (string) Str::uuid(),
                'plan_id' => $planId,
                'feature_key' => 'email_broadcast',
                'value' => 'true',
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }
    }

    public function down(): void
    {
        DB::table('plan_features')->where('feature_key', 'email_broadcast')->delete();
        DB::table('feature_definitions')->where('feature_key', 'email_broadcast')->delete();
    }
};
