<?php

namespace App\Http\Controllers\Api\Public;

use App\Http\Controllers\Controller;
use App\Http\Requests\Event\RegisterTeamRequest;
use App\Http\Resources\MatchResource;
use App\Http\Resources\PublicBankAccountResource;
use App\Http\Resources\PublicEventListResource;
use App\Http\Resources\PublicEventResource;
use App\Http\Resources\TeamResource;
use App\Models\Event;
use App\Models\EventCategory;
use App\Models\GameMatch;
use App\Models\Organization;
use App\Models\Team;
use App\Notifications\NewTeamRegistered;
use App\Notifications\TeamRegistrationSubmitted;
use App\Services\Catalog;
use App\Services\DisciplineService;
use App\Services\EventDiscountCodeService;
use App\Services\MatchNumberService;
use App\Services\PlanGate;
use App\Services\PlayerStatService;
use App\Services\PodiumService;
use App\Services\RegistrationService;
use App\Support\RacePricing;
use App\Services\StandingService;
use App\Services\TeamRosterService;
use App\Support\ApiResponse;
use App\Support\Search;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

class PublicEventController extends Controller
{
    use Concerns\ResolvesPublicEvent;

    public function __construct(
        protected PlanGate $gate,
        protected RegistrationService $registration,
        protected TeamRosterService $roster,
        protected EventDiscountCodeService $discounts,
        protected RacePricing $pricing,
    ) {}

    /**
     * Public event catalog: every published event, newest live ones first.
     */
    public function index(Request $request): JsonResponse
    {
        $page = Event::query()
            ->where('status', '!=', 'draft')
            // White-labelled events are unlisted. Having bought a domain, the
            // event presents itself as its own site — being one card in our
            // catalogue is the thing the add-on was bought to stop.
            //
            // Spelled as the two columns Event::isWhiteLabel() reads rather than
            // filtered in PHP after the fact: this query paginates, and dropping
            // rows from a page would leave `total` counting events the page does
            // not contain — one row published on two pages while its neighbour
            // vanishes, the same failure the `id` tiebreaker below exists to
            // prevent. The two readings cannot drift because there is nothing
            // else in that method: a live domain is a certified one.
            ->where(fn ($q) => $q->whereNull('custom_domain')->orWhereNull('domain_certified_at'))
            // `plan` is what registrationIsPubliclyOpen() reads; without it the
            // relation is lazy-loaded once per card.
            ->with(['organization', 'categories', 'plan'])
            ->withCount(['teams as approved_teams_count' => fn ($q) => $q->where('status', 'approved')])
            ->withExists(['ticketCategories as tickets_on_sale' => fn ($q) => $q->where('is_active', true)])
            ->when($request->query('org'), fn ($q, $slug) => $q->whereHas(
                'organization',
                fn ($o) => $o->where('slug', $slug)
            ))
            ->when($request->query('sport'), fn ($q, $sport) => $q->where('sport_type', $sport))
            ->when($request->query('status'), fn ($q, $status) => $q->where('status', $status))
            ->when($request->query('search'), function ($q, $term) {
                // Search::anyColumn, bukan `ilike`: yang terakhir cuma ada di
                // Postgres sehingga baris ini tidak bisa diuji, dan tidak
                // meng-escape wildcard — satu `%` yang diketik pengunjung
                // mengembalikan seluruh katalog.
                $q->where(fn ($w) => Search::anyColumn($w, ['name', 'location_name'], (string) $term)
                    ->orWhereHas('organization', fn ($o) => Search::anyColumn($o, ['name'], (string) $term)));
            })
            // Events people can still act on float to the top; finished and
            // cancelled ones sink but stay browsable as an archive.
            ->orderByRaw("case when status in ('open', 'registration_closed', 'ongoing') then 0 else 1 end")
            ->orderBy('start_date', 'desc')
            // Tiebreaker wajib, bukan kosmetik: dua kunci di atas bisa seri
            // (dua event `ongoing` dengan `start_date` sama), dan urutan yang
            // tidak ditentukan + LIMIT/OFFSET memotong tepat di tengah seri —
            // satu baris terbit di dua halaman sementara kembarnya hilang dari
            // katalog sama sekali, padahal `total` tetap benar dan pencarian
            // tetap menemukannya. `id` unik, jadi tidak ada seri yang tersisa.
            ->orderBy('id')
            ->paginate(min((int) $request->query('per_page', 12), 50));

        return ApiResponse::success([
            'items' => PublicEventListResource::collection($page->items()),
            'meta' => [
                'page' => $page->currentPage(),
                'last_page' => $page->lastPage(),
                'total' => $page->total(),
            ],
        ]);
    }

    /**
     * Public landing data for an event addressed by org + event slug.
     */
    public function show(string $orgSlug, string $eventSlug): JsonResponse
    {
        $event = $this->resolve($orgSlug, $eventSlug);

        $event->load([
            'organization',
            'categories',
            // Read by registrationIsPubliclyOpen(), which decides whether this
            // page shows a register button at all.
            'plan',
            'teams' => fn ($q) => $q->where('status', 'approved')->orderBy('name'),
            // Which competition the squad entered. Already public — it is the
            // slug the schedule, the standings and the leaderboard are all
            // addressed by — and it is what lets the roster dialog ask for this
            // team's stats without a second lookup.
            'teams.category',
            'teams.players',
            'teams.officials',
            'sponsors',
            'photos',
        ]);

        // Shirt order happens here rather than in the query. Sorting free text
        // numerically needs a regex and a cast, both of which are spelled
        // differently in every dialect -- the Postgres pair this used to carry
        // made the whole endpoint unrunnable outside prod, so nothing about this
        // payload had a test. A squad is a few dozen rows; PHP can afford it.
        $event->teams->each(fn (Team $t) => $t->setRelation(
            'players',
            $t->players->sortBy([
                fn ($a, $b) => $this->jerseyRank($a->jersey_number) <=> $this->jerseyRank($b->jersey_number),
                fn ($a, $b) => strcmp($a->full_name, $b->full_name),
            ])->values(),
        ));

        return ApiResponse::success(new PublicEventResource($event));
    }

    /**
     * Sort key for a shirt number: numbered players first in numeric order,
     * then everyone whose number is blank or isn't one ("GK-2", "-").
     *
     * @return array{int, int}
     */
    protected function jerseyRank(?string $jersey): array
    {
        return ctype_digit((string) $jersey)
            ? [0, (int) $jersey]
            : [1, 0];
    }

    /**
     * Public schedule (fixtures) for one competition category.
     */
    public function matches(
        MatchNumberService $numbers,
        string $orgSlug,
        string $eventSlug,
        string $categorySlug,
    ): JsonResponse {
        $category = $this->category($this->resolve($orgSlug, $eventSlug), $categorySlug);

        $matches = $category->matches()
            // Daftar yang sama dengan jadwal organizer — lihat
            // GameMatch::fixtureRelations().
            ->with(GameMatch::fixtureRelations($category))
            ->orderByRaw("coalesce(stage, '') asc")
            ->orderBy('round')
            ->orderBy('order')
            ->get();

        // Nomor partai ikut terbit ke publik dengan alasan yang sama seperti
        // peringatan disiplin: slot yang timnya belum ada tetap harus bisa
        // dirujuk, dan penonton membaca bagan yang sama dengan panitia.
        return ApiResponse::success(MatchResource::collection(
            $numbers->attach($category, $matches),
        ));
    }

    /**
     * Public league standings for one competition category.
     */
    public function standings(StandingService $standings, string $orgSlug, string $eventSlug, string $categorySlug): JsonResponse
    {
        $category = $this->category($this->resolve($orgSlug, $eventSlug), $categorySlug);

        return ApiResponse::success($standings->compute($category));
    }

    /**
     * Card tallies and who they keep off the pitch, for one competition
     * category. The same payload the organizer reads.
     *
     * Public on purpose: an opposing squad and the crowd have as much reason to
     * know who may not take the field as the panitia does, and finding out from
     * the schedule beats finding out at kickoff. Nothing here is new to the
     * page — names and shirt numbers are already published by the roster and
     * the leaderboard; what this adds is why a player is sitting out.
     */
    public function discipline(DisciplineService $discipline, string $orgSlug, string $eventSlug, string $categorySlug): JsonResponse
    {
        $category = $this->category($this->resolve($orgSlug, $eventSlug), $categorySlug);

        return ApiResponse::success($discipline->forCategory($category));
    }

    /**
     * Who finished first, second and third, for every category that has
     * finished — the "Juara" tab.
     *
     * One payload for the whole event rather than one per category, because
     * that is the shape of the question: at the end of a tournament "siapa
     * juaranya" means all of it, and a podium is three rows, so asking per
     * category would be a round trip each to assemble what this already is.
     *
     * Categories still being decided are absent rather than sent empty — see
     * PodiumService::forEvent(). The tab is hidden entirely when this comes
     * back empty, which is what keeps a running event from showing a page that
     * only announces that nobody has won yet.
     */
    public function podium(PodiumService $podium, string $orgSlug, string $eventSlug): JsonResponse
    {
        return ApiResponse::success($podium->forEvent($this->resolve($orgSlug, $eventSlug)));
    }

    /**
     * One fixture on its own, for the scoreboard screen.
     *
     * A single match rather than the category's whole schedule because of how it
     * is read: the scoreboard polls while a match is being played, and asking
     * for every fixture of the category to render one of them would re-send the
     * lot every few seconds — including the rosters a racket category eager
     * loads. It also spares the page a `categorySlug` it would otherwise have to
     * be told, when a match id is the only thing a scoreboard URL should carry.
     *
     * The event's sport and the category's name ride along for the same reason:
     * the screen is opened cold in a new tab, so a second round trip for the
     * heading would leave it blank while it waited.
     */
    public function match(string $orgSlug, string $eventSlug, string $matchId): JsonResponse
    {
        $event = $this->resolve($orgSlug, $eventSlug);

        // `category.event` ikut karena blok `clock` di MatchResource membaca
        // rules_config event lewat kategorinya; tanpa itu satu baris ini memicu
        // dua query tambahan diam-diam (preventLazyLoading tidak menyala).
        $match = GameMatch::with(['homeTeam', 'awayTeam', 'rubbers', 'category.event'])->findOrFail($matchId);

        // Same authorization as matchStats(), and for the same reason: the slug
        // pair is the whole of it, so a match that belongs to another event must
        // not be readable through this one's URL.
        abort_if($match->event_id !== $event->id, 404);

        // Partai name their lineups from the rosters, which are only loaded for
        // a category that plays over them — the schedule endpoint draws the same
        // line, and loading them for every fixture would pull two squads along
        // for a sport that has no use for them.
        if ($match->category?->usesRubbers()) {
            $match->load(['homeTeam.players', 'awayTeam.players']);
        }

        return ApiResponse::success([
            'match' => new MatchResource($match),
            'event_name' => $event->name,
            'category_name' => $match->category?->name,
            'timezone' => $event->timezone,
            'sport' => $event->sportDefinition(),
        ]);
    }

    /**
     * Player stats recorded in one match, for the public match detail. Unlike
     * the organizer's editor payload this carries no rosters — only the people
     * who actually registered something, since nothing here is editable.
     *
     * The bench rides along in its own list. A coach sent off is part of what
     * happened in the fixture, and the public schedule already carries the ban it
     * produced — a detail dialog that showed the ban's cause nowhere would be the
     * one screen unable to explain the warning beside it.
     */
    public function matchStats(string $orgSlug, string $eventSlug, string $matchId): JsonResponse
    {
        $event = $this->resolve($orgSlug, $eventSlug);

        $match = GameMatch::with([
            'homeTeam', 'awayTeam',
            'stats.player',
            'officialStats.official',
        ])->findOrFail($matchId);

        // The slug pair is the whole of the authorization here, so the match has
        // to belong to that event — otherwise any match id is readable through
        // any published event's URL.
        abort_if($match->event_id !== $event->id, 404);

        return ApiResponse::success([
            'columns' => Catalog::statColumns($event->sport_type),
            'home_team' => $this->matchStatLine($match, $match->homeTeam, $event->sport_type),
            'away_team' => $this->matchStatLine($match, $match->awayTeam, $event->sport_type),
        ]);
    }

    /**
     * One side of a match detail: the people with something to their name.
     *
     * `players` and `officials` are two lists from two tables, not one list with
     * a type flag: the dialog prints a shirt number beside a player and a jabatan
     * beside a coach, and the bench never carries the goal column the list is
     * sorted by. Same split the write door keeps.
     *
     * @return array<string, mixed>|null
     */
    protected function matchStatLine(GameMatch $match, ?Team $team, ?string $sport): ?array
    {
        if (! $team) {
            return null;
        }

        // Scorers first — that is what a match detail is read for. Ties fall
        // back to name so the order is stable between requests.
        $goalKey = collect(Catalog::statColumns($sport))->firstWhere('role', 'goal')['key'] ?? null;

        $players = $match->stats
            ->where('team_id', $team->id)
            // `!= 0`, not `> 0`: a −4 efisiensi is a number the panitia typed,
            // and dropping it here hides the row from the match detail while the
            // editor that wrote it keeps showing it.
            ->filter(fn ($s) => $s->player !== null && $s->value != 0)
            ->groupBy('player_id')
            ->map(fn ($rows) => [
                'id' => $rows->first()->player->id,
                'full_name' => $rows->first()->player->full_name,
                'jersey_number' => $rows->first()->player->jersey_number,
                'stats' => $rows->mapWithKeys(fn ($s) => [$s->stat_key => $s->value]),
            ])
            ->sortBy([
                fn ($a, $b) => ($b['stats'][$goalKey] ?? 0) <=> ($a['stats'][$goalKey] ?? 0),
                fn ($a, $b) => strcmp($a['full_name'], $b['full_name']),
            ])
            ->values();

        // Typed order, the way a bench has no natural one — the same reason
        // team_officials carries sort_order and players do not.
        $officials = $match->officialStats
            ->where('team_id', $team->id)
            ->filter(fn ($s) => $s->official !== null && $s->value > 0)
            ->groupBy('team_official_id')
            ->map(fn ($rows) => [
                'id' => $rows->first()->official->id,
                'full_name' => $rows->first()->official->full_name,
                // The role key; the label is the sport's and is resolved on the
                // client through the catalogue, as every other surface does.
                'role' => $rows->first()->official->role,
                'stats' => $rows->mapWithKeys(fn ($s) => [$s->stat_key => $s->value]),
            ])
            ->sortBy(fn ($row) => $row['full_name'])
            ->values();

        return [
            'id' => $team->id,
            'name' => $team->name,
            'players' => $players,
            'officials' => $officials,
        ];
    }

    /**
     * Public player leaderboard for one competition category.
     */
    public function leaderboard(PlayerStatService $stats, string $orgSlug, string $eventSlug, string $categorySlug): JsonResponse
    {
        $category = $this->category($this->resolve($orgSlug, $eventSlug), $categorySlug);

        return ApiResponse::success($stats->leaderboard($category));
    }

    /**
     * What a discount code would do to this registration's price, before paying.
     *
     * Both participant rails in one endpoint, because they differ only in where
     * the catalogue price comes from: a competition category stores
     * `registration_fee`, a race category's price is whichever sale window the
     * server's clock is in. The gate itself is EventDiscountCodeService::resolve()
     * — the very call register() makes — so a code can never be accepted here
     * and refused at the till. Same reasoning as upgradeOptions().
     *
     * Behind `auth:api` like both register routes: the once-per-user rule is
     * keyed to the account, so there is nothing to preview without one.
     */
    public function discountPreview(Request $request, string $orgSlug, string $eventSlug): JsonResponse
    {
        $event = $this->resolve($orgSlug, $eventSlug);

        $data = $request->validate([
            'discount_code' => ['required', 'string', 'max:40'],
            // Exactly one of the two, and which one says which rail this is.
            'category_id' => ['nullable', 'uuid', 'required_without:race_category_id'],
            'race_category_id' => ['nullable', 'uuid', 'required_without:category_id'],
        ]);

        $price = isset($data['race_category_id'])
            ? $this->racePrice($event, $data['race_category_id'])
            : $this->registrationFee($event, $data['category_id']);

        if ($price === null) {
            return ApiResponse::error(
                'Kategori tidak ditemukan.',
                ['discount_code' => ['Pilih kategori dulu sebelum memakai kode diskon.']],
                422,
            );
        }

        // Throws ValidationException (422, field `discount_code`) for every
        // refusal, which is what the form binds inline.
        $resolved = $this->discounts->resolve(
            $data['discount_code'],
            $event,
            $price,
            auth('api')->id(),
        );

        return ApiResponse::success([
            'code' => $resolved['code']->code,
            'description' => $resolved['code']->description,
            'discount_type' => $resolved['code']->discount_type,
            'discount_value' => (float) $resolved['code']->discount_value,
            'discount_amount' => $resolved['discount'],
            // The catalogue price the discount came off, and the net the client
            // must hand to the channel picker. The client never computes a
            // discount itself: a fee previewed over a price nobody is charged is
            // the `effective_payment_method` bug in another shape.
            'price' => $price,
            'amount' => $resolved['amount'],
        ]);
    }

    /** This competition category's own fee, or null when it is not this event's. */
    protected function registrationFee(Event $event, string $categoryId): ?float
    {
        $category = $event->categories()->find($categoryId);

        return $category ? (float) $category->registration_fee : null;
    }

    /**
     * This race category's price in the window currently open.
     *
     * Through RacePricing, never a stored column: the price is whichever window
     * the server's clock is in, and quote() throws (422) when none is open —
     * which is the right answer here too, since there is nothing to discount.
     */
    protected function racePrice(Event $event, string $categoryId): ?float
    {
        $category = $event->raceCategories()
            ->with(['prices', 'event.racePeriods'])
            ->find($categoryId);

        return $category ? (float) $this->pricing->quote($category)['price'] : null;
    }

    /**
     * Register a team for the event (open to the public; links to the
     * authenticated user as manager when a token is provided).
     */
    public function register(RegisterTeamRequest $request, string $orgSlug, string $eventSlug): JsonResponse
    {
        $event = $this->resolve($orgSlug, $eventSlug);

        // Asked before the schedule: a plan without online registration never
        // opens at all, so "sedang ditutup" would be a misleading answer.
        // 422 rather than 403 for the same reason as the quota check below.
        if (! $this->gate->allows($event, 'online_registration')) {
            return ApiResponse::error(
                'Pendaftaran online tidak tersedia untuk event ini.',
                ['feature' => 'online_registration'],
                422,
            );
        }

        if (! $event->isRegistrationOpen()) {
            return ApiResponse::error('Pendaftaran untuk event ini sedang ditutup.', null, 422);
        }

        $org = $event->organization;
        $data = $request->validated();

        $category = $event->categories()->find($data['category_id']);
        if (! $category) {
            return ApiResponse::error('Kategori tidak ditemukan.', ['category_id' => ['Kategori tidak valid.']], 422);
        }
        $category->setRelation('event', $event);

        // Two caps, both per category: the one the organizer typed, and the one
        // their plan allows.
        $categoryTeams = $category->teams()->whereNotIn('status', ['rejected', 'withdrawn'])->count();
        if ($category->max_teams !== null && $categoryTeams >= $category->max_teams) {
            return ApiResponse::error('Kuota tim untuk kategori ini sudah penuh.', null, 422);
        }

        // Deliberately 422, matching the organizer's own cap three lines above:
        // to a participant the two situations are indistinguishable ("it's
        // full"), and a 403 on a public form reads as "you are not allowed"
        // rather than "there is no room". The `feature` key is carried anyway so
        // both enforcement points stay greppable — this is the one place where
        // isPlanLimitError() would not fire, and that is on purpose.
        if (! $this->gate->withinLimit($event, 'max_teams_per_category', $categoryTeams)) {
            return ApiResponse::error(
                'Kuota peserta untuk kategori ini sudah penuh.',
                ['feature' => 'max_teams_per_category'],
                422,
            );
        }

        // One transaction, so an incomplete roster row leaves nothing behind:
        // the entrant is told what is missing and no half-registered team is
        // sitting in the organizer's list under a name that was rejected.
        $team = DB::transaction(function () use ($event, $category, $data) {
            $team = $event->teams()->create([
                'category_id' => $category->id,
                'name' => $data['name'],
                'logo_url' => $data['logo_url'] ?? null,
                'contact_name' => $data['contact_name'],
                'contact_phone' => $data['contact_phone'],
                'status' => 'pending',
                'registered_at' => Carbon::now(),
                'manager_user_id' => auth('api')->user()?->id,
            ]);
            // startPayment charges this category's fee and reads the rail and the
            // platform fee off the event's plan — attach both so it doesn't re-query.
            $team->setRelation('category', $category);
            $team->setRelation('event', $event);

            // Through the roster service, not straight into the tables: it is
            // what validates a player's position against the sport's master list
            // and a row's answers against this event's registration form, and a
            // public form is exactly where a bad one would arrive.
            $this->roster->applyCustomFields($team, $data['custom_fields'] ?? []);
            $this->roster->syncPlayers($team, $data['players'] ?? []);
            $this->roster->syncOfficials($team, $data['officials'] ?? []);
            $this->roster->syncDocuments($team, $data['documents'] ?? []);

            return $team;
        });

        // Charge the registration fee when the event has one; free events are
        // settled immediately inside startPayment().
        $payment = $this->registration->startPayment(
            $team,
            $data['payment_channel'] ?? null,
            $data['discount_code'] ?? null,
        );

        $this->announce($team, $org);

        $message = $team->fresh()->payment_status === 'paid'
            ? 'Pendaftaran tim berhasil dikirim. Menunggu persetujuan penyelenggara.'
            : 'Pendaftaran dibuat. Selesaikan pembayaran biaya pendaftaran untuk mengirim ke penyelenggara.';

        return ApiResponse::success([
            'team' => new TeamResource($team->fresh()->load(['players.documents', 'officials.documents', 'documents', 'event', 'category'])),
            'snap_token' => $payment['snap_token'],
            'redirect_url' => $payment['redirect_url'],
            'mock' => $payment['mock'],
            'payment_method' => $payment['payment_method'],
            'bank_account' => $payment['bank_account']
                ? new PublicBankAccountResource($payment['bank_account'])
                : null,
        ], $message, 201);
    }

    /**
     * Tell both sides a registration landed: the manager that it arrived, the
     * organizer that someone is waiting on their verdict.
     *
     * A team registered by a guest has no manager account and gets no mail — the
     * teams table holds a phone number, not an email address. Swallows its own
     * errors: the registration is already saved, and a queue hiccup must not turn
     * a successful signup into a 500.
     */
    protected function announce(Team $team, Organization $org): void
    {
        try {
            $team->manager?->notify(new TeamRegistrationSubmitted($team));
            $org->owner?->notify(new NewTeamRegistered($team));
        } catch (Throwable $e) {
            Log::error('Gagal mengirim notifikasi pendaftaran tim', [
                'team_id' => $team->id,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * Resolve a competition category by slug within an event (404 otherwise).
     * The parent event is attached so the category's sport/date accessors don't
     * re-query.
     */
    protected function category(Event $event, string $categorySlug): EventCategory
    {
        $category = $event->categories()->where('slug', $categorySlug)->firstOrFail();
        $category->setRelation('event', $event);

        return $category;
    }
}
