<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Concerns\ResolvesEventScope;
use App\Http\Controllers\Controller;
use App\Http\Requests\Event\PreviewEventBroadcastRequest;
use App\Http\Requests\Event\StoreEventBroadcastRequest;
use App\Http\Resources\EventBroadcastRecipientResource;
use App\Http\Resources\EventBroadcastResource;
use App\Models\Event;
use App\Services\EventBroadcastService;
use App\Services\PlanGate;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Announcements an organizer sends to one event's participants.
 *
 * **`org.admin`, not `tenant`.** Mail going out over the organization's name to
 * hundreds of people cannot be recalled, which puts it with approving a transfer
 * receipt rather than with the price lists: a gate operator scanning tickets has
 * no business writing to the people in the queue. (`event.perm.*` would be the
 * other option and is deliberately not used — an announcement spans the ticket
 * and registration rails at once, so there is no single category that owns it,
 * and admitting whichever operator holds one of them would be an access rule
 * that reads differently per audience ticked.)
 *
 * Gated on the `email_broadcast` feature key with the organizer-door shape: 403
 * plus `errors.feature`, which `isPlanLimitError()` turns into a toast.
 */
class EventBroadcastController extends Controller
{
    use ResolvesEventScope;

    public function __construct(
        protected EventBroadcastService $broadcasts,
        protected PlanGate $gate,
    ) {}

    /**
     * The log, plus what each audience would reach right now.
     *
     * **Not gated**, unlike the two write doors below, and the asymmetry is the
     * point: reading your own (necessarily empty) log is not the feature, and a
     * 403 here would leave the page unable to render the panel that explains the
     * plan does not include this. The audience counts come from the same
     * resolver the send uses, so nothing is quoted here that the send would
     * compute differently.
     */
    public function index(Request $request, string $organization, string $event): JsonResponse
    {
        $event = $this->findEvent($request, $event);

        $broadcasts = $event->broadcasts()
            ->with('author:id,full_name')
            ->latest()
            ->limit(50)
            ->get();

        return ApiResponse::success([
            'items' => EventBroadcastResource::collection($broadcasts),
            'audiences' => $this->broadcasts->summary($event),
            // So the client never has to decide what this event can be written
            // to on — the same reason `effective_payment_method` is published
            // instead of letting two readers combine the rules themselves.
            'enabled' => $this->gate->allows($event, 'email_broadcast'),
        ]);
    }

    /**
     * Who one broadcast actually went to, paginated.
     *
     * The counts on the card say how many; this says which addresses, and the
     * difference matters precisely because the team rail cannot reach everyone:
     * an organizer looking at "412 terkirim, 6 gagal" has no way to find out
     * WHICH six from the card alone, and the six are the ones who need telling
     * by other means.
     *
     * **Ungated for the same reason `index()` is**: reading a log of letters
     * already sent is not the feature being sold, and a 403 here would hide the
     * record from an organizer whose plan lapsed after they sent it.
     *
     * Scoped through the event relation rather than by id, so a broadcast
     * belonging to another event (or another tenant) is a 404 by construction
     * instead of by a check somebody has to remember to write.
     */
    public function recipients(Request $request, string $organization, string $event, string $broadcast): JsonResponse
    {
        $event = $this->findEvent($request, $event);

        $filters = $request->validate([
            'page' => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
            'status' => ['nullable', 'string', 'in:pending,sent,failed'],
        ]);

        $row = $event->broadcasts()->findOrFail($broadcast);

        $page = $row->recipients()
            ->when(
                $filters['status'] ?? null,
                fn ($query, string $status) => $query->where('status', $status),
            )
            // Failures first, then the rest by address: the row an organizer
            // opened this dialog to find is the one that did not arrive, and
            // burying it on page four of an alphabetical list is the same as not
            // publishing it.
            ->orderByRaw("case when status = 'failed' then 0 else 1 end")
            ->orderBy('email')
            ->paginate(min((int) ($filters['per_page'] ?? 25), 100));

        return ApiResponse::success([
            'items' => EventBroadcastRecipientResource::collection($page->items()),
            'meta' => [
                'page' => $page->currentPage(),
                'last_page' => $page->lastPage(),
                'count' => $page->total(),
            ],
            // The same three numbers the card carries, so the dialog's header
            // cannot disagree with the card that opened it.
            'progress' => $row->progress(),
        ]);
    }

    /**
     * How many people the ticked audiences add up to, deduplicated.
     *
     * Its own endpoint rather than a count the client assembles from `index`:
     * one buyer who also manages a team is one letter, and only the server can
     * say so. The precedent is `plan-orders/discount-preview` — a number shown
     * before the confirm dialog must come from the code that will do the work.
     */
    public function preview(PreviewEventBroadcastRequest $request, string $organization, string $event): JsonResponse
    {
        $event = $this->findEvent($request, $event);
        $this->assertEnabled($event);

        return ApiResponse::success(
            $this->broadcasts->preview($event, $request->validated('audiences')),
        );
    }

    public function store(StoreEventBroadcastRequest $request, string $organization, string $event): JsonResponse
    {
        $event = $this->findEvent($request, $event);
        $this->assertEnabled($event);

        $data = $request->validated();

        $broadcast = $this->broadcasts->create(
            $event,
            $request->user(),
            $data['subject'],
            $data['body'],
            $data['audiences'],
        );

        // Refused rather than queued, and 422 on the audience field rather than
        // a toast: an empty audience is the one failure the organizer can act on
        // from the form they are looking at, and a "terkirim" over nothing at
        // all is the quietest way for this feature to do nothing.
        if ($broadcast->recipients_total === 0) {
            $broadcast->delete();

            return ApiResponse::error('Tidak ada penerima dengan alamat email di pilihan itu.', [
                'audiences' => ['Tidak ada penerima dengan alamat email di pilihan itu.'],
            ], 422);
        }

        return ApiResponse::success(
            new EventBroadcastResource($broadcast->load('author:id,full_name')),
            'Broadcast dikirim ke '.$broadcast->recipients_total.' penerima',
            201,
        );
    }

    /**
     * 403 + `errors.feature`, the organizer-door default (RegistrationController,
     * ExportController, CertificateController).
     */
    protected function assertEnabled(Event $event): void
    {
        if ($this->gate->allows($event, 'email_broadcast')) {
            return;
        }

        ApiResponse::error(
            'Broadcast email tidak tersedia di paket event ini.',
            ['feature' => 'email_broadcast'],
            403,
        )->throwResponse();
    }

    protected function findEvent(Request $request, string $eventId): Event
    {
        return $this->scopedEvent($request, $eventId);
    }
}
