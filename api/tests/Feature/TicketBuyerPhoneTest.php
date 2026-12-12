<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\Organization;
use App\Models\Plan;
use App\Models\TicketCategory;
use App\Models\TicketOrder;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * `events.ticket_buyer_phone`: whether the ticket checkout asks the buyer for a
 * phone number, and whether it insists.
 *
 * Every case here is a *comparison*, because no single outcome proves any of
 * these rules:
 *
 * - asserting "required refuses a blank" says nothing about whether `optional`
 *   still accepts one — a build that demands a phone from everybody passes it;
 * - asserting "off stores null" says nothing either, because a buyer who typed
 *   nothing stores null under every setting;
 * - asserting the public shop enforces it says nothing about the box office,
 *   which is a second door with its own payload.
 *
 * So the three states are driven through one test wherever the API allows it.
 */
class TicketBuyerPhoneTest extends TestCase
{
    use CreatesPlannedEvents, RefreshDatabase;

    private function orgWithTickets(User $owner): Organization
    {
        $plan = Plan::create(['name' => 'Test', 'slug' => 'test-'.uniqid(), 'price' => 0]);
        foreach (['qr_tickets' => 'true', 'payment_gateway' => 'true'] as $key => $value) {
            $plan->features()->create(['feature_key' => $key, 'value' => $value]);
        }

        $this->testPlan = $plan;

        return Organization::create([
            'name' => 'Org', 'slug' => 'org-'.uniqid(), 'owner_id' => $owner->id, 'plan_id' => $plan->id,
        ]);
    }

    private function event(Organization $org, ?string $mode = null): Event
    {
        return $org->events()->create(array_filter([
            'plan_id' => $this->planId(),
            'name' => 'Cup', 'slug' => 'cup-'.uniqid(), 'sport_type' => 'futsal',
            'tournament_format' => 'league', 'status' => 'open',
            'start_date' => '2026-08-01', 'end_date' => '2026-08-02',
            'ticket_buyer_phone' => $mode,
        ], fn ($v) => $v !== null));
    }

    /** Free, so the purchase settles without touching a payment channel. */
    private function category(Event $event): TicketCategory
    {
        return $event->ticketCategories()->create([
            'name' => 'Gratis', 'price' => 0, 'is_active' => true,
        ]);
    }

    /** The public shop. `null` leaves the field out entirely, as a form that does not render it does. */
    private function buy(Organization $org, Event $event, ?string $phone)
    {
        return $this->postJson("/api/v1/public/events/{$org->slug}/{$event->slug}/tickets/purchase", array_filter([
            'ticket_category_id' => $this->category($event)->id,
            'quantity' => 1,
            'buyer_name' => 'Budi',
            'buyer_email' => 'budi@test.com',
            'buyer_phone' => $phone,
        ], fn ($v) => $v !== null));
    }

    /**
     * The three states, at the public door, in one test.
     *
     * `off` is driven with a phone number actually sent — that is the whole
     * point of the state: a stale tab still posting one must not get its number
     * stored behind a form that stopped asking. Asserting the three stored
     * values together is what separates this from a build that ignores the
     * column (all three stored) or refuses everything (all three 422).
     */
    public function test_the_three_states_decide_whether_a_phone_is_stored(): void
    {
        $user = User::factory()->create();
        $org = $this->orgWithTickets($user);

        $off = $this->event($org, 'off');
        $optional = $this->event($org, 'optional');
        $required = $this->event($org, 'required');

        $orderFor = function (Event $event, ?string $phone) use ($org) {
            $id = $this->buy($org, $event, $phone)->assertCreated()->json('data.order.id');

            return TicketOrder::findOrFail($id);
        };

        // Sent, and discarded rather than refused.
        $this->assertNull($orderFor($off, '08123456789')->buyer_phone);
        $this->assertSame('08123456789', $orderFor($optional, '08123456789')->buyer_phone);
        $this->assertSame('08123456789', $orderFor($required, '08123456789')->buyer_phone);
    }

    /**
     * Empty is where the three part company, and the field path is the point.
     *
     * The refusal names `buyer_phone` and carries NO `errors.feature` key:
     * with one, `isPlanLimitError()` swallows the whole thing into a toast and
     * the input is never painted.
     */
    public function test_only_required_refuses_an_order_without_a_phone(): void
    {
        $user = User::factory()->create();
        $org = $this->orgWithTickets($user);

        $this->buy($org, $this->event($org, 'off'), null)->assertCreated();
        $this->buy($org, $this->event($org, 'optional'), null)->assertCreated();

        $this->buy($org, $this->event($org, 'required'), null)
            ->assertStatus(422)
            ->assertJsonStructure(['errors' => ['buyer_phone']])
            ->assertJsonMissingPath('errors.feature');
    }

    /**
     * Whitespace is not an answer.
     *
     * Compared against the same event accepting a real number, so the case
     * cannot pass in a build that refuses every `required` order outright.
     */
    public function test_a_blank_string_does_not_satisfy_required(): void
    {
        $user = User::factory()->create();
        $org = $this->orgWithTickets($user);
        $event = $this->event($org, 'required');

        $this->buy($org, $event, '   ')->assertStatus(422);
        $this->buy($org, $event, '08123456789')->assertCreated();
    }

    /**
     * The box office answers the same question the same way.
     *
     * Both doors are driven in one test: a number the shop insists on and the
     * till leaves blank is a buyer list that is complete for half its rows, and
     * either door asserted alone stays green while the other one drifts.
     */
    public function test_the_box_office_follows_the_same_setting(): void
    {
        $user = User::factory()->create();
        $org = $this->orgWithTickets($user);

        $sell = fn (Event $event, ?string $phone) => $this->actingAs($user, 'api')->postJson(
            "/api/v1/organizations/{$org->id}/events/{$event->id}/ticket-sales",
            array_filter([
                'ticket_category_id' => $this->category($event)->id,
                'quantity' => 1,
                'buyer_name' => 'Budi',
                'buyer_email' => 'budi@test.com',
                'buyer_phone' => $phone,
            ], fn ($v) => $v !== null),
        );

        // Discarded at the till too, not refused.
        $offOrder = $sell($this->event($org, 'off'), '08123456789')
            ->assertCreated()
            ->json('data.order.id');
        $this->assertNull(TicketOrder::findOrFail($offOrder)->buyer_phone);

        $sell($this->event($org, 'required'), null)
            ->assertStatus(422)
            ->assertJsonStructure(['errors' => ['buyer_phone']]);

        $requiredOrder = $sell($this->event($org, 'required'), '08123456789')
            ->assertCreated()
            ->json('data.order.id');
        $this->assertSame('08123456789', TicketOrder::findOrFail($requiredOrder)->buyer_phone);
    }

    /**
     * Published on both resources, because both forms are rendered from it —
     * the organizer's box office from `EventResource`, the public checkout from
     * `PublicEventResource`. Compared across two events so a hardcoded
     * `optional` cannot pass.
     */
    public function test_both_resources_publish_the_mode(): void
    {
        $user = User::factory()->create();
        $org = $this->orgWithTickets($user);

        $required = $this->event($org, 'required');
        $off = $this->event($org, 'off');

        $this->actingAs($user, 'api')
            ->getJson("/api/v1/organizations/{$org->id}/events/{$required->id}")
            ->assertOk()
            ->assertJsonPath('data.ticket_buyer_phone', 'required');

        $this->getJson("/api/v1/public/events/{$org->slug}/{$required->slug}")
            ->assertOk()
            ->assertJsonPath('data.ticket_buyer_phone', 'required');

        $this->getJson("/api/v1/public/events/{$org->slug}/{$off->slug}")
            ->assertOk()
            ->assertJsonPath('data.ticket_buyer_phone', 'off');
    }

    /**
     * The organizer saves it on its own, and a typo is refused rather than
     * stored.
     *
     * The column is a plain string, so an unknown value would save happily and
     * then read back as `optional` — a setting that looks saved under a green
     * toast and never takes effect. **Compared on the surviving value**, not
     * just on the 422: asserting the status alone stays green in a build that
     * writes the garbage first and refuses afterwards.
     */
    public function test_an_unknown_mode_is_refused_and_leaves_the_stored_one_intact(): void
    {
        $user = User::factory()->create();
        $org = $this->orgWithTickets($user);
        $event = $this->event($org, 'required');

        $this->actingAs($user, 'api')
            ->putJson("/api/v1/organizations/{$org->id}/events/{$event->id}", [
                'ticket_buyer_phone' => 'optionaal',
            ])
            ->assertStatus(422);

        $this->assertSame('required', $event->fresh()->ticket_buyer_phone);

        $this->actingAs($user, 'api')
            ->putJson("/api/v1/organizations/{$org->id}/events/{$event->id}", [
                'ticket_buyer_phone' => 'off',
            ])
            ->assertOk();

        $this->assertSame('off', $event->fresh()->ticket_buyer_phone);
    }

    /**
     * A value outside the catalogue falls back to the default instead of
     * throwing — a row written before a state was retired must not take ticket
     * sales down with it.
     *
     * Compared against a legitimate `off` on the same test, so the fallback
     * cannot be mistaken for "every event reads optional".
     */
    public function test_a_legacy_value_reads_as_optional(): void
    {
        $user = User::factory()->create();
        $org = $this->orgWithTickets($user);

        $legacy = $this->event($org, 'optional');
        // Straight past the model: this is a row no door would write today.
        DB::table('events')->where('id', $legacy->id)->update(['ticket_buyer_phone' => 'whatever']);

        $this->assertSame('optional', $legacy->fresh()->ticketPhoneMode());
        $this->assertSame('off', $this->event($org, 'off')->ticketPhoneMode());
    }

    /**
     * And an event nobody configured asks the way it always did.
     *
     * The column's default is what every existing row inherits, so this is the
     * case that proves the migration changed no behaviour.
     */
    public function test_an_unconfigured_event_is_optional(): void
    {
        $user = User::factory()->create();
        $org = $this->orgWithTickets($user);
        $event = $this->event($org);

        $this->assertSame('optional', $event->fresh()->ticketPhoneMode());

        $id = $this->buy($org, $event, null)->assertCreated()->json('data.order.id');
        $this->assertNull(TicketOrder::findOrFail($id)->buyer_phone);
    }
}
