<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\Organization;
use App\Models\Plan;
use App\Models\User;
use App\Services\PaymentFeeCalculator;
use App\Services\PlatformSettings;
use App\Support\ServiceFees;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Per-event overrides of the three participant-paid platform margins.
 *
 * Every assertion here COMPARES — two events of the same organization on the
 * same plan, so neither the plan nor the organizer can explain a difference in
 * the quoted fee, and a build that applies one rate to everybody fails rather
 * than passing half the file.
 */
class EventServiceFeeOverrideTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    private Organization $org;

    private Plan $plan;

    protected function setUp(): void
    {
        parent::setUp();

        $this->admin = User::factory()->create(['role' => 'super_admin']);
        $this->plan = Plan::create(['name' => 'Test', 'slug' => 'test-'.uniqid(), 'price' => 0]);
        $this->org = Organization::create([
            'name' => 'Org', 'slug' => 'org-'.uniqid(),
            'owner_id' => $this->admin->id, 'plan_id' => $this->plan->id,
        ]);

        PlatformSettings::flush();
        PlatformSettings::put([
            'ticket_service_fee_amount' => 2000,
            'registration_service_fee_amount' => 10_000,
            'race_entry_service_fee_amount' => 5000,
        ], null);
        PlatformSettings::flush();
    }

    private function event(string $name): Event
    {
        return $this->org->events()->create([
            'plan_id' => $this->plan->id,
            'name' => $name, 'slug' => \Illuminate\Support\Str::slug($name).'-'.uniqid(),
            'sport_type' => 'futsal', 'tournament_format' => 'league', 'status' => 'open',
            'start_date' => '2026-08-01', 'end_date' => '2026-08-02',
        ]);
    }

    /**
     * The whole point of the feature, asserted as a comparison: same org, same
     * plan, same channel, same price — only the event differs. Asserting the
     * overridden event's 500 alone would pass just as well in a build that
     * charges 500 to everybody.
     */
    public function test_two_events_on_one_plan_can_charge_different_ticket_fees(): void
    {
        $priced = $this->event('Festival');
        $inherits = $this->event('Klub');

        $priced->update(['ticket_service_fee_amount' => 500]);

        $calculator = app(PaymentFeeCalculator::class);

        $a = $calculator->forChannel('va', 100_000, PaymentFeeCalculator::AUDIENCE_TICKET, 1, $priced);
        $b = $calculator->forChannel('va', 100_000, PaymentFeeCalculator::AUDIENCE_TICKET, 1, $inherits);

        $this->assertSame(500.0, $a['service_fee_unit']);
        $this->assertSame(2000.0, $b['service_fee_unit']);
        // The gateway half is identical, which is what proves only the margin
        // moved: an override leaking into the gateway fee would show up here.
        $this->assertEqualsWithDelta($a['gateway_fee'], $b['gateway_fee'], 0.0001);
    }

    /**
     * > **Invariant: `null` = inherit, `0` = free.** Asserted as a trio in one
     * > test, because any pair of them passes in a build that has collapsed the
     * > two: `null` vs a rate tells nothing apart from `0` vs a rate, and `0`
     * > vs `null` looks right in a build where both mean "charge nothing".
     */
    public function test_null_inherits_while_zero_charges_nothing(): void
    {
        $inherits = $this->event('Warisan');
        $free = $this->event('Gratis');
        $priced = $this->event('Diatur');

        $free->update(['ticket_service_fee_amount' => 0]);
        $priced->update(['ticket_service_fee_amount' => 750]);

        $this->assertNull($inherits->fresh()->ticket_service_fee_amount);

        $this->assertSame(2000.0, ServiceFees::rateFor(PaymentFeeCalculator::AUDIENCE_TICKET, $inherits));
        $this->assertSame(0.0, ServiceFees::rateFor(PaymentFeeCalculator::AUDIENCE_TICKET, $free));
        $this->assertSame(750.0, ServiceFees::rateFor(PaymentFeeCalculator::AUDIENCE_TICKET, $priced));
    }

    /**
     * The three margins are overridden independently — the seam the platform
     * setting already follows. Compared within ONE event: asserting the ticket
     * rate alone would pass in a build where one column answers for all three.
     */
    public function test_the_three_margins_override_independently(): void
    {
        $event = $this->event('Campur');
        $event->update(['ticket_service_fee_amount' => 100]);

        $this->assertSame(100.0, ServiceFees::rateFor(PaymentFeeCalculator::AUDIENCE_TICKET, $event));
        $this->assertSame(10_000.0, ServiceFees::rateFor(PaymentFeeCalculator::AUDIENCE_REGISTRATION, $event));
        $this->assertSame(5000.0, ServiceFees::rateFor(PaymentFeeCalculator::AUDIENCE_RACE_ENTRY, $event));
    }

    /**
     * The organizer margin has no event column on purpose — a plan is bought
     * before the event it will be spent on exists. Asked WITH an event so the
     * assertion is about the audience and not about a missing argument.
     */
    public function test_organizer_margin_is_never_overridden_by_an_event(): void
    {
        $event = $this->event('Paket');
        // Written straight to the row, bypassing the request, so this proves
        // the resolver's own guard rather than the validation above it.
        Event::whereKey($event->id)->update(['ticket_service_fee_amount' => 1]);

        PlatformSettings::put(['plan_service_fee_amount' => 7000], null);
        PlatformSettings::flush();

        $this->assertSame(
            7000.0,
            ServiceFees::rateFor(PaymentFeeCalculator::AUDIENCE_ORGANIZER, $event->fresh()),
        );
    }

    /**
     * The preview the channel picker reads and the order path must quote the
     * same number — compared across the SAME event, because a preview that
     * ignores `event_id` returns the platform rate and still looks correct
     * beside an event that has no override.
     */
    public function test_preview_endpoint_quotes_the_event_rate(): void
    {
        $priced = $this->event('Festival');
        $priced->update(['ticket_service_fee_amount' => 500]);

        $withEvent = $this->getJson(
            '/api/v1/public/payment-channels?amount=100000&audience=ticket&units=2&event_id='.$priced->id,
        )->assertOk()->json('data');

        $withoutEvent = $this->getJson(
            '/api/v1/public/payment-channels?amount=100000&audience=ticket&units=2',
        )->assertOk()->json('data');

        $va = collect($withEvent)->firstWhere('channel', 'va');
        $plain = collect($withoutEvent)->firstWhere('channel', 'va');

        $this->assertSame(500.0, (float) $va['service_fee_unit']);
        // Per unit, exactly as the order path multiplies it.
        $this->assertSame(1000.0, (float) $va['service_fee']);
        $this->assertSame(2000.0, (float) $plain['service_fee_unit']);
    }

    /** An id that no longer resolves falls back rather than refusing: a refusal renders no channels at all. */
    public function test_unknown_event_id_falls_back_to_the_platform_rate(): void
    {
        $payload = $this->getJson(
            '/api/v1/public/payment-channels?amount=100000&audience=ticket&event_id='.\Illuminate\Support\Str::uuid(),
        )->assertOk()->json('data');

        $this->assertSame(2000.0, (float) collect($payload)->firstWhere('channel', 'va')['service_fee_unit']);
    }

    public function test_super_admin_can_set_and_clear_the_overrides(): void
    {
        $event = $this->event('Festival');

        $this->actingAs($this->admin, 'api')
            ->putJson("/api/v1/admin/events/{$event->id}/service-fees", [
                'ticket_service_fee_amount' => 500,
                'registration_service_fee_amount' => null,
                'race_entry_service_fee_amount' => 0,
            ])
            ->assertOk()
            ->assertJsonPath('data.service_fees.ticket_service_fee_amount', 500)
            ->assertJsonPath('data.service_fees.registration_service_fee_amount', null)
            ->assertJsonPath('data.service_fees.race_entry_service_fee_amount', 0)
            // The platform rates travel alongside, so the dialog can say what
            // an empty field will actually charge.
            ->assertJsonPath('data.platform_service_fees.registration_service_fee_amount', 10000);

        // Clearing is a real state, not the absence of a request: compared
        // against the set value above, so a build that cannot clear fails here.
        $this->actingAs($this->admin, 'api')
            ->putJson("/api/v1/admin/events/{$event->id}/service-fees", [
                'ticket_service_fee_amount' => '',
                'registration_service_fee_amount' => null,
                'race_entry_service_fee_amount' => null,
            ])
            ->assertOk()
            ->assertJsonPath('data.service_fees.ticket_service_fee_amount', null);

        $this->assertNull($event->fresh()->ticket_service_fee_amount);
    }

    public function test_absurd_values_are_rejected(): void
    {
        $event = $this->event('Festival');

        $this->actingAs($this->admin, 'api')
            ->putJson("/api/v1/admin/events/{$event->id}/service-fees", [
                'ticket_service_fee_amount' => 5_000_000,
                'registration_service_fee_amount' => null,
                'race_entry_service_fee_amount' => null,
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors('ticket_service_fee_amount');

        $this->assertNull($event->fresh()->ticket_service_fee_amount);
    }

    /** Our own margin: the organizer who pays it must not be able to set it. */
    public function test_non_super_admin_cannot_change_the_overrides(): void
    {
        $event = $this->event('Festival');
        $organizer = User::factory()->create();

        $this->actingAs($organizer, 'api')
            ->putJson("/api/v1/admin/events/{$event->id}/service-fees", [
                'ticket_service_fee_amount' => 0,
                'registration_service_fee_amount' => 0,
                'race_entry_service_fee_amount' => 0,
            ])
            ->assertStatus(403);

        $this->assertNull($event->fresh()->ticket_service_fee_amount);
    }

    /**
     * The organizer's own event endpoint must not reach these columns —
     * `$model->update($data)` swallows anything in `$fillable`, so the
     * enforcement is that the request never validates them. Compared against a
     * field the same payload DOES change, otherwise a build that rejected the
     * whole request would pass.
     */
    public function test_organizer_event_update_cannot_write_the_overrides(): void
    {
        $owner = User::factory()->create();
        $org = Organization::create([
            'name' => 'Org2', 'slug' => 'org-'.uniqid(),
            'owner_id' => $owner->id, 'plan_id' => $this->plan->id,
        ]);
        $event = $org->events()->create([
            'plan_id' => $this->plan->id,
            'name' => 'Liga', 'slug' => 'liga-'.uniqid(),
            'sport_type' => 'futsal', 'tournament_format' => 'league', 'status' => 'open',
            'start_date' => '2026-08-01', 'end_date' => '2026-08-02',
        ]);

        $this->actingAs($owner, 'api')
            ->putJson("/api/v1/organizations/{$org->id}/events/{$event->id}", [
                'name' => 'Liga Baru',
                'ticket_service_fee_amount' => 0,
            ])
            ->assertOk();

        $fresh = $event->fresh();
        $this->assertSame('Liga Baru', $fresh->name);
        $this->assertNull($fresh->ticket_service_fee_amount);
    }
}
