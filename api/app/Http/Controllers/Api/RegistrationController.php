<?php

namespace App\Http\Controllers\Api;

use App\Exports\RegistrationTemplateExportBundle;
use App\Http\Controllers\Concerns\ResolvesEventScope;
use App\Http\Controllers\Controller;
use App\Http\Requests\Event\RegisterTeamRequest;
use App\Http\Resources\TeamResource;
use App\Imports\TeamRosterImport;
use App\Models\Event;
use App\Models\Team;
use App\Notifications\TeamStatusChanged;
use App\Services\ParticipantDocumentService;
use App\Services\PlanGate;
use App\Services\TeamRosterService;
use App\Support\ApiResponse;
use App\Support\Search;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\Rule;
use Maatwebsite\Excel\Facades\Excel;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

class RegistrationController extends Controller
{
    use ResolvesEventScope;

    public function __construct(
        protected PlanGate $gate,
        protected TeamRosterService $roster,
        protected ParticipantDocumentService $documents,
    ) {}

    /**
     * List team registrations for an event (organizer view).
     *
     * Paginated when `page` is sent — the registrations page always sends it.
     * `limit`/no-params stays the old unpaginated shape: the manual-match team
     * picker (`searchRegistrations`, always with `limit`) and the schedule
     * page's standings/draw team list (`getRegistrations`, no params at all)
     * both need every matching row in one response, not a page of them.
     */
    public function index(Request $request, string $organization, string $event): JsonResponse
    {
        $eventModel = $this->event($request, $event);
        $filters = [
            'search' => trim((string) $request->query('search', '')) ?: null,
            'category_id' => $request->query('category_id'),
            'status' => $request->query('status'),
            'group' => $request->query('group'),
        ];

        if ($request->query('page') !== null) {
            $perPage = min((int) $request->query('per_page', 20), 100);
            $page = $this->sorted($this->filtered($eventModel, $filters), $request->query('sort'))
                ->with(['players.documents', 'officials.documents', 'documents', 'category'])
                ->paginate(max(1, $perPage));

            return ApiResponse::success([
                'items' => TeamResource::collection($page->items()),
                'meta' => [
                    'page' => $page->currentPage(),
                    'last_page' => $page->lastPage(),
                    'count' => $page->total(),
                ],
                // The status chip counts and the header cards, both server-side
                // and both ignoring the filters they don't ask about — a chip
                // naming its own filter counts without it, exactly like
                // RaceEntryController's summary() ignores the status pill.
                'summary' => $this->summary($eventModel),
                'counts' => $this->statusCounts($eventModel, $filters),
                'categories' => $this->categoryCounts($eventModel, $filters),
            ]);
        }

        $query = $this->sorted($this->filtered($eventModel, $filters), $request->query('sort'))
            ->with(['players.documents', 'officials.documents', 'documents', 'category']);

        $limit = (int) $request->query('limit', 0);
        $teams = $limit > 0 ? $query->limit($limit)->get() : $query->get();

        return ApiResponse::success(TeamResource::collection($teams));
    }

    /**
     * The event's teams with the optional filters every branch (and the chip
     * counts, each dropping one of them) shares. The manual-match team picker
     * searches by name this way instead of shipping every registration to the
     * browser.
     *
     * @param  array{search: ?string, category_id: mixed, status: mixed, group: mixed}  $filters
     */
    protected function filtered(Event $event, array $filters): HasMany
    {
        $query = $event->teams();

        if ($filters['search'] !== null) {
            // Case-insensitive on both pgsql (prod) and sqlite (tests), with the
            // wildcards a user typed searched for literally — see App\Support\Search.
            Search::anyColumn($query, ['name'], $filters['search']);
        }
        if ($filters['category_id'] !== null) {
            $query->where('category_id', $filters['category_id']);
        }
        if ($filters['status'] !== null) {
            $query->where('status', $filters['status']);
        }
        if ($filters['group'] !== null) {
            $query->where('group_name', $filters['group']);
        }

        return $query;
    }

    /**
     * Only the registrations page's own sort select sends this — every other
     * caller (team picker, schedule page) is fine with the default.
     */
    protected function sorted(HasMany $query, ?string $sort): HasMany
    {
        return match ($sort) {
            'registered_asc' => $query->oldest('registered_at'),
            'name_asc' => $query->orderBy('name'),
            'name_desc' => $query->orderByDesc('name'),
            default => $query->latest('registered_at'),
        };
    }

    /**
     * The header cards: how many teams total, pending, approved, and how many
     * paid receipts are still waiting on a verdict.
     *
     * Ignores every filter — search, category, status — same as before
     * pagination: these describe the whole event, not whatever is currently
     * typed in the search box or selected in the category tabs.
     */
    protected function summary(Event $event): array
    {
        $all = $event->teams();

        return [
            'total' => (clone $all)->count(),
            'pending' => (clone $all)->where('status', 'pending')->count(),
            'approved' => (clone $all)->where('status', 'approved')->count(),
            'awaiting_verification' => (clone $all)->awaitingVerification()->count(),
        ];
    }

    /**
     * The status filter chip counts — "Menunggu 12" etc. Scoped by
     * search/category (so the counts describe what each chip would actually
     * show on top of the current search box and category tab) but never by
     * status itself, the thing being counted.
     */
    protected function statusCounts(Event $event, array $filters): array
    {
        $scoped = $this->filtered($event, [...$filters, 'status' => null]);

        return [
            'all' => (clone $scoped)->count(),
            'pending' => (clone $scoped)->where('status', 'pending')->count(),
            'approved' => (clone $scoped)->where('status', 'approved')->count(),
            'rejected' => (clone $scoped)->where('status', 'rejected')->count(),
        ];
    }

    /**
     * Every category the event runs, each with how many teams match the
     * current search — but never the category filter itself, so every tab
     * (including the one not selected) keeps a real count instead of 0.
     */
    protected function categoryCounts(Event $event, array $filters): array
    {
        $scoped = $this->filtered($event, [...$filters, 'category_id' => null, 'status' => null]);

        return $event->categories()
            ->get(['id', 'name'])
            ->map(fn ($c) => [
                'id' => $c->id,
                'name' => $c->name,
                'count' => (clone $scoped)->where('category_id', $c->id)->count(),
            ])
            ->all();
    }

    /**
     * Enter a team by hand (offline registration).
     *
     * Not every tournament is filled through this app: teams still sign up over
     * WhatsApp, on paper, or by paying the organizer directly. Such a team is
     * approved on arrival — the organizer entering it *is* the verification —
     * and its fee is settled outside the platform.
     *
     * That last part is why nothing is credited to the wallet: the money never
     * passed through us, so inventing a ledger entry for it would make the
     * organizer's balance claim funds the platform is not holding.
     */
    public function store(RegisterTeamRequest $request, string $organization, string $event): JsonResponse
    {
        $eventModel = $this->event($request, $event);

        $data = $request->validated();
        $category = $eventModel->categories()->findOrFail($data['category_id']);

        // The same two ceilings the public form respects — an offline entry may
        // not be a way around the category's quota or the plan's. Both are now
        // counted per category: the plan caps entries inside each category, so
        // a four-category event gets four separate allowances.
        $categoryTeams = $category->teams()->whereNotIn('status', ['rejected', 'withdrawn'])->count();
        if ($category->max_teams !== null && $categoryTeams >= $category->max_teams) {
            return ApiResponse::error('Kuota tim untuk kategori ini sudah penuh.', null, 422);
        }

        if (! $this->gate->withinLimit($eventModel, 'max_teams_per_category', $categoryTeams)) {
            return ApiResponse::error(
                'Batas jumlah entri per kategori untuk paket event ini sudah tercapai.',
                ['feature' => 'max_teams_per_category'],
                403,
            );
        }

        $team = DB::transaction(function () use ($eventModel, $category, $data) {
            $team = $eventModel->teams()->create([
                'category_id' => $category->id,
                'name' => $data['name'],
                'logo_url' => $data['logo_url'] ?? null,
                'contact_name' => $data['contact_name'] ?? null,
                'contact_phone' => $data['contact_phone'] ?? null,
                'status' => 'approved',
                'registered_at' => Carbon::now(),
                'approved_at' => Carbon::now(),
                // Settled offline: paid as far as the tournament is concerned,
                // but zero rupiah of it belongs to the platform.
                'payment_status' => 'paid',
                'payment_amount' => 0,
                'platform_fee' => 0,
            ]);

            $this->roster->applyCustomFields($team, $data['custom_fields'] ?? []);
            $this->roster->syncPlayers($team, $data['players'] ?? []);
            $this->roster->syncOfficials($team, $data['officials'] ?? []);
            $this->roster->syncDocuments($team, $data['documents'] ?? []);

            return $team;
        });

        return ApiResponse::success(
            new TeamResource($team->fresh()->load(['players.documents', 'officials.documents', 'documents', 'category'])),
            'Tim berhasil ditambahkan.',
            201,
        );
    }

    /**
     * Edit a team's details and roster from the organizer side.
     *
     * Manually entered teams have no participant account behind them, so without
     * this there would be no way to fix a typo or add a player who turned up
     * late — the participant dashboard is not reachable for them.
     */
    public function update(RegisterTeamRequest $request, string $organization, string $event, string $team): JsonResponse
    {
        $eventModel = $this->event($request, $event);
        $teamModel = $eventModel->teams()->findOrFail($team);

        $data = $request->validated();
        $category = $eventModel->categories()->findOrFail($data['category_id']);

        DB::transaction(function () use ($teamModel, $category, $data) {
            $teamModel->update([
                'category_id' => $category->id,
                'name' => $data['name'],
                'logo_url' => $data['logo_url'] ?? null,
                'contact_name' => $data['contact_name'] ?? null,
                'contact_phone' => $data['contact_phone'] ?? null,
            ]);

            // Null, not [], when the key is absent: a client that predates the
            // custom fields must not clear the answers already stored.
            $this->roster->applyCustomFields($teamModel, $data['custom_fields'] ?? null);

            $this->roster->syncPlayers($teamModel, $data['players'] ?? []);

            // Guarded, unlike the roster above: a client that predates the bench
            // doesn't send the key at all, and that must not wipe it.
            if (array_key_exists('officials', $data)) {
                $this->roster->syncOfficials($teamModel, $data['officials']);
            }

            if (array_key_exists('documents', $data)) {
                $this->roster->syncDocuments($teamModel, $data['documents']);
            }
        });

        return ApiResponse::success(
            new TeamResource($teamModel->fresh()->load(['players.documents', 'officials.documents', 'documents', 'category'])),
            'Data tim diperbarui',
        );
    }

    /**
     * The blank template for bulk-importing teams into one category.
     *
     * Shaped for that category alone (single/double/team) — the same reason
     * import() below is scoped the same way. See RegistrationTemplateColumns.
     */
    public function importTemplate(Request $request, string $organization, string $event): Response
    {
        $eventModel = $this->event($request, $event);

        $validated = $request->validate([
            'category_id' => ['required', 'uuid'],
        ]);

        $category = $eventModel->categories()->findOrFail($validated['category_id']);

        return Excel::download(
            new RegistrationTemplateExportBundle($category),
            "template-{$category->slug}.xlsx",
        );
    }

    /**
     * Bulk-create teams from a filled-in template, through the exact same
     * write path as a single manual entry — see TeamRosterImport.
     */
    public function import(Request $request, string $organization, string $event): JsonResponse
    {
        $eventModel = $this->event($request, $event);

        $validated = $request->validate([
            'category_id' => ['required', 'uuid'],
            'file' => ['required', 'file', 'mimes:xlsx,xls', 'max:5120'],
        ]);

        $category = $eventModel->categories()->findOrFail($validated['category_id']);

        $import = new TeamRosterImport($eventModel, $category, $this->roster, $this->gate);
        Excel::import($import, $request->file('file'));

        if ($import->created() === 0 && $import->errors() === []) {
            return ApiResponse::error('File kosong atau format tidak sesuai template.', null, 422);
        }

        return ApiResponse::success([
            'created' => $import->created(),
            'errors' => $import->errors(),
        ], 'Import selesai diproses.');
    }

    /**
     * Approve / reject / change a registration's status.
     */
    /**
     * The registration fee's invoice and receipt, for the organizer.
     *
     * The same documents the manager downloads from /my-teams — they name the
     * organizer as the issuer, because the fee is theirs. A separate route
     * rather than reusing that one: this is scoped by the event through
     * `tenant`, while the manager's is scoped by their own session, and one
     * endpoint cannot answer to both without deciding which.
     *
     * A free registration has no numbers and so no documents: 404.
     */
    public function invoice(Request $request, string $organization, string $event, string $team): Response
    {
        return $this->document($request, $event, $team, 'invoice');
    }

    public function receipt(Request $request, string $organization, string $event, string $team): Response|JsonResponse
    {
        return $this->document($request, $event, $team, 'receipt');
    }

    /** @param  'invoice'|'receipt'  $kind */
    protected function document(Request $request, string $event, string $team, string $kind): Response|JsonResponse
    {
        $teamModel = $this->event($request, $event)
            ->teams()
            ->with('event.organization', 'category')
            ->findOrFail($team);

        abort_if($teamModel->{"{$kind}_number"} === null, 404);

        if ($kind === 'receipt' && ! $teamModel->paid_at) {
            return ApiResponse::error('Kwitansi baru tersedia setelah pembayaran lunas.', null, 403);
        }

        return $this->documents->{$kind}($teamModel);
    }

    public function updateStatus(Request $request, string $organization, string $event, string $team): JsonResponse
    {
        $eventModel = $this->event($request, $event);
        $teamModel = $eventModel->teams()->findOrFail($team);

        $validated = $request->validate([
            'status' => ['required', Rule::in(['pending', 'approved', 'rejected', 'disqualified', 'withdrawn'])],
            'group_name' => ['nullable', 'string', 'max:10'],
        ]);

        $previous = $teamModel->status;

        $teamModel->update([
            'status' => $validated['status'],
            'group_name' => $validated['group_name'] ?? $teamModel->group_name,
            'approved_at' => $validated['status'] === 'approved' ? Carbon::now() : null,
        ]);

        // Only on a real transition: re-saving "approved" (to set a group, say)
        // must not mail the manager the same verdict twice.
        if ($previous !== $validated['status']) {
            $this->announceStatus($teamModel, $validated['status']);
        }

        return ApiResponse::success(new TeamResource($teamModel->load(['players.documents', 'officials.documents', 'documents'])), 'Status pendaftaran diperbarui');
    }

    /**
     * Mail the manager the organizer's verdict.
     *
     * A team the organizer typed in themselves (offline entry) has no manager
     * account and gets nothing — teams carry a phone number, not an email. The
     * verdict is already saved, so a queue hiccup must not turn it into a 500.
     */
    protected function announceStatus(Team $team, string $status): void
    {
        if (! in_array($status, TeamStatusChanged::NOTIFIABLE, true)) {
            return;
        }

        try {
            $team->manager?->notify(new TeamStatusChanged($team->load('event'), $status));
        } catch (Throwable $e) {
            Log::error('Gagal mengirim notifikasi status tim', [
                'team_id' => $team->id,
                'status' => $status,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * Resolve an event scoped to the current organization.
     */
    protected function event(Request $request, string $eventId): Event
    {
        return $this->scopedEvent($request, $eventId);
    }
}
