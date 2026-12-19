<?php

namespace Tests\Feature;

use App\Models\DiscountCode;
use App\Models\EventPlanOrder;
use App\Models\Organization;
use App\Models\Plan;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * A discount code typed while upgrading a plan.
 *
 * The code comes off the *difference* being billed, never the target's full
 * price, and it goes through the same DiscountCodeService::resolve() a plain
 * checkout uses — so the plan pivot, quota, window and once-per-organization
 * rules mean the same thing at both tills.
 *
 * No Midtrans server key in tests, so a gateway bill settles on the spot.
 * Tests that need an outstanding bill put it back to `past_due` by hand, the
 * state of an organizer who closed the payment tab.
 */
class PlanUpgradeDiscountTest extends TestCase
{
    use CreatesPlannedEvents, RefreshDatabase;

    private function priced(Plan $plan, float $price): Plan
    {
        $plan->update(['price' => $price]);

        return $plan;
    }

    private function small(): Plan
    {
        return $this->priced($this->planWith(['qr_tickets' => 'true'], 'Kecil'), 350000);
    }

    private function big(): Plan
    {
        return $this->priced($this->planWith([
            'qr_tickets' => 'true',
            'certificate_generator' => 'true',
        ], 'Besar'), 800000);
    }

    /** @param  array<string, mixed>  $attrs */
    private function code(array $attrs = []): DiscountCode
    {
        return DiscountCode::create([
            'code' => 'UPG'.strtoupper(bin2hex(random_bytes(3))),
            'discount_type' => 'percent',
            'discount_value' => 50,
            ...$attrs,
        ]);
    }

    /** A paid order on `$plan` that has been charged `$amount`. */
    private function paidOrder(Organization $org, Plan $plan, float $amount = 350000): EventPlanOrder
    {
        $order = $this->creditFor($org, $plan);
        $order->update(['amount' => $amount]);

        return $order;
    }

    private function upgrade(User $user, EventPlanOrder $order, Plan $target, ?string $code = null, string $channel = 'va', int $status = 201): array
    {
        $response = $this->actingAs($user, 'api')
            ->postJson("/api/v1/organizations/{$order->organization_id}/plan-orders/{$order->id}/upgrade", [
                'plan_id' => $target->id,
                'payment_channel' => $channel,
                'discount_code' => $code,
            ])
            ->assertStatus($status);

        return $status === 201 ? $response->json('data.plan_order') : $response->json();
    }

    /**
     * Half of the difference, not half of the target price — and the fee
     * follows the discounted amount.
     *
     * Compared against an undiscounted upgrade on `ewallet`: the VA fee is flat,
     * so only a percentage channel can tell a discount applied before
     * resolvePayment() from one applied after it.
     */
    public function test_the_code_comes_off_the_difference_before_the_fee(): void
    {
        $user = User::factory()->create();
        $small = $this->small();
        $big = $this->big();
        $code = $this->code(['discount_value' => 50]);

        $full = $this->upgrade($user, $this->paidOrder($this->orgFor($user), $small), $big, channel: 'ewallet');
        $discounted = $this->upgrade($user, $this->paidOrder($this->orgFor($user), $small), $big, $code->code, 'ewallet');

        // 800.000 − 350.000 = 450.000; half of that, not half of 800.000.
        $this->assertSame(450000.0, (float) $full['amount']);
        $this->assertSame(225000.0, (float) $discounted['amount']);
        $this->assertSame(225000.0, (float) $discounted['discount_amount']);
        $this->assertSame($code->code, $discounted['discount_code']);

        $this->assertLessThan((float) $full['gateway_fee'], (float) $discounted['gateway_fee']);

        // The snapshot is what the usage ledger counts.
        $this->assertSame(1, EventPlanOrder::where('discount_code_id', $code->id)->count());
    }

    public function test_the_preview_returns_exactly_what_the_upgrade_charges(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $order = $this->paidOrder($org, $this->small());
        $big = $this->big();
        $code = $this->code(['discount_type' => 'fixed', 'discount_value' => 100000]);

        $preview = $this->actingAs($user, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/plan-orders/{$order->id}/upgrade-discount-preview", [
                'plan_id' => $big->id,
                'discount_code' => strtolower($code->code),
            ])
            ->assertOk()
            ->json('data');

        // `price` is the difference — what the summary starts from.
        $this->assertSame(450000.0, (float) $preview['price']);
        $this->assertSame(350000.0, (float) $preview['amount']);

        // A refusal is on the field at the preview too. Asked before the
        // upgrade below settles, which retires this order.
        $this->actingAs($user, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/plan-orders/{$order->id}/upgrade-discount-preview", [
                'plan_id' => $big->id,
                'discount_code' => 'NOPE',
            ])
            ->assertStatus(422)
            ->assertJsonPath('errors.discount_code.0', 'Kode diskon tidak ditemukan atau sudah tidak berlaku.');

        $charged = $this->upgrade($user, $order, $big, $code->code);

        $this->assertSame((float) $preview['amount'], (float) $charged['amount']);
        $this->assertSame((float) $preview['discount_amount'], (float) $charged['discount_amount']);
    }

    /**
     * The plan pivot is checked against the TARGET plan: a code sold for the
     * plan being left behind is not a discount on the one being bought.
     */
    public function test_the_plan_restriction_reads_the_target_plan(): void
    {
        $user = User::factory()->create();
        $small = $this->small();
        $big = $this->big();

        $forSmall = $this->code();
        $forSmall->plans()->attach($small->id);
        $forBig = $this->code();
        $forBig->plans()->attach($big->id);

        $refused = $this->upgrade($user, $this->paidOrder($this->orgFor($user), $small), $big, $forSmall->code, status: 422);
        $this->assertArrayHasKey('discount_code', $refused['errors']);

        $accepted = $this->upgrade($user, $this->paidOrder($this->orgFor($user), $small), $big, $forBig->code);
        $this->assertSame(225000.0, (float) $accepted['amount']);
    }

    /** A once-per-organization code spent on the first purchase stays spent. */
    public function test_once_per_organization_counts_the_original_purchase(): void
    {
        $user = User::factory()->create();
        $small = $this->small();
        $big = $this->big();
        $code = $this->code(['once_per_organization' => true]);

        $spentOrg = $this->orgFor($user);
        $spent = $this->paidOrder($spentOrg, $small);
        $spent->update(['discount_code_id' => $code->id, 'discount_code' => $code->code]);

        $this->upgrade($user, $spent, $big, $code->code, status: 422);

        // A different organization holding the same kind of order is not
        // blocked: the refusal is about who used it, not about upgrades.
        $this->upgrade($user, $this->paidOrder($this->orgFor($user), $small), $big, $code->code);
    }

    /**
     * Retrying with the same code reopens the bill already issued; a different
     * code retires it and issues a new one, releasing its reservation.
     *
     * Both halves in one test: an assertion that only the reopen happens would
     * pass in a build that ignored the code, and one that only a new bill
     * appears would pass in a build that never reopened anything.
     */
    public function test_a_retry_reopens_the_same_bill_unless_the_code_changed(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $order = $this->paidOrder($org, $this->small());
        $big = $this->big();
        $once = $this->code(['once_per_organization' => true, 'discount_value' => 10]);
        $other = $this->code(['discount_value' => 50]);

        $first = $this->upgrade($user, $order, $big, $once->code);
        EventPlanOrder::whereKey($first['id'])->update(['status' => 'past_due', 'paid_at' => null, 'receipt_number' => null]);

        // Same code: same bill. Resolving again would count this bill's own
        // reservation against a once-per-organization code and refuse it.
        $again = $this->upgrade($user, $order, $big, strtolower($once->code));
        $this->assertSame($first['id'], $again['id']);
        $this->assertSame(1, EventPlanOrder::where('upgrade_of_id', $order->id)->count());

        EventPlanOrder::whereKey($first['id'])->update(['status' => 'past_due', 'paid_at' => null, 'receipt_number' => null]);

        // A different code: the old bill is retired, a new one priced afresh.
        $switched = $this->upgrade($user, $order, $big, $other->code);
        $this->assertNotSame($first['id'], $switched['id']);
        $this->assertNotSame($first['invoice_number'], $switched['invoice_number']);
        $this->assertSame(225000.0, (float) $switched['amount']);
        $this->assertSame('cancelled', EventPlanOrder::whereKey($first['id'])->value('status'));
    }

    /** A bill waiting on a super admin's verification is never swapped out. */
    public function test_a_bill_with_a_transfer_proof_is_not_replaced(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $order = $this->paidOrder($org, $this->small());
        $big = $this->big();

        $first = $this->upgrade($user, $order, $big);
        EventPlanOrder::whereKey($first['id'])->update([
            'status' => 'past_due',
            'paid_at' => null,
            'receipt_number' => null,
            'payment_proof_url' => 'https://example.test/proof.jpg',
        ]);

        $this->upgrade($user, $order, $big, $this->code()->code, status: 403);

        $this->assertSame('past_due', EventPlanOrder::whereKey($first['id'])->value('status'));
        $this->assertSame(1, EventPlanOrder::where('upgrade_of_id', $order->id)->count());
    }

    /**
     * A 100% code settles the upgrade without the gateway, and the event moves
     * onto the bigger plan exactly as a paid top-up would move it.
     */
    public function test_a_full_discount_settles_the_upgrade_and_moves_the_event(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $small = $this->small();
        $big = $this->big();
        $event = $this->eventOn($org, $small);
        $order = $org->planOrders()->where('event_id', $event->id)->firstOrFail();
        $order->update(['amount' => 350000]);

        $upgraded = $this->upgrade($user, $order, $big, $this->code(['discount_value' => 100])->code);

        $this->assertSame('paid', $upgraded['status']);
        $this->assertSame(0.0, (float) $upgraded['amount']);
        $this->assertNull(EventPlanOrder::whereKey($upgraded['id'])->value('midtrans_order_id'));
        $this->assertSame($big->id, $event->fresh()->plan_id);
    }

    /** The preview is a money door: `org.admin`, like the upgrade itself. */
    public function test_an_operator_cannot_preview(): void
    {
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);
        $order = $this->paidOrder($org, $this->small());
        $operator = User::factory()->create();
        $org->members()->create(['user_id' => $operator->id, 'role' => 'operator']);

        $this->actingAs($operator, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/plan-orders/{$order->id}/upgrade-discount-preview", [
                'plan_id' => $this->big()->id,
                'discount_code' => $this->code()->code,
            ])
            ->assertStatus(403);
    }
}
