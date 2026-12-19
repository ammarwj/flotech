<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\PlanOrder\CheckoutRequest;
use App\Http\Resources\EventPlanOrderResource;
use App\Http\Resources\PlanResource;
use App\Http\Resources\PlatformBankAccountResource;
use App\Models\EventPlanOrder;
use App\Models\Organization;
use App\Models\Plan;
use App\Models\SiteSetting;
use App\Services\BillingDocumentService;
use App\Services\DiscountCodeService;
use App\Services\EventPlanOrderService;
use App\Services\PlanGate;
use App\Support\ApiResponse;
use App\Support\DomainAddonRules;
use App\Support\DomainAddons;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\Response;

/**
 * Buying plans on behalf of an organization.
 *
 * These routes sit under `organizations/{organization}/...`, so every action
 * that also binds a {planOrder} has to declare `$organization` positionally
 * ahead of it — unused in the body, but dropping it shifts the bindings and
 * Laravel resolves the wrong model.
 */
class PlanOrderController extends Controller
{
    public function __construct(
        protected EventPlanOrderService $orders,
        protected BillingDocumentService $documents,
        protected PlanGate $gate,
        protected DiscountCodeService $discounts,
    ) {}

    /**
     * Every order this organization has raised, paid or not.
     *
     * There is deliberately no second endpoint for "credits available to
     * spend": the resource carries `event_id` and `consumed_at`, so the client
     * filters unspent ones itself. One endpoint, one shape.
     */
    public function index(Request $request): JsonResponse
    {
        /** @var Organization $org */
        $org = $request->attributes->get('organization');

        // `plan.features`, not just `plan`: PlanResource emits both `features`
        // and `feature_details` behind whenLoaded('features'), and the
        // create-event form reads the caps out of `features` to disable the
        // controls a plan does not allow. Without it every cap reads as
        // unlimited and the form only finds out on submit.
        $orders = $org->planOrders()->with(['plan.features', 'event'])->latest()->get();

        return ApiResponse::success(EventPlanOrderResource::collection($orders));
    }

    /**
     * Buy a plan: create a pending order and open its payment.
     */
    public function checkout(CheckoutRequest $request): JsonResponse
    {
        /** @var Organization $org */
        $org = $request->attributes->get('organization');
        $plan = Plan::findOrFail($request->input('plan_id'));

        // The add-on is optional here, so an absent `domain_kind` means "no
        // domain" — not a validation failure. CheckoutRequest carries the shape
        // rules; the cross-row checks need a validator instance, which is why
        // they run here rather than in the FormRequest.
        $addonValidator = Validator::make($request->all(), DomainAddonRules::rules(), DomainAddonRules::messages());
        DomainAddonRules::check($addonValidator);
        $addon = $addonValidator->validate();

        $result = $this->orders->checkout(
            $org,
            $plan,
            $request->string('payment_channel')->toString() ?: null,
            $request->string('discount_code')->toString() ?: null,
            ($addon['domain_kind'] ?? null) === null
                ? null
                : ['kind' => $addon['domain_kind'], 'domain' => $addon['domain_name'] ?? null],
        );

        return ApiResponse::success($this->checkoutPayload($result), 'Checkout dibuat', 201);
    }

    /**
     * What a discount code would do to this plan's price, before committing to
     * a purchase.
     *
     * Same DiscountCodeService::resolve() the checkout runs, so a code accepted
     * here can never be refused at the till — and the amount returned is what
     * the fee preview in the channel picker must be built from, since the client
     * never computes a discount itself.
     */
    public function discountPreview(Request $request): JsonResponse
    {
        /** @var Organization $org */
        $org = $request->attributes->get('organization');

        $data = $request->validate([
            'plan_id' => ['required', 'uuid', Rule::exists('plans', 'id')->where('is_active', true)],
            // `filled`, not just `required`: a code of nothing but spaces passes
            // `required`, normalizes to '' and comes back from resolve() as
            // "no code given" — which has no row to read a discount off.
            'discount_code' => ['required', 'string', 'filled', 'max:40'],
        ], [
            'plan_id.exists' => 'Paket itu sudah tidak tersedia.',
            'discount_code.required' => 'Masukkan kode diskon.',
        ]);

        $plan = Plan::findOrFail($data['plan_id']);
        $resolution = $this->discounts->resolve($data['discount_code'], $org, $plan);

        return ApiResponse::success([
            'code' => $resolution['code']->code,
            'description' => $resolution['code']->description,
            'discount_type' => $resolution['code']->discount_type,
            'discount_value' => (float) $resolution['code']->discount_value,
            'discount_amount' => $resolution['discount'],
            'price' => (float) $plan->price,
            'amount' => $resolution['amount'],
        ], 'Kode diskon dipakai');
    }

    /**
     * Options for moving this order onto a bigger plan, with what each costs.
     *
     * The list is computed rather than "every plan dearer than this one":
     * PlanGate::planCovers() is the same test checkoutUpgrade() enforces, so a
     * plan can never be offered here and then refused at the till.
     */
    public function upgradeOptions(Request $request, string $organization, EventPlanOrder $planOrder): JsonResponse
    {
        $planOrder = $this->authorizeOrder($request, $planOrder);

        if ($planOrder->status !== 'paid' || $planOrder->isSuperseded()) {
            return ApiResponse::success([]);
        }

        $planOrder->loadMissing('plan.features');
        $paid = $planOrder->paidTowardsPlan();

        $options = Plan::where('is_active', true)
            ->with('features')
            ->orderBy('sort_order')
            ->get()
            ->filter(fn (Plan $plan) => $plan->id !== $planOrder->plan_id
                && (float) $plan->price - $paid > 0
                && $this->gate->planCovers($planOrder->plan, $plan))
            ->map(fn (Plan $plan) => [
                'plan' => new PlanResource($plan),
                'price_difference' => round((float) $plan->price - $paid, 2),
            ])
            ->values();

        return ApiResponse::success($options);
    }

    /**
     * Raise the top-up bill. There is no matching downgrade, by design — see
     * PlanGate::planCovers().
     */
    public function upgrade(Request $request, string $organization, EventPlanOrder $planOrder): JsonResponse
    {
        $planOrder = $this->authorizeOrder($request, $planOrder);

        $data = $request->validate([
            'plan_id' => ['required', 'uuid', Rule::exists('plans', 'id')->where('is_active', true)],
            'payment_channel' => ['nullable', 'string'],
            'discount_code' => ['nullable', 'string', 'max:40'],
        ], [
            'plan_id.required' => 'Pilih paket tujuan upgrade.',
        ]);

        $result = $this->orders->checkoutUpgrade(
            $planOrder,
            Plan::findOrFail($data['plan_id']),
            $data['payment_channel'] ?? null,
            ($data['discount_code'] ?? null) ?: null,
        );

        return ApiResponse::success($this->checkoutPayload($result), 'Tagihan upgrade dibuat', 201);
    }

    /**
     * What a discount code would do to an upgrade's difference.
     *
     * Same EventPlanOrderService::upgradeQuote() the upgrade itself runs, so a
     * code accepted here cannot be refused or priced differently at the till.
     * `price` is the difference, not the target's catalogue price — that is the
     * figure the discount comes off and what the dialog's summary starts from.
     */
    public function upgradeDiscountPreview(Request $request, string $organization, EventPlanOrder $planOrder): JsonResponse
    {
        $planOrder = $this->authorizeOrder($request, $planOrder);

        $data = $request->validate([
            'plan_id' => ['required', 'uuid', Rule::exists('plans', 'id')->where('is_active', true)],
            // `filled` for the reason discountPreview() gives.
            'discount_code' => ['required', 'string', 'filled', 'max:40'],
        ], [
            'plan_id.exists' => 'Paket itu sudah tidak tersedia.',
            'discount_code.required' => 'Masukkan kode diskon.',
        ]);

        $quote = $this->orders->upgradeQuote($planOrder, Plan::findOrFail($data['plan_id']), $data['discount_code']);
        $discount = $quote['discount'];

        if ($discount === null) {
            // Only reachable through a held bill whose code row has since been
            // deleted: the snapshot still prices it, but there is no code to
            // describe. Answer like a refusal, on the field.
            throw \Illuminate\Validation\ValidationException::withMessages([
                'discount_code' => ['Kode diskon tidak ditemukan atau sudah tidak berlaku.'],
            ]);
        }

        return ApiResponse::success([
            'code' => $discount['code']->code,
            'description' => $discount['code']->description,
            'discount_type' => $discount['code']->discount_type,
            'discount_value' => (float) $discount['code']->discount_value,
            'discount_amount' => $discount['discount'],
            'price' => $quote['difference'],
            'amount' => $quote['amount'],
        ], 'Kode diskon dipakai');
    }

    /**
     * What a domain add-on would cost, before committing to it.
     *
     * Runs the same DomainAddons::quote() the checkout does, so nothing priced
     * here can be billed differently at the till — the same arrangement as
     * `plan-orders/discount-preview`, and for the same reason: the client never
     * computes a price itself, and the figure returned here is what gets handed
     * to ChannelPicker so the percentage-fee preview is built on the amount
     * actually charged.
     *
     * Validation of the *name* deliberately runs here too, through the shared
     * rules — a subdomain already taken, a reserved label, an unsellable TLD are
     * all things the organizer can act on, and finding out at the till instead
     * means paying first.
     */
    public function domainPreview(Request $request): JsonResponse
    {
        $validator = Validator::make(
            $request->all(),
            DomainAddonRules::rules(required: true),
            DomainAddonRules::messages(),
        );

        DomainAddonRules::check($validator);

        $data = $validator->validate();
        $quote = DomainAddons::quote($data['domain_kind'], $data['domain_name'] ?? null);

        return ApiResponse::success([
            'domain_kind' => $data['domain_kind'],
            // Echoed in the shape it will be stored in, so the dialog can show
            // the organizer the full hostname they are buying rather than the
            // label they typed.
            'domain_name' => DomainAddonRules::hostFor($data['domain_kind'], $data['domain_name'] ?? null),
            'setup_amount' => $quote['setup'],
            'register_amount' => $quote['registration'],
            'amount' => $quote['total'],
        ], 'Harga add-on domain');
    }

    /**
     * Buy a domain for an event that already exists.
     *
     * Separate from `plan-orders/checkout`, which takes the add-on alongside a
     * plan. One service method could not serve both: that one spends a plan
     * price and leaves `event_id` null for a credit to be claimed later, this
     * one has an event in hand and no plan at all.
     */
    public function domainCheckout(Request $request): JsonResponse
    {
        /** @var Organization $org */
        $org = $request->attributes->get('organization');

        // Scoped to the organization, not merely proven to exist: buying a
        // domain for someone else's event would attach a hostname they never
        // asked for. Resolved before validation so the availability check below
        // can exclude this event's own outstanding order — re-buying a domain
        // for the event that already holds it is a renewal, not a collision.
        $eventId = (string) $request->input('event_id');
        $event = $eventId === '' ? null : $org->events()->whereKey($eventId)->first();

        if (! $event) {
            return ApiResponse::error(
                'Event itu tidak ditemukan.',
                ['event_id' => ['Pilih event yang akan dipasangi domain.']],
                422,
            );
        }

        $validator = Validator::make($request->all(), [
            'payment_channel' => ['nullable', 'string'],
            ...DomainAddonRules::rules(required: true),
        ], DomainAddonRules::messages());

        DomainAddonRules::check($validator, excluding: $event);

        $data = $validator->validate();

        $result = $this->orders->checkoutAddon(
            $org,
            $event,
            ['kind' => $data['domain_kind'], 'domain' => $data['domain_name'] ?? null],
            $data['payment_channel'] ?? null,
        );

        return ApiResponse::success($this->checkoutPayload($result), 'Checkout domain dibuat', 201);
    }

    /**
     * Reopen payment for an unpaid invoice.
     */
    public function pay(Request $request, string $organization, EventPlanOrder $planOrder): JsonResponse
    {
        $planOrder = $this->authorizeOrder($request, $planOrder);

        if ($planOrder->status !== 'past_due') {
            return ApiResponse::error('Tagihan ini tidak menunggu pembayaran.', null, 422);
        }

        // Belt and braces: a consumed order cannot also be past_due, but paying
        // for a credit that has already been spent on an event would be taking
        // money for nothing, so the invariant is stated rather than assumed.
        if ($planOrder->event_id !== null) {
            return ApiResponse::error('Paket ini sudah dipakai untuk sebuah event.', null, 422);
        }

        // A retired order is not payable either: its successor holds the
        // entitlement, and reopening it would bill for a move already made.
        if ($planOrder->isSuperseded()) {
            return ApiResponse::error('Paket ini sudah di-upgrade ke paket lain.', null, 422);
        }

        // pay() re-derives the rail, which would flip a manual bill to gateway
        // and strand the receipt already sitting in the super admin's queue.
        if ($planOrder->isAwaitingVerification()) {
            return ApiResponse::error('Bukti pembayaranmu sedang diperiksa admin.', null, 422);
        }

        $result = $this->orders->pay($planOrder, $request->string('payment_channel')->toString() ?: null);

        return ApiResponse::success($this->checkoutPayload($result), 'Pembayaran dibuka');
    }

    /**
     * The organizer's transfer receipt for a manual plan payment.
     *
     * Behind `org.admin` like the rest of this controller: uploading proof
     * commits the organization to a bill, which is not a gate operator's call.
     */
    public function proof(Request $request, string $organization, EventPlanOrder $planOrder): JsonResponse
    {
        $planOrder = $this->authorizeOrder($request, $planOrder);

        $data = $request->validate([
            'payment_proof_url' => ['required', 'string', 'url', 'max:2048'],
        ], [
            'payment_proof_url.required' => 'Bukti pembayaran wajib diunggah.',
        ]);

        $this->orders->submitProof($planOrder, $data['payment_proof_url']);

        return ApiResponse::success(
            new EventPlanOrderResource($planOrder->fresh()->load('plan')),
            'Bukti pembayaran terkirim. Menunggu verifikasi admin flo-event.',
        );
    }

    public function invoice(Request $request, string $organization, EventPlanOrder $planOrder): Response
    {
        return $this->documents->invoice($this->authorizeOrder($request, $planOrder));
    }

    public function receipt(Request $request, string $organization, EventPlanOrder $planOrder): Response
    {
        $planOrder = $this->authorizeOrder($request, $planOrder);

        if (! $planOrder->paid_at) {
            return ApiResponse::error('Kwitansi baru tersedia setelah pembayaran lunas.', null, 403);
        }

        return $this->documents->receipt($planOrder);
    }

    /**
     * An order id in the URL is not proof of ownership — the tenant middleware
     * only vouches for the organization, not for this row.
     */
    protected function authorizeOrder(Request $request, EventPlanOrder $planOrder): EventPlanOrder
    {
        /** @var Organization $org */
        $org = $request->attributes->get('organization');

        abort_if($planOrder->organization_id !== $org->id, 404);

        return $planOrder;
    }

    /**
     * @param  array{order: EventPlanOrder, snap_token: string|null, redirect_url: string|null, mock: bool, payment_method: string, bank_account: SiteSetting|null}  $result
     * @return array<string, mixed>
     */
    protected function checkoutPayload(array $result): array
    {
        return [
            'plan_order' => new EventPlanOrderResource($result['order']),
            'snap_token' => $result['snap_token'],
            'redirect_url' => $result['redirect_url'],
            'mock' => $result['mock'],
            // Same shape every "start a payment" response has, so the client
            // reads one branch for tickets, registrations and plans alike.
            'payment_method' => $result['payment_method'],
            'bank_account' => $result['bank_account']
                ? new PlatformBankAccountResource($result['bank_account'])
                : null,
        ];
    }
}
