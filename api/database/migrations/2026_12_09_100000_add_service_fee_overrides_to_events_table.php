<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Per-event overrides for the three participant-paid platform margins.
 *
 * > **Invariant: all three columns are nullable, and `null` means "inherit".**
 * > `PlatformSettings` holds the platform-wide rate and `config/payments.php`
 * > holds its default; a row here only ever overrides. With a non-null default
 * > every event created from today would freeze today's rate into its own row,
 * > and raising the platform rate tomorrow would never reach any of them —
 * > exactly the trap `landing_stat_settings` documents. `0` is a legal value
 * > and means "this event charges no fee", which is why absence cannot be
 * > spelled as zero.
 *
 * Named exactly like the `PlatformSettings` keys they override
 * (`PaymentFeeCalculator::AUDIENCE_*` is both the setting key and the column
 * name), so `App\Support\ServiceFees` resolves one from the other instead of
 * carrying a mapping table that could drift. The fourth margin,
 * `plan_service_fee_amount`, deliberately gets no column: a plan is bought
 * before the event it will be spent on exists.
 *
 * History is untouched — every order already snapshots the `service_fee` it was
 * created under, the same way `withdrawals` snapshots its own rules.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->decimal('ticket_service_fee_amount', 12, 2)->nullable()->after('payment_method');
            $table->decimal('registration_service_fee_amount', 12, 2)->nullable()->after('ticket_service_fee_amount');
            $table->decimal('race_entry_service_fee_amount', 12, 2)->nullable()->after('registration_service_fee_amount');
        });
    }

    public function down(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->dropColumn([
                'ticket_service_fee_amount',
                'registration_service_fee_amount',
                'race_entry_service_fee_amount',
            ]);
        });
    }
};
