<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Api\Concerns\AppliesMatchClock;
use App\Http\Controllers\Concerns\ResolvesEventScope;
use App\Http\Controllers\Controller;
use App\Http\Resources\MatchResource;
use App\Http\Resources\TeamResource;
use App\Models\Event;
use App\Models\EventCategory;
use App\Models\GameMatch;
use App\Rules\SafeUrl;
use App\Services\Catalog;
use App\Services\DisciplineService;
use App\Services\GroupDrawService;
use App\Services\KnockoutPlanService;
use App\Services\MatchNumberService;
use App\Services\MatchResultService;
use App\Services\MatchStatService;
use App\Services\PlayerStatService;
use App\Services\ScheduleService;
use App\Services\StandingService;
use App\Services\SwissService;
use App\Support\ApiResponse;
use App\Support\BracketSeeding;
use App\Support\HybridConfig;
use App\Support\KnockoutPlan;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * Organizer-facing schedule, results, and standings for an event.
 * Routes live under organizations/{organization}, so every action declares the
 * path params positionally.
 */
class MatchController extends Controller
{
    use AppliesMatchClock, ResolvesEventScope;

    public function __construct(
        protected ScheduleService $schedule,
        protected StandingService $standings,
        protected PlayerStatService $stats,
        protected GroupDrawService $draw,
        protected MatchResultService $results,
        protected KnockoutPlanService $plans,
        protected DisciplineService $discipline,
        protected MatchStatService $statSheet,
        protected SwissService $swiss,
        protected MatchNumberService $numbers,
    ) {}

    /**
     * (Re)generate the round-robin schedule for the category's approved teams.
     */
    public function generate(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);
        // A format is a preset; the engine is what actually schedules.
        $engine = $categoryModel->engine();
        // First-round slots the organizer timed themselves; applySchedule() below
        // leaves those alone. Empty for every path but manual seeding.
        $lockedOrders = [];

        $options = $request->validate([
            'start_date' => ['nullable', 'date'],
            'daily_start' => ['nullable', 'date_format:H:i'],
            'daily_end' => ['nullable', 'date_format:H:i'],
            'match_minutes' => ['nullable', 'integer', 'min:10', 'max:600'],
            'break_minutes' => ['nullable', 'integer', 'min:0', 'max:240'],
            'venues' => ['nullable', 'integer', 'min:1', 'max:20'],
            'max_per_day' => ['nullable', 'integer', 'min:1', 'max:200'],
            'spread' => ['nullable', 'boolean'],
        ]);

        if (! empty($options['daily_start']) && ! empty($options['daily_end'])
            && $options['daily_end'] <= $options['daily_start']) {
            return ApiResponse::error('Jam selesai harus setelah jam mulai.', [
                'daily_end' => ['Jam selesai harus setelah jam mulai.'],
            ], 422);
        }

        if ($engine === 'hybrid') {
            // Nobody drawn yet → draw first, so "Generate" alone is enough to get going.
            if (! $categoryModel->teams()->where('status', 'approved')->whereNotNull('group_name')->exists()) {
                $this->draw->draw($categoryModel, HybridConfig::fromCategory($categoryModel)->drawMethod);
            }

            $count = $this->schedule->generateGroupStage($categoryModel);
        } elseif ($engine === 'league') {
            $count = $this->schedule->generateRoundRobin($categoryModel);
        } elseif ($engine === 'knockout_single') {
            $approved = $categoryModel->teams()->where('status', 'approved')->pluck('id');
            // How many opening ties the organizer is being offered: the draw is
            // padded to a power of two, so a field of 36 seeds 32 of them.
            $half = BracketSeeding::firstRoundSlotCount($approved->count());

            $seeding = $request->validate(BracketSeeding::validationRules($half, $approved));

            if ($error = $this->seedingError($seeding, $half, $approved)) {
                return $error;
            }

            $pairs = BracketSeeding::normalize($seeding, $half);
            // The form only asks for the ties that are played; whoever is left
            // over takes a bye, and this is what seats them.
            if ($pairs !== null) {
                $pairs = BracketSeeding::fill($pairs, $approved);
            }
            $lockedOrders = BracketSeeding::lockedOrders($pairs);

            $count = $this->schedule->generateKnockout($categoryModel, $pairs);
        } elseif ($engine === 'knockout_double') {
            $count = $this->schedule->generateDoubleElim($categoryModel);
            if ($count === -1) {
                return ApiResponse::error('Double elimination butuh jumlah tim kelipatan dua (4, 8, 16, …).', ['feature' => 'schedule_format'], 422);
            }
        } elseif ($engine === 'swiss') {
            // Swiss is built a round at a time, so "Buat Jadwal" means round 1
            // and nothing else. Every other engine wipes and rebuilds here; this
            // one refuses once anything has been played, because the rounds
            // behind it are what the pairing of the next one was derived from.
            //
            // Keyed on *scores*, not status: a bye row is stored finished and
            // confirmed, so a status check would let one bye lock the category
            // out of its own first round forever.
            $withResults = $categoryModel->matches()
                ->where('stage', 'swiss')
                ->where(fn ($q) => $q->whereNotNull('home_score')->orWhereNotNull('away_score')->orWhereNotNull('sets'))
                ->count();

            if ($withResults > 0) {
                return ApiResponse::error(
                    'Sudah ada hasil pertandingan Swiss — hapus ronde terakhir satu per satu, jangan buat ulang seluruh jadwal.',
                    ['feature' => 'swiss_regenerate'],
                    422,
                );
            }

            $categoryModel->matches()->where('stage', 'swiss')->delete();

            $result = $this->schedule->generateSwissRound($categoryModel, 1, $this->swiss->pairingOrder($categoryModel));
            $count = $result['created'];
            $swissRound = 1;
        } else {
            return ApiResponse::error('Pembuatan jadwal otomatis mendukung format Liga dan Knockout.', ['feature' => 'schedule_format'], 422);
        }

        if ($count === 0) {
            return ApiResponse::error('Butuh minimal 2 tim yang disetujui untuk membuat jadwal.', null, 422);
        }

        // Named courts (when the event defines any) label the lanes; otherwise
        // the allocator falls back to the `venues` count and "Lapangan N".
        $options['courts'] = $categoryModel->event?->courts ?? [];

        // Assign concrete date/time (and venue lane) to each fixture.
        $this->schedule->applySchedule(
            $categoryModel,
            $options,
            $engine === 'swiss' ? 'swiss' : null,
            $lockedOrders,
            $swissRound ?? null,
        );

        return ApiResponse::success(
            MatchResource::collection($this->orderedMatches($categoryModel)),
            "Jadwal dibuat: {$count} pertandingan",
            201,
        );
    }

    /**
     * Readiness of a Swiss category: how many rounds are planned, how many exist,
     * and whether another one can be added.
     *
     * Read by the schedule page to label the progress line and to decide whether
     * the "Tambah Ronde" button is live — the same payload the POST below gates
     * on, so the button and the endpoint cannot disagree about what is pending.
     */
    public function swissState(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        if ($categoryModel->engine() !== 'swiss') {
            return ApiResponse::error('Ronde Swiss hanya untuk format Swiss System.', null, 422);
        }

        return ApiResponse::success($this->swiss->state($categoryModel));
    }

    /**
     * Add the next Swiss round, paired from the standings as they stand now.
     *
     * Deliberately not idempotent-by-accident: `round` is optional, but when it
     * is sent it has to be the round this category is actually owed. A
     * double-clicked button would otherwise generate two rounds off one table,
     * the second of them paired from results that have not been played.
     */
    public function generateSwissRound(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        if ($categoryModel->engine() !== 'swiss') {
            return ApiResponse::error('Ronde Swiss hanya untuk format Swiss System.', null, 422);
        }

        $options = $request->validate([
            'start_date' => ['nullable', 'date'],
            'daily_start' => ['nullable', 'date_format:H:i'],
            'daily_end' => ['nullable', 'date_format:H:i'],
            'match_minutes' => ['nullable', 'integer', 'min:10', 'max:600'],
            'break_minutes' => ['nullable', 'integer', 'min:0', 'max:240'],
            'venues' => ['nullable', 'integer', 'min:1', 'max:20'],
            'max_per_day' => ['nullable', 'integer', 'min:1', 'max:200'],
            'round' => ['nullable', 'integer', 'min:1', 'max:64'],
        ]);

        if (! empty($options['daily_start']) && ! empty($options['daily_end'])
            && $options['daily_end'] <= $options['daily_start']) {
            return ApiResponse::error('Jam selesai harus setelah jam mulai.', [
                'daily_end' => ['Jam selesai harus setelah jam mulai.'],
            ], 422);
        }

        $state = $this->swiss->state($categoryModel);
        $next = $state['next_round'];

        if (isset($options['round']) && (int) $options['round'] !== $next) {
            return ApiResponse::error(
                "Ronde berikutnya adalah ronde {$next}.",
                ['feature' => 'swiss_round_mismatch'],
                422,
            );
        }

        if (! $state['can_add_round']) {
            $blocker = $this->swiss->blocker($categoryModel);

            return ApiResponse::error($blocker['message'], $blocker['errors'], 422);
        }

        $result = $this->schedule->generateSwissRound(
            $categoryModel,
            $next,
            $this->swiss->pairingOrder($categoryModel),
        );

        if ($result['created'] === 0) {
            return ApiResponse::error('Butuh minimal 2 tim yang disetujui untuk membuat jadwal.', null, 422);
        }

        unset($options['round']);
        $options['courts'] = $categoryModel->event?->courts ?? [];

        $this->schedule->applySchedule($categoryModel, $options, 'swiss', [], $next);

        // The bye and the repeats are said out loud rather than left to be found
        // in the fixture list: both are decisions the organizer may want to
        // overrule, and neither is visible from a count of matches.
        $message = "Ronde {$next} dibuat: {$result['created']} pertandingan";

        if ($result['bye'] !== null) {
            $byeName = $categoryModel->teams()->whereKey($result['bye'])->value('name');
            $message .= " (bye: {$byeName})";
        }

        if ($result['rematches'] > 0) {
            $message .= " — {$result['rematches']} pasangan terpaksa diulang karena lawan baru sudah habis";
        }

        return ApiResponse::success(
            MatchResource::collection($this->orderedMatches($categoryModel)),
            $message,
            201,
        );
    }

    /**
     * Drop the last Swiss round.
     *
     * The last one only: an earlier round is what the rounds after it were
     * paired from, so removing it would leave fixtures whose reason for existing
     * is gone. The round number is derived here rather than taken from the
     * request for the same reason.
     *
     * Its bye row goes with it — that row is worth a win and three points, and
     * leaving it behind would keep an entrant paid for a round that no longer
     * exists.
     */
    public function destroySwissRound(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        if ($categoryModel->engine() !== 'swiss') {
            return ApiResponse::error('Ronde Swiss hanya untuk format Swiss System.', null, 422);
        }

        $last = (int) $categoryModel->matches()->where('stage', 'swiss')->max('round');

        if ($last === 0) {
            return ApiResponse::error('Belum ada ronde Swiss untuk dihapus.', null, 422);
        }

        // Scores again, not status: the bye row in this very round is finished
        // and confirmed, and it must not be what blocks its own round's removal.
        $withResults = $categoryModel->matches()
            ->where('stage', 'swiss')
            ->where('round', $last)
            ->where(fn ($q) => $q->whereNotNull('home_score')->orWhereNotNull('away_score')->orWhereNotNull('sets'))
            ->count();

        if ($withResults > 0) {
            return ApiResponse::error(
                "Ronde {$last} sudah punya hasil — hapus dulu skornya kalau ronde ini memang salah.",
                ['feature' => 'swiss_round_has_results'],
                422,
            );
        }

        $deleted = $categoryModel->matches()->where('stage', 'swiss')->where('round', $last)->delete();

        return ApiResponse::success(
            MatchResource::collection($this->orderedMatches($categoryModel)),
            "Ronde {$last} dihapus: {$deleted} pertandingan",
        );
    }

    /**
     * Draw the approved teams of a hybrid category into groups (random, seeding
     * pots, or the organizer's own assignment).
     */
    public function drawGroups(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        if ($categoryModel->engine() !== 'hybrid') {
            return ApiResponse::error('Undian grup hanya untuk format Grup + Knockout.', null, 422);
        }

        $validated = $request->validate([
            'method' => ['required', Rule::in(Catalog::keys('draw_method'))],
            'assignments' => ['nullable', 'array'],       // team_id => group name
            'assignments.*' => ['string', 'max:10'],
            'pots' => ['nullable', 'array'],              // team_id => pot number
            'pots.*' => ['integer', 'min:1', 'max:16'],
        ]);

        $teams = $this->draw->draw(
            $categoryModel,
            $validated['method'],
            $validated['assignments'] ?? [],
            $validated['pots'] ?? [],
        );

        if ($teams->isEmpty()) {
            return ApiResponse::error('Belum ada tim yang disetujui untuk diundi.', null, 422);
        }

        return ApiResponse::success(TeamResource::collection($teams), 'Undian grup selesai');
    }

    /**
     * The knockout bracket as *planned*: which slot meets which ("Juara Grup A"
     * v "Runner-up Grup D"), with whoever currently holds each slot. Available
     * from the moment the groups are drawn, long before they finish.
     *
     * Comes from the organizer's own draw when they saved one, and from
     * automatic seeding otherwise — `source` says which.
     */
    public function knockoutPlan(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        if ($categoryModel->engine() !== 'hybrid') {
            return ApiResponse::error('Rencana bracket hanya untuk format Grup + Knockout.', null, 422);
        }

        return ApiResponse::success($this->plans->build($categoryModel));
    }

    /**
     * Save the organizer's own first-round draw, in *slots* rather than teams:
     * "Juara Grup A" v "Runner-up Grup B", decided while the groups are still
     * being played. The slots fill themselves in as the tables move, and the
     * bracket is generated from the plan when the organizer activates it.
     *
     * The draw never leaves the dashboard — there is no public counterpart to
     * this route, and adding one would publish pairings the organizer is still
     * free to change.
     */
    public function saveKnockoutPlan(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        if ($categoryModel->engine() !== 'hybrid') {
            return ApiResponse::error('Rencana bracket hanya untuk format Grup + Knockout.', null, 422);
        }

        $half = intdiv(HybridConfig::fromCategory($categoryModel)->bracketSize(), 2);
        $slots = $this->standings->qualifierSlots($categoryModel);

        $validated = $request->validate(KnockoutPlan::validationRules($half, array_column($slots, 'key')));

        if ($error = $this->planError($validated['ties'] ?? [], $slots)) {
            return $error;
        }

        $categoryModel->update(['knockout_plan' => KnockoutPlan::normalize($validated, $half)]);

        return ApiResponse::success($this->plans->build($categoryModel), 'Rencana bracket disimpan');
    }

    /**
     * Drop the saved draw, back to automatic seeding from the standings. Any
     * bracket already generated is left alone — this is the plan, not the
     * fixtures.
     */
    public function destroyKnockoutPlan(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        if ($categoryModel->engine() !== 'hybrid') {
            return ApiResponse::error('Rencana bracket hanya untuk format Grup + Knockout.', null, 422);
        }

        $categoryModel->update(['knockout_plan' => null]);

        return ApiResponse::success(
            $this->plans->build($categoryModel),
            'Rencana bracket dikembalikan ke seeding otomatis',
        );
    }

    /**
     * Overwrite the saved draw with a fresh random one: the qualifier slots
     * paired at random, but still keeping two slots of the same group apart in
     * the first round. Stored as the plan (source "manual"), so a later generate
     * reads it back verbatim — the same as if the organizer had drawn it.
     *
     * No confirmation and no undo on purpose: the bracket does not exist yet, so
     * nothing played is at stake, and the button is meant to be clicked again
     * and again until a draw looks right.
     */
    public function shuffleKnockoutPlan(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        if ($categoryModel->engine() !== 'hybrid') {
            return ApiResponse::error('Rencana bracket hanya untuk format Grup + Knockout.', null, 422);
        }

        $size = HybridConfig::fromCategory($categoryModel)->bracketSize();
        $slots = $this->standings->qualifierSlots($categoryModel);

        // No slots means the groups have not been drawn — there is nothing to
        // pair yet, exactly what the plan view says before a draw exists.
        if ($slots === []) {
            return ApiResponse::error('Undi tim ke grup dulu sebelum bisa mengacak bracket.', null, 422);
        }

        $group = array_column($slots, 'group', 'key');
        $pairs = $this->schedule->shuffledFirstRoundPairs(
            $size,
            array_column($slots, 'key'),
            fn (?string $key) => $key === null ? null : ($group[$key] ?? null),
        );

        $ties = [];
        foreach ($pairs as $order => [$home, $away]) {
            $ties[] = ['order' => $order, 'home' => $home, 'away' => $away];
        }

        $categoryModel->update([
            'knockout_plan' => KnockoutPlan::normalize(['ties' => $ties], intdiv($size, 2)),
        ]);

        return ApiResponse::success($this->plans->build($categoryModel), 'Rencana bracket diacak ulang');
    }

    /**
     * The checks on a knockout-plan payload that validation rules can't state —
     * the slot-level twin of {@see seedingError()}.
     *
     * @param  array<int, array<string, mixed>>  $ties  the validated ties
     * @param  array<int, array<string, mixed>>  $slots  qualifier slots that must all be placed
     */
    protected function planError(array $ties, array $slots): ?JsonResponse
    {
        $orders = array_column($ties, 'order');
        if (count($orders) !== count(array_unique($orders))) {
            return ApiResponse::error('Setiap slot bracket hanya boleh diisi sekali.', [
                'ties' => ['Ada slot yang dikirim lebih dari sekali.'],
            ], 422);
        }

        if (KnockoutPlan::duplicateSlot($ties) !== null) {
            return ApiResponse::error('Satu slot kualifikasi tidak boleh dipasang di dua pertandingan.', [
                'ties' => ['Ada slot yang dipilih lebih dari sekali.'],
            ], 422);
        }

        // Leaving one side of a tie empty is a bye and deliberate; leaving a
        // qualifier slot out of the draw is not — whoever wins that place would
        // qualify and then have nowhere to play.
        if ($unplaced = KnockoutPlan::unplacedSlots($ties, array_column($slots, 'key'))) {
            $labels = array_column($slots, 'label', 'key');

            return ApiResponse::error(
                'Semua slot kualifikasi harus ditempatkan. Belum ditempatkan: '
                    .implode(', ', array_map(fn (string $key) => $labels[$key] ?? $key, $unplaced)).'.',
                ['ties' => ['Ada '.count($unplaced).' slot yang belum ditempatkan.']],
                422,
            );
        }

        return null;
    }

    /**
     * Build the knockout bracket of a hybrid event from the teams that came
     * through the groups. Group fixtures and results are left untouched.
     */
    public function generateKnockout(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        if ($categoryModel->engine() !== 'hybrid') {
            return ApiResponse::error('Bracket knockout otomatis hanya untuk format Grup + Knockout.', null, 422);
        }

        $config = HybridConfig::fromCategory($categoryModel);

        // A group stage with no fixtures at all has nothing pending, which the
        // check below would read as "already played". Seeds would then come
        // straight from the alphabetical order the zeroed table falls back to.
        if ($categoryModel->matches()->where('stage', 'group')->count() === 0) {
            return ApiResponse::error(
                'Fase grup belum punya jadwal — buat jadwal grup dulu sebelum membuat bracket.',
                ['feature' => 'group_stage_incomplete'],
                422,
            );
        }

        $pending = $categoryModel->matches()
            ->where('stage', 'group')
            ->where(fn ($q) => $q->where('status', '!=', 'finished')->orWhereNull('confirmed_at'))
            ->count();

        if ($pending > 0) {
            return ApiResponse::error(
                "Masih ada {$pending} pertandingan grup yang belum selesai/dikonfirmasi.",
                ['feature' => 'group_stage_incomplete'],
                422,
            );
        }

        $qualifiers = $this->standings->qualifiers($categoryModel);

        if (count($qualifiers) > $config->bracketSize()) {
            return ApiResponse::error(
                'Babak awal knockout terlalu kecil untuk '.count($qualifiers).' tim yang lolos.',
                ['feature' => 'knockout_start'],
                422,
            );
        }

        // The pool is the qualifiers, not every approved team: this endpoint
        // builds the bracket out of who came through the groups, and its own
        // guards above already refuse to run until every group game is final.
        // Getting a non-qualifier into the bracket is a results problem, and
        // its fix is the slot editor, not seeding.
        $half = intdiv($config->bracketSize(), 2);
        $seeding = $request->validate(BracketSeeding::validationRules($half, $qualifiers));

        if ($error = $this->seedingError($seeding, $half, $qualifiers)) {
            return $error;
        }

        $pairs = BracketSeeding::normalize($seeding, $half);
        if ($pairs !== null) {
            $pairs = BracketSeeding::fill($pairs, $qualifiers);
        }
        $fromPlan = false;

        // No teams named in the request → follow the draw the organizer saved
        // ahead of the group stage, if there is one. Naming teams outright still
        // wins: that is the escape hatch for changing your mind once the results
        // are in, and it is the more specific instruction of the two.
        if ($pairs === null && ($planned = $this->plans->pairsFor($categoryModel)) !== null) {
            if ($error = $this->planBlockedError($categoryModel)) {
                return $error;
            }

            $pairs = $planned;
            $fromPlan = true;
        }

        if ($this->schedule->generateHybridKnockout($categoryModel, $qualifiers, $pairs) === 0) {
            return ApiResponse::error('Butuh minimal 2 tim lolos untuk membuat bracket.', null, 422);
        }

        $this->schedule->applySchedule($categoryModel, [], 'knockout', BracketSeeding::lockedOrders($pairs));

        return ApiResponse::success(
            MatchResource::collection($this->orderedMatches($categoryModel)),
            'Bracket knockout dibuat: '.count($qualifiers).' tim lolos'
                .match (true) {
                    $fromPlan => ' (mengikuti rencana bracket)',
                    $pairs !== null => ' (seeding manual)',
                    default => '',
                },
            201,
        );
    }

    /**
     * Refuse to activate a saved draw that no longer covers the bracket.
     *
     * The plan outlives the config it was drawn against: lowering
     * `top_per_group` deletes slots it names, raising it invents slots it never
     * placed. Activating anyway would build a bracket quietly missing whoever
     * won those places — the same failure {@see seedingError()} refuses for
     * unplaced teams, one level up.
     */
    protected function planBlockedError(EventCategory $category): ?JsonResponse
    {
        $blockers = $this->plans->blockers($category);

        if ($blockers === []) {
            return null;
        }

        $reasons = [];
        if ($blockers['stale']) {
            $reasons[] = 'ada pasangan yang menunjuk slot yang sudah tidak ada';
        }
        if ($blockers['unplaced'] !== []) {
            $reasons[] = 'slot belum ditempatkan: '.implode(', ', $blockers['unplaced']);
        }

        return ApiResponse::error(
            'Rencana bracket tidak lagi cocok dengan aturan kualifikasi — '.implode('; ', $reasons).'. Susun ulang rencananya dulu.',
            ['feature' => 'knockout_plan_incomplete'],
            422,
        );
    }

    /**
     * Drop the knockout bracket of a hybrid category, back to the planned one.
     * Group fixtures and their results are left untouched — this is the undo for
     * a bracket that was generated too early, not a schedule reset.
     */
    public function destroyKnockout(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        if ($categoryModel->engine() !== 'hybrid') {
            return ApiResponse::error('Hapus bracket hanya untuk format Grup + Knockout.', null, 422);
        }

        $deleted = $categoryModel->matches()->where('stage', 'knockout')->delete();

        if ($deleted === 0) {
            return ApiResponse::error('Belum ada bracket knockout untuk dihapus.', null, 422);
        }

        return ApiResponse::success(
            MatchResource::collection($this->orderedMatches($categoryModel)),
            "Bracket knockout dihapus: {$deleted} pertandingan",
        );
    }

    /**
     * Redraw the first round of a knockout bracket.
     *
     * `generateKnockout()` deals the field out in name order, so a bracket that
     * has never been re-seeded is an alphabetical list, not a draw. This is the
     * draw — and it moves teams between the fixtures that already exist rather
     * than rebuilding them, so the kickoff times and courts the organizer
     * assigned are still there afterwards.
     *
     * Single elimination only. A hybrid bracket is seeded from the group tables
     * (or the organizer's own plan), and shuffling it would throw away the very
     * thing those seeds mean.
     */
    public function shuffleBracket(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        if ($categoryModel->engine() !== 'knockout_single') {
            return ApiResponse::error(
                'Undi ulang hanya untuk format Knockout. Bracket Grup + Knockout mengikuti unggulan klasemen.',
                ['feature' => 'bracket_shuffle'],
                422,
            );
        }

        // Keyed on the scoreline rather than the status, the same way
        // updateTeams() is: a bye is written finished and confirmed with no
        // scores, and a bye that fell to the wrong team is one of the things a
        // redraw is for. A tie that has actually been played is not.
        $played = $categoryModel->matches()
            ->whereNull('stage')
            ->where(fn ($q) => $q->whereNotNull('home_score')
                ->orWhereNotNull('away_score')
                ->orWhereNotNull('sets'))
            ->count();

        if ($played > 0) {
            return ApiResponse::error(
                "Sudah ada {$played} pertandingan yang berisi hasil — undi ulang hanya bisa sebelum bracket dimainkan.",
                ['feature' => 'bracket_shuffle'],
                422,
            );
        }

        if ($this->schedule->reshuffleFirstRound($categoryModel) === 0) {
            return ApiResponse::error('Butuh minimal 2 tim di bracket untuk diundi ulang.', null, 422);
        }

        return ApiResponse::success(
            MatchResource::collection($this->orderedMatches($categoryModel)),
            'Bracket diundi ulang — jadwal & lapangan tiap laga tidak berubah',
        );
    }

    /**
     * List all matches for a category (organizer view).
     */
    public function index(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        return ApiResponse::success(MatchResource::collection($this->orderedMatches($categoryModel)));
    }

    /**
     * Add a single fixture by hand, for organizers who already have their own
     * schedule instead of auto-generating one.
     *
     * Without `group_name` it is a generic fixture (stage null): for a league it
     * flows into the standings once its result is confirmed, and it never drives
     * a knockout bracket. Naming a group instead files it under the group stage,
     * where it counts toward that group's table — which is why both teams have
     * to already belong to that group. In a hybrid category the name is not
     * asked for at all: two teams from the same group can only be playing a
     * group fixture, so it is derived — see sharedGroup().
     *
     * `stage: playoff` is the third shape: a decider, played to separate two
     * teams nothing in the table could. It is the one fixture here that adds
     * *nothing* to the standings — see StandingService::deciders() — so the only
     * thing its result may move is the order of those two rows.
     */
    public function storeManual(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        // Only approved teams of this category may be paired.
        $approved = $categoryModel->teams()->where('status', 'approved')->pluck('id');

        if ($approved->count() < 2) {
            return ApiResponse::error('Butuh minimal 2 tim yang disetujui untuk menambah pertandingan.', null, 422);
        }

        $groups = $categoryModel->engine() === 'hybrid'
            ? HybridConfig::fromCategory($categoryModel)->groupNames()
            : [];

        $data = $request->validate([
            'home_team_id' => ['required', 'uuid', Rule::in($approved)],
            'away_team_id' => ['required', 'uuid', 'different:home_team_id', Rule::in($approved)],
            // Naming a group promotes the fixture into the group stage, where it
            // counts toward that group's table. Only hybrid has groups at all.
            'group_name' => ['nullable', 'string', Rule::in($groups)],
            // The only stage that may be asked for by hand. `group` is implied
            // by naming a group, and `knockout` is the bracket's to write.
            'stage' => ['nullable', Rule::in(['playoff'])],
            'scheduled_at' => ['nullable', 'date'],
            'venue' => ['nullable', 'string', 'max:255'],
        ]);

        $group = $data['group_name'] ?? null;
        $decider = ($data['stage'] ?? null) === 'playoff';

        if ($decider && in_array($categoryModel->engine(), ['knockout_single', 'knockout_double'], true)) {
            // Nothing to break a tie in: a bracket has no table, and the winner
            // of this fixture would be propagated into a slot it never earned.
            return ApiResponse::error(
                'Format knockout tidak punya klasemen yang perlu dipisahkan.',
                ['stage' => ['Laga penentuan hanya untuk format liga atau grup.']],
                422,
            );
        }

        if ($decider && $groups !== [] && $group === null) {
            // Hybrid ranks inside a group, so a decider that names none would be
            // settling a tie in no table at all.
            return ApiResponse::error(
                'Pilih grup mana yang tie-nya dipisahkan laga ini.',
                ['group_name' => ['Grup wajib diisi untuk laga penentuan.']],
                422,
            );
        }

        if (! $decider && $group === null && $groups !== []) {
            // Two teams of the same group can only be meeting in the group
            // stage, so the fixture is filed there whether or not the client
            // said so. Not a convenience: countingMatches() already counts a
            // stage-null fixture toward that group's table, so leaving the
            // stamp off produces a row that claims to be outside the group
            // while moving its table — and the bracket gate, whose filter is
            // narrower (`stage = 'group'`), never sees it. That is how a
            // finished group stage came to read as "no group schedule".
            $group = $this->sharedGroup($categoryModel, $data['home_team_id'], $data['away_team_id']);
        }

        if ($group !== null) {
            // A group fixture between teams of different groups would put a
            // result into a table neither of them plays in. The draw decides
            // who is in which group; this only records a match inside one.
            $outsiders = $categoryModel->teams()
                ->whereIn('id', [$data['home_team_id'], $data['away_team_id']])
                ->where(fn ($q) => $q->whereNull('group_name')->orWhere('group_name', '!=', $group))
                ->pluck('name');

            if ($outsiders->isNotEmpty()) {
                return ApiResponse::error(
                    "Tim ini bukan peserta Grup {$group}: ".$outsiders->join(', ').'. Ubah lewat Undian Grup dulu.',
                    ['group_name' => ['Kedua tim harus berada di grup yang sama.']],
                    422,
                );
            }
        }

        // A grouped fixture joins the last matchday rather than starting a new
        // one; adding three would otherwise sprout three headings. Round is
        // presentation only — standings never read it. Deciders are their own
        // section in the list, so they all sit on round 1.
        $round = $group === null || $decider
            ? 1
            : (int) ($categoryModel->matches()->where('stage', 'group')->max('round') ?: 1);

        $siblings = $categoryModel->matches();

        if ($decider) {
            $siblings->where('stage', 'playoff');
        } elseif ($group === null) {
            $siblings->whereNull('stage');
        } else {
            $siblings->where('stage', 'group')->where('round', $round);
        }

        $match = GameMatch::create([
            'event_id' => $categoryModel->event_id,
            'category_id' => $categoryModel->id,
            // A decider keeps its group name for display, but the stage is what
            // keeps it out of that group's table.
            'stage' => $decider ? 'playoff' : ($group === null ? null : 'group'),
            'group_name' => $group,
            'round' => $round,
            'leg' => 1,
            // Keep manual fixtures in insertion order within their bucket.
            'order' => (int) $siblings->max('order') + 1,
            'home_team_id' => $data['home_team_id'],
            'away_team_id' => $data['away_team_id'],
            'scheduled_at' => $data['scheduled_at'] ?? null,
            'venue' => $data['venue'] ?? null,
            'status' => 'scheduled',
        ]);

        return ApiResponse::success(
            new MatchResource($match->loadFixtureRelations()),
            $decider ? 'Laga penentuan ditambahkan' : 'Pertandingan ditambahkan',
            201,
        );
    }

    /**
     * The group both teams play in, or null when they do not share one.
     *
     * Null is the honest answer for a fixture across two groups: it belongs to
     * neither table, so it stays stage-null and out of the bracket gate's count.
     * A team not drawn into a group yet answers null as well — and *both* teams
     * are read rather than the distinct values, because one grouped team beside
     * an undrawn one shares nothing. Returning that one group would hand the
     * caller a name its own cross-group guard then rejects with a 422, breaking
     * a fixture that used to save fine.
     */
    private function sharedGroup(EventCategory $category, string $home, string $away): ?string
    {
        $groups = $category->teams()
            ->whereIn('id', [$home, $away])
            ->pluck('group_name', 'id');

        $mine = $groups[$home] ?? null;

        return $mine !== null && $mine === ($groups[$away] ?? null) ? (string) $mine : null;
    }

    /**
     * Current league standings for a category.
     */
    public function standings(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        return ApiResponse::success($this->standings->compute($categoryModel));
    }

    /**
     * Sport-aware player leaderboard for a category.
     */
    public function leaderboard(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        return ApiResponse::success($this->stats->leaderboard($categoryModel));
    }

    /**
     * Card tallies and who they keep off the pitch, for a whole category.
     *
     * One endpoint rather than a field on MatchResource: the answer is an
     * aggregation across every fixture of the category, so a per-match resource
     * could only produce it by loading the category once per row — including on
     * the public match list, which reads the same tally through
     * PublicEventController::discipline().
     */
    public function discipline(Request $request, string $organization, string $event, string $category): JsonResponse
    {
        $categoryModel = $this->category($request, $event, $category);

        return ApiResponse::success($this->discipline->forCategory($categoryModel));
    }

    /**
     * Rosters of both teams, the stat columns for the sport, and the current
     * per-player tally — everything the match stat editor needs.
     */
    public function matchStats(Request $request, string $organization, string $match): JsonResponse
    {
        return ApiResponse::success($this->statSheet->snapshot($this->match($request, $match)));
    }

    /**
     * Replace the player stats for a match.
     *
     * The body of this used to live here; it moved to MatchStatService when a
     * second door started writing the same rows (the match staff's officiating
     * surface). What is left is the tenant lookup — the one thing that is this
     * controller's and cannot be the service's.
     */
    public function saveMatchStats(Request $request, string $organization, string $match): JsonResponse
    {
        $matchModel = $this->match($request, $match);

        $validated = $request->validate($this->statSheet->rules($matchModel));

        // `?? null` and not `?? []`: an absent key means "say nothing about the
        // bench", which leaves its cards alone, while an empty array clears
        // them. See MatchStatService::replace().
        if ($error = $this->statSheet->replace($matchModel, $validated['stats'], $validated['official_stats'] ?? null)) {
            return ApiResponse::error($error, ['assists' => [$error]], 422);
        }

        return ApiResponse::success(null, 'Statistik pemain disimpan');
    }

    /**
     * Record a match result (scores + status).
     */
    public function updateResult(Request $request, string $organization, string $match): JsonResponse
    {
        $matchModel = $this->match($request, $match);

        // Validation, the rubber refusal and the shootout rules all moved into
        // MatchResultService when the match staff got a door of their own; what
        // is left here is the one question this controller answers differently,
        // right below.
        $payload = $this->results->payloadFrom($request, $matchModel);
        $finished = $payload['status'] === 'finished';

        // Whoever runs the organization signs off by the act of saving; an
        // operator only records, and their result waits for someone who does.
        // That is the whole point of the two-step — it costs a click exactly
        // when there really are two people.
        // An event operator never reaches this true — `org()` is null for one
        // (see EventOrOperatorScope), so they record exactly like a gate
        // `operator` org member does: the result waits for an org admin.
        $signsOff = $this->org($request)?->isAdministeredBy($request->user()) ?? false;
        $autoConfirm = $signsOff
            && $payload['status'] === 'finished'
            && $payload['home_score'] !== null
            && $payload['away_score'] !== null;

        $this->results->apply($matchModel, $payload, $autoConfirm);

        return ApiResponse::success(
            new MatchResource($matchModel->fresh()->loadFixtureRelations()),
            $finished
                ? ($autoConfirm ? 'Hasil disimpan & dikonfirmasi' : 'Hasil disimpan — menunggu konfirmasi admin')
                : 'Pertandingan diperbarui',
        );
    }

    /**
     * Set when/where a fixture is played — and what to say about it — without
     * touching its result. Safe to call on finished matches (kickoff time only;
     * scores stay intact).
     *
     * **Satu-satunya pintu tulis `notes` dan `stream_url`.** `MatchResultService::payloadFrom()`
     * sengaja tidak memvalidasinya: ia menulis payload-nya apa adanya, jadi
     * catatan yang tidak ada di sana tetap utuh saat skor disimpan. Pintu kedua
     * atas satu field akan membawa semantik "absen berarti apa"-nya sendiri —
     * bentuk bug yang sama dengan dua pembaca `stage`.
     *
     * Semantiknya full-replace, dan `?? null` di bawah adalah aturan itu: key
     * yang absen **menghapus** nilainya. Itu yang sudah berlaku untuk `venue`
     * sejak awal, dan `MatchScheduleEditor` — pemanggil tunggalnya — selalu
     * mengirim keempatnya. Guard `array_key_exists` (pola `officials`) justru
     * yang dihindari di sini: dua aturan absen-berarti-apa di satu method akan
     * berselisih.
     *
     * `stream_url` ikut di sini, bukan di pintunya sendiri, karena ia menjawab
     * pertanyaan yang sama dengan tiga field di atasnya — "kapan, di mana, dan
     * apa yang perlu dikatakan tentangnya" — dan organizer yang memindah laga
     * ke lapangan 2 adalah orang yang sama yang menukar tautan siarannya. Satu
     * dirty-check, satu simpan.
     */
    public function updateSchedule(Request $request, string $organization, string $match): JsonResponse
    {
        $matchModel = $this->match($request, $match);

        $data = $request->validate([
            'scheduled_at' => ['nullable', 'date'],
            'venue' => ['nullable', 'string', 'max:255'],
            'notes' => ['nullable', 'string', 'max:500'],
            // `url` rather than a plain string, and the one place it is
            // enforced: this value is rendered as an href on a public page, so
            // "youtube.com/live/x" without a scheme would resolve against our
            // own origin and 404 on a page the visitor was told to watch. The
            // scheme allow-list sits in MatchStreams — `url` alone accepts
            // `javascript:`.
            'stream_url' => ['nullable', 'string', 'url', 'max:2048', new SafeUrl],
        ]);

        $matchModel->update([
            'scheduled_at' => $data['scheduled_at'] ?? null,
            'venue' => $data['venue'] ?? null,
            'notes' => $data['notes'] ?? null,
            'stream_url' => $data['stream_url'] ?? null,
        ]);

        return ApiResponse::success(
            new MatchResource($matchModel->loadFixtureRelations()),
            'Jadwal pertandingan diperbarui',
        );
    }

    /**
     * Replace the teams in a first-round bracket slot, for a seed that came out
     * wrong. Everything the old occupant reached downstream is undone first.
     *
     * Deliberately not part of updateResult(): every guard in there is written
     * assuming the teams are fixed, so a swap posted alongside a scoreline
     * would land in a state none of them anticipate.
     */
    public function updateTeams(Request $request, string $organization, string $match): JsonResponse
    {
        $matchModel = $this->match($request, $match);
        $category = $matchModel->category;
        $engine = $category->engine();

        if ($engine === 'knockout_double') {
            return ApiResponse::error(
                'Bracket double elimination belum bisa diedit manual.',
                ['feature' => 'bracket_edit'],
                422,
            );
        }

        // Hybrid keeps its bracket under stage 'knockout'; single elimination
        // has no stages at all. Anything else is a group or league fixture.
        $isBracket = $engine === 'knockout_single'
            ? $matchModel->stage === null
            : $matchModel->stage === 'knockout';

        if (! $isBracket) {
            return ApiResponse::error(
                'Hanya slot bracket knockout yang bisa diubah timnya.',
                ['feature' => 'bracket_edit'],
                422,
            );
        }

        // A later round is normally out of bounds: whoever sits there won their
        // way in, and typing over them claims a place nobody played for.
        //
        // Unless nobody played for it. A slot fed entirely by byes was filled
        // by generation, not by a result, so there is no outcome to contradict
        // — and in a field like 36-in-64 that is most of round two, which is
        // exactly where an organizer needs to correct a draw. The gate is
        // therefore "was this reached by playing", not "which round is this".
        $byeSides = $this->byeFilledSides($matchModel);

        if ($matchModel->round !== 1 && ! $byeSides['home'] && ! $byeSides['away']) {
            return ApiResponse::error(
                'Tim di babak lanjutan ditentukan oleh hasil babak sebelumnya — ubah pasangan di babak pertama.',
                ['feature' => 'bracket_edit'],
                422,
            );
        }

        // A single-elimination bracket shares (stage null, round 1) with the
        // hand-added friendlies of storeManual(), whose order keeps counting
        // past the bracket. Those are not slots — delete and re-add instead.
        //
        // Round 1 only: the count is the *opening* round's width, so applying
        // it to a later round would refuse every slot past its halfway point —
        // and a friendly is always written on round 1 anyway.
        if ($matchModel->stage === null
            && $matchModel->round === 1
            && $matchModel->order >= $this->bracketSlotCount($matchModel)) {
            return ApiResponse::error(
                'Pertandingan tambahan bukan bagian dari bracket — hapus lalu tambahkan ulang.',
                ['feature' => 'bracket_edit'],
                422,
            );
        }

        // Keyed on the scoreline, not on status: a bye is written finished and
        // confirmed with no scores, and "the bye went to the wrong team" is one
        // of the seeding mistakes this endpoint exists to fix.
        if ($matchModel->home_score !== null || $matchModel->away_score !== null || $matchModel->sets !== null) {
            return ApiResponse::error(
                'Hasil pertandingan ini sudah diisi — hapus hasilnya dulu sebelum mengganti tim.',
                null,
                422,
            );
        }

        $pool = $engine === 'knockout_single'
            ? $category->teams()->where('status', 'approved')->pluck('id')->all()
            : $this->standings->qualifiers($category);

        $data = $request->validate([
            'home_team_id' => ['nullable', 'uuid', Rule::in($pool)],
            'away_team_id' => ['nullable', 'uuid', 'different:home_team_id', Rule::in($pool)],
        ]);

        $home = $data['home_team_id'] ?? null;
        $away = $data['away_team_id'] ?? null;

        // A side fed by a real tie belongs to the bracket, not to this form:
        // it is either holding somebody who won their way in, or waiting for
        // them, and either way whatever is typed here would be overwritten the
        // moment that tie is confirmed. The slot as a whole is still editable
        // — that is the point of going side by side — so the locked half is
        // simply held at what it already has.
        foreach (['home' => &$home, 'away' => &$away] as $side => &$value) {
            if ($byeSides[$side]) {
                continue;
            }

            $current = $matchModel->{$side.'_team_id'};

            if ($value !== $current) {
                return ApiResponse::error(
                    'Sisi ini diisi pemenang babak sebelumnya — ubah pasangan di babak itu.',
                    [$side.'_team_id' => ['Ditentukan oleh hasil babak sebelumnya.']],
                    422,
                );
            }
        }
        unset($value);

        // Both rules below describe round one, where an empty side *means*
        // something: a slot with nobody in it is a tie that will never be
        // played, and a lone team belongs at home because that is the only
        // shape generation reads as a bye.
        //
        // A later round says neither. Its empty sides are slots still waiting
        // on a result — the bracket fills them, so leaving one blank is the
        // normal state, not an unfinished form. Applying the round-one rules
        // there locks the organizer out of the one side they are allowed to
        // edit.
        if ($matchModel->round === 1) {
            if ($home === null && $away === null) {
                return ApiResponse::error('Slot harus punya minimal satu tim.', [
                    'home_team_id' => ['Pilih tim untuk slot ini.'],
                ], 422);
            }

            if ($home === null) {
                return ApiResponse::error('Isi tim di slot pertama; slot kedua yang dikosongkan berarti bye.', [
                    'home_team_id' => ['Pilih tim untuk slot pertama.'],
                ], 422);
            }
        }

        // Picking a team that already has a slot swaps the two, rather than
        // being refused. In a full bracket every eligible team is placed
        // somewhere, so a plain replacement would have nothing to offer — what
        // the organizer actually wants is to move two seeds past each other,
        // and doing it here keeps the results that a regenerate would burn.
        $vacated = $this->displaceOccupants($matchModel, $home, $away);

        if ($vacated instanceof JsonResponse) {
            return $vacated;
        }

        // Clear first, then re-advance: the other way round would empty the very
        // slot a walkover just filled.
        $cleared = $this->schedule->clearDownstream($matchModel);

        foreach ($vacated as $donor) {
            $cleared += $this->schedule->clearDownstream($donor);
        }

        $this->reseat($matchModel, $home, $away);

        foreach ($vacated as $donor) {
            $this->reseat($donor, $donor->home_team_id, $donor->away_team_id);
        }

        return ApiResponse::success(
            new MatchResource($matchModel->fresh()->loadFixtureRelations()),
            $cleared > 0
                ? "Tim diperbarui — {$cleared} pertandingan babak berikutnya direset"
                : 'Tim di slot bracket diperbarui',
        );
    }

    /**
     * Which sides of a later-round slot were filled by a bye rather than won.
     *
     * Generation seats a walkover immediately, which is why a round-two slot
     * can hold teams before a ball is kicked — and those teams are editable,
     * because no result says they belong there. A side fed by a real tie is
     * not: it is either holding somebody who won, or waiting for them, and
     * either way the answer is the bracket's to give.
     *
     * So the unit is the *side*, not the slot. A slot fed by one bye and one
     * real tie is the common shape in a padded draw, and refusing the whole
     * thing would lock the half nobody played for.
     *
     * Reads the feeders rather than the slot: a half-filled slot looks the
     * same whether its empty side is a bye that walked over or a tie nobody
     * has played, and only the feeder tells the two apart.
     *
     * @return array{home: bool, away: bool}
     */
    protected function byeFilledSides(GameMatch $match): array
    {
        if ($match->round <= 1) {
            // Round one has no feeders; its slots are editable outright.
            return ['home' => true, 'away' => true];
        }

        $feeders = $match->category->matches()
            ->where('stage', $match->stage)
            ->where('round', $match->round - 1)
            ->whereIn('order', [2 * $match->order, 2 * $match->order + 1])
            ->get()
            ->keyBy('order');

        $isBye = fn (?GameMatch $f) => $f !== null
            && $f->status === 'finished'
            && $f->home_score === null
            && $f->away_score === null
            && $f->sets === null
            && ($f->home_team_id === null) !== ($f->away_team_id === null);

        // Even-ordered feeders fill the home side, odd ones the away side —
        // the same edges advanceWinner() walks.
        return [
            'home' => $isBye($feeders[2 * $match->order] ?? null),
            'away' => $isBye($feeders[2 * $match->order + 1] ?? null),
        ];
    }

    /**
     * Move a tie to another slot of the same round — who plays whom stays, the
     * branch they sit on changes.
     *
     * The twin of updateTeams(), and deliberately not folded into it: that one
     * answers "who is in this slot", this one "where in the draw does this tie
     * sit". An organizer looking at a chart that pairs the wrong halves wants
     * the second question, and getting there through the first means retyping
     * four teams across two slots and hoping the displacement lands right.
     *
     * The two slots trade contents, which is the only move that keeps the
     * bracket full: every tie already sits somewhere, so a slot cannot be
     * vacated without something taking its place.
     */
    public function moveSlot(Request $request, string $organization, string $match): JsonResponse
    {
        $matchModel = $this->match($request, $match);
        $category = $matchModel->category;

        if ($error = $this->movableSlotError($matchModel, $category)) {
            return $error;
        }

        $data = $request->validate([
            'target_id' => ['required', 'uuid'],
        ]);

        $target = $category->matches()->find($data['target_id']);

        if (! $target || $target->is($matchModel)) {
            return ApiResponse::error('Slot tujuan tidak ditemukan di bracket ini.', [
                'target_id' => ['Pilih slot tujuan yang lain.'],
            ], 422);
        }

        // Same round, because the rounds are not interchangeable: a tie moved
        // up a round would be claiming a place its teams never played for, and
        // one moved down would leave the slot it came from fed by nothing.
        if ($target->round !== $matchModel->round || $target->stage !== $matchModel->stage) {
            return ApiResponse::error('Slot tujuan harus di babak yang sama.', [
                'target_id' => ['Pilih slot di babak yang sama.'],
            ], 422);
        }

        if ($error = $this->movableSlotError($target, $category, 'tujuan')) {
            return $error;
        }

        $cleared = $this->tradeSlots($matchModel, $target);

        return ApiResponse::success(
            MatchResource::collection($this->orderedMatches($category)),
            $cleared > 0
                ? "Slot ditukar — {$cleared} pertandingan babak berikutnya direset"
                : 'Slot bracket ditukar',
        );
    }

    /**
     * Swap which side of a tie is at home.
     *
     * The third question about a slot, after "who is in it" (updateTeams) and
     * "which branch does it sit on" (moveSlot): a pairing that is right in both
     * respects can still name the wrong host, and until now the only way out
     * was to retype both teams — which round one allows and a later round does
     * not.
     *
     * > **Invariant: a later round swaps its FEEDERS, never its own columns.**
     * > Home and away are not stored choices there — they are read off feeder
     * > parity (`order % 2`), and twelve readers spell that rule:
     * > advanceWinner(), clearDownstream(), withdrawLoser(), advanceLoser(),
     * > isLoneFeeder(), parentOf(), MatchNumberService three times, double
     * > elimination's three place() calls, plus `bracket.ts` and the connector
     * > maths in `bracket-view.tsx`. Writing the columns directly would be
     * > undone without a word the moment a feeder is confirmed, because
     * > advanceWinner() puts the winner back on the side the parity names. So
     * > the swap happens where the answer comes from: the two feeders trade
     * > contents, their parity changes at the source, and not one of those
     * > readers has to learn a new rule. A `sides_swapped` column would be a
     * > second spelling of a fact position already carries — the shape this
     * > codebase keeps refusing.
     *
     * Round one is the exception, and for the same reason: nothing feeds it, so
     * its columns *are* the fact, and the two are simply reseated.
     *
     * Test it by **comparing** the two rounds: a round-one swap that reads
     * back and a later-round swap confirmed to survive its feeder being
     * played. Asserting the columns flipped passes a build that writes them
     * directly and loses the change on the next confirm.
     */
    public function swapSides(Request $request, string $organization, string $match): JsonResponse
    {
        $matchModel = $this->match($request, $match);
        $category = $matchModel->category;

        if ($error = $this->movableSlotError($matchModel, $category)) {
            return $error;
        }

        if ($matchModel->round === 1) {
            // Both sides have to hold somebody. A bye is one team and an empty
            // column, and "swapping" it would move that team to the away side
            // — the one shape generation does not read as a walkover, so the
            // tie would silently stop advancing anybody.
            if ($matchModel->home_team_id === null || $matchModel->away_team_id === null) {
                return ApiResponse::error(
                    'Slot ini cuma berisi satu tim — tidak ada sisi yang bisa ditukar.',
                    ['feature' => 'bracket_edit'],
                    422,
                );
            }

            $cleared = $this->schedule->clearDownstream($matchModel);
            $this->reseat($matchModel, $matchModel->away_team_id, $matchModel->home_team_id);

            return ApiResponse::success(
                MatchResource::collection($this->orderedMatches($category)),
                $cleared > 0
                    ? "Sisi ditukar — {$cleared} pertandingan babak berikutnya direset"
                    : 'Tuan rumah dan tamu ditukar',
            );
        }

        // Even-ordered feeders fill the home side, odd ones the away side —
        // the same edges advanceWinner() walks.
        $feeders = $category->matches()
            ->where('stage', $matchModel->stage)
            ->where('round', $matchModel->round - 1)
            ->whereIn('order', [2 * $matchModel->order, 2 * $matchModel->order + 1])
            ->get()
            ->keyBy('order');

        $home = $feeders[2 * $matchModel->order] ?? null;
        $away = $feeders[2 * $matchModel->order + 1] ?? null;

        if (! $home || ! $away) {
            return ApiResponse::error(
                'Slot ini tidak punya dua pengumpan, jadi sisinya tidak bisa ditukar.',
                ['feature' => 'bracket_edit'],
                422,
            );
        }

        // Both feeders move, so both have to be movable — a played one keeps
        // its result where it was played, exactly as moveSlot() holds it.
        if ($error = $this->movableSlotError($home, $category, 'pengumpan')) {
            return $error;
        }

        if ($error = $this->movableSlotError($away, $category, 'pengumpan')) {
            return $error;
        }

        if ($error = $this->strandedSideError($home) ?? $this->strandedSideError($away)) {
            return $error;
        }

        $cleared = $this->tradeSlots($home, $away);

        return ApiResponse::success(
            MatchResource::collection($this->orderedMatches($category)),
            $cleared > 0
                ? "Sisi ditukar — {$cleared} pertandingan babak berikutnya direset"
                : 'Tuan rumah dan tamu ditukar',
        );
    }

    /**
     * Why rewriting this bye would strand somebody, or null when it is safe.
     *
     * > **Invariant: rewriting a bye re-fires its walkover, and the side it
     * > lands on may not be empty.** seatSlot() re-advances any slot it writes
     * > that still looks like a bye, so a feeder that is a walkover carries a
     * > second write into the round above — and if a team was typed into that
     * > side by hand (updateTeams() permits exactly this on a bye-fed slot),
     * > advanceWinner() overwrites it with no error and no trace. The team is
     * > then in no slot at all.
     * >
     * > This is not hypothetical: it is how SMP YP-BDN and SMPN 101 were lost
     * > from the KASUDIN CUP draw, in one click, with a green toast. The same
     * > hole is open to any door that reseats a bye, which is why the check is
     * > its own method rather than a line inside swapSides().
     * >
     * > Refused rather than repaired: the two readings — "that hand-typed team
     * > belongs there" and "it was a mistake over the walkover" — are opposite,
     * > and nothing in the data tells them apart. The organizer can.
     *
     * Test it by **comparing** a swap whose bye feeds an empty side (allowed)
     * with one whose bye feeds a hand-typed team (refused). Asserting the
     * refusal alone passes a build that refuses every swap involving a bye.
     */
    protected function strandedSideError(GameMatch $feeder): ?JsonResponse
    {
        $walkover = $feeder->home_team_id !== null && $feeder->away_team_id === null;

        if (! $walkover) {
            return null;
        }

        $parent = $this->schedule->parentSlotOf($feeder);

        if (! $parent) {
            return null;
        }

        // The side this walkover feeds, by the parity advanceWinner() walks.
        $slot = $feeder->order % 2 === 0 ? 'home_team_id' : 'away_team_id';
        $seated = $parent->{$slot};

        // Empty, or already holding exactly who the walkover would put there:
        // either way nothing is displaced.
        if ($seated === null || $seated === $feeder->home_team_id) {
            return null;
        }

        return ApiResponse::error(
            'Slot babak berikutnya sudah diisi tim lain secara manual, dan menukar '
            .'bye ini akan menimpanya. Perbaiki dulu isi slot itu.',
            ['feature' => 'bracket_edit'],
            422,
        );
    }

    /**
     * Hand two slots each other's contents.
     *
     * Shared by moveSlot() and swapSides() because the write is identical and
     * its ordering is load-bearing in both: a second copy would be a second
     * place for that ordering to be got wrong.
     *
     * @return int fixtures whose teams and results were reset
     */
    protected function tradeSlots(GameMatch $a, GameMatch $b): int
    {
        // Snapshot both sides before either is written: seatSlot() clears the
        // slot it writes, so reading the second one afterwards would read what
        // the first write already erased.
        $from = [$a->home_team_id, $a->away_team_id];
        $to = [$b->home_team_id, $b->away_team_id];

        // Clear first, then re-seat: the other way round empties the very slot
        // a walkover just filled. Same ordering updateTeams() relies on.
        $cleared = $this->schedule->clearDownstream($a)
            + $this->schedule->clearDownstream($b);

        $this->reseat($a, $to[0], $to[1]);
        $this->reseat($b->fresh(), $from[0], $from[1]);

        return $cleared;
    }

    /**
     * Why this slot cannot be moved, or null when it can.
     *
     * Keyed on the scoreline rather than the status, the same way updateTeams()
     * is: a bye is written finished and confirmed with no scores, and moving a
     * bye onto a different branch is one of the corrections this exists for. A
     * tie that has actually been played is not — its result belongs to the
     * place it was played in.
     */
    protected function movableSlotError(GameMatch $match, EventCategory $category, string $which = 'ini'): ?JsonResponse
    {
        $engine = $category->engine();

        if ($engine === 'knockout_double') {
            return ApiResponse::error(
                'Bracket double elimination belum bisa diatur manual.',
                ['feature' => 'bracket_edit'],
                422,
            );
        }

        $isBracket = $engine === 'knockout_single'
            ? $match->stage === null
            : $match->stage === 'knockout';

        if (! $isBracket || $match->bracket === 'third_place') {
            return ApiResponse::error(
                "Slot {$which} bukan bagian dari bracket knockout.",
                ['feature' => 'bracket_edit'],
                422,
            );
        }

        // A hand-added friendly shares (stage null, round 1) with the bracket
        // and its order keeps counting past it — not a slot, and moving one
        // would hand the tree a fixture it never planned for.
        if ($match->stage === null
            && $match->round === 1
            && $match->order >= $this->bracketSlotCount($match)) {
            return ApiResponse::error(
                'Pertandingan tambahan bukan bagian dari bracket — hapus lalu tambahkan ulang.',
                ['feature' => 'bracket_edit'],
                422,
            );
        }

        if ($match->home_score !== null || $match->away_score !== null || $match->sets !== null) {
            return ApiResponse::error(
                "Slot {$which} sudah punya hasil — hapus hasilnya dulu sebelum memindahkan.",
                ['feature' => 'bracket_edit'],
                422,
            );
        }

        return null;
    }

    /**
     * Hand the outgoing teams of $match to whichever first-round slots the
     * incoming ones are being taken from.
     *
     * The donors come back with their new occupants set but *unsaved*, so the
     * caller can clear their descendants before the change lands.
     *
     * @return \Illuminate\Support\Collection<int, GameMatch>|JsonResponse the donors, or the error to return
     */
    protected function displaceOccupants(GameMatch $match, ?string $home, ?string $away)
    {
        $outgoing = [$match->home_team_id, $match->away_team_id];
        $donors = collect();

        foreach ([$home, $away] as $side => $incoming) {
            // Already in this tie: no other slot is involved.
            if ($incoming === null || in_array($incoming, $outgoing, true)) {
                continue;
            }

            $donor = $donors->first(fn ($m) => in_array($incoming, [$m->home_team_id, $m->away_team_id], true))
                ?? $this->bracketSlots($match)->first(
                    fn ($m) => in_array($incoming, [$m->home_team_id, $m->away_team_id], true)
                );

            if (! $donor) {
                continue; // the team is unplaced — a straight replacement
            }

            if ($donor->home_score !== null || $donor->away_score !== null || $donor->sets !== null) {
                return ApiResponse::error(
                    'Tim itu sudah bermain di slot lain — tukar hanya bisa sebelum salah satunya dimainkan.',
                    [$side === 0 ? 'home_team_id' : 'away_team_id' => ['Slot asal tim ini sudah punya hasil.']],
                    422,
                );
            }

            // The team leaving this slot takes the incoming one's place.
            $replacement = $outgoing[$side] ?? null;
            if ($donor->home_team_id === $incoming) {
                $donor->home_team_id = $replacement;
            } else {
                $donor->away_team_id = $replacement;
            }

            // A slot may never hold an away team with nobody at home; that is
            // the shape the request validation refuses, so don't create it.
            if ($donor->home_team_id === null) {
                $donor->home_team_id = $donor->away_team_id;
                $donor->away_team_id = null;
            }

            $donors = $donors->reject(fn ($m) => $m->is($donor))->push($donor);
        }

        return $donors;
    }

    /**
     * Seat a pair in a bracket slot. The bye convention lives in
     * {@see ScheduleService::seatSlot()} — the redraw writes slots too, and two
     * copies of it would drift.
     */
    protected function reseat(GameMatch $match, ?string $home, ?string $away): void
    {
        $this->schedule->seatSlot($match, $home, $away);
    }

    /**
     * The other first-round slots of this match's bracket.
     *
     * @return Collection<int, GameMatch>
     */
    protected function bracketSlots(GameMatch $match)
    {
        return $this->schedule
            ->firstRoundSlots($match->category, $match->stage)
            ->reject(fn (GameMatch $m) => $m->is($match))
            ->values();
    }

    /**
     * First-round slots in the bracket this match belongs to. The rule that
     * tells a slot from a hand-added friendly lives in
     * {@see ScheduleService::bracketSlotCount()}, which the redraw needs too.
     */
    protected function bracketSlotCount(GameMatch $match): int
    {
        return $this->schedule->bracketSlotCount($match->category, $match->stage);
    }

    /**
     * Confirm (finalize) or unconfirm a result. Confirming a knockout match
     * pushes the winner/loser onward.
     */
    public function confirmResult(Request $request, string $organization, string $match): JsonResponse
    {
        $matchModel = $this->match($request, $match);

        $validated = $request->validate(['confirmed' => ['required', 'boolean']]);

        if (! $validated['confirmed']) {
            $matchModel->update(['confirmed_at' => null]);

            return ApiResponse::success(
                new MatchResource($matchModel->loadFixtureRelations()),
                'Konfirmasi dibatalkan',
            );
        }

        if (! $matchModel->isFinished()) {
            return ApiResponse::error('Lengkapi skor pertandingan sebelum dikonfirmasi.', null, 422);
        }

        $matchModel->update(['confirmed_at' => now()]);
        $this->propagateFrom($matchModel->fresh());

        return ApiResponse::success(
            new MatchResource($matchModel->fresh()->loadFixtureRelations()),
            'Hasil dikonfirmasi',
        );
    }

    /**
     * Bracket propagation lives in MatchResultService — a tie rolled up from its
     * partai finishes through the same edges, so there is one copy of it.
     */
    protected function propagateFrom(GameMatch $match): void
    {
        $this->results->propagate($match);
    }

    /**
     * @return int matches reset
     */
    protected function withdrawFrom(GameMatch $match): int
    {
        return $this->results->withdraw($match);
    }

    /**
     * Move a fixture between scheduled / ongoing / cancelled.
     *
     * `finished` is deliberately absent from the accepted values rather than
     * merely guarded: updateResult() stays the only way to finish a match, and
     * it still validates the scoreline. There is no code path where the two
     * doors can disagree, which a transition table would not have given us.
     *
     * This endpoint **never writes scores, sets or penalties** — that is why it
     * exists. updateResult() rebuilds its payload from scratch and nulls
     * whatever the request left out, so using it for a status-only change would
     * silently wipe a running scoreline.
     *
     * Invariant it upholds: `confirmed_at !== null` implies `status ===
     * 'finished'`. StandingService filters on exactly that pair, so a stale
     * confirmation on a cancelled match would be invisible today and a bug the
     * moment either filter is relaxed.
     */
    public function updateStatus(Request $request, string $organization, string $match): JsonResponse
    {
        $matchModel = $this->match($request, $match);

        $validated = $request->validate(
            ['status' => ['required', Rule::in(['scheduled', 'ongoing', 'cancelled'])]],
            ['status.in' => 'Pertandingan diselesaikan dengan menyimpan skor, bukan dari sini.'],
        );

        // Nothing to do — and saying so early keeps a double-click from walking
        // the bracket a second time and clearing a slot that was already reset.
        if ($matchModel->status === $validated['status']) {
            return ApiResponse::success(
                new MatchResource($matchModel->loadFixtureRelations()),
                'Status pertandingan tidak berubah',
            );
        }

        $cleared = 0;

        // A confirmed result has already pushed its winner into the next round.
        // Every status reachable here means "that result is no longer final", so
        // the winner has to come back out — the same edges confirmResult() walks
        // forward, walked backward.
        if ($matchModel->isConfirmed()) {
            $matchModel->confirmed_at = null;
            $cleared = $this->withdrawFrom($matchModel);
        }

        $matchModel->status = $validated['status'];
        $matchModel->save();

        $message = match ($validated['status']) {
            'ongoing' => 'Pertandingan dimulai',
            'cancelled' => 'Pertandingan dibatalkan',
            default => 'Pertandingan dikembalikan ke terjadwal',
        };

        return ApiResponse::success(
            new MatchResource($matchModel->fresh()->loadFixtureRelations()),
            $cleared > 0
                ? "{$message} — {$cleared} pertandingan babak berikutnya direset"
                : $message,
        );
    }

    /**
     * Jalankan, jeda, majukan, atau nol-kan jam pertandingan.
     *
     * Presentasi, bukan hasil resmi: yang berubah hanya angka di papan skor, dan
     * tidak ada bracket yang bergerak karenanya. Karena itu ia duduk di grup
     * `tenant` bersama `matches/{match}/status`, bukan di belakang `org.admin` —
     * petugas yang memegang stopwatch adalah orang yang sama yang mengetik skor.
     *
     * Aturannya ada di MatchClockService, dipanggil lewat trait yang sama dengan
     * pintu petugas pertandingan.
     */
    public function updateClock(Request $request, string $organization, string $match): JsonResponse
    {
        return $this->applyClock($request, $this->match($request, $match));
    }

    /**
     * Delete a fixture (manual or generated). Player stats and goals cascade
     * with the match at the database level.
     */
    public function destroy(Request $request, string $organization, string $match): JsonResponse
    {
        $this->match($request, $match)->delete();

        return ApiResponse::success(null, 'Pertandingan dihapus');
    }

    /**
     * The checks on a manual seeding payload that validation rules can't state:
     * `Rule::in` can't see across slots, and `distinct` can't reach two sibling
     * keys of one row.
     *
     * @param  array<string, mixed>  $seeding  the validated payload
     * @param  int  $slots  first-round slots the bracket has room for
     * @param  array<int, string>|\Illuminate\Support\Collection<int, string>  $pool  everyone who has to fit in it
     * @return JsonResponse|null the error to return, or null when it's sound
     */
    protected function seedingError(array $seeding, int $slots, $pool): ?JsonResponse
    {
        if (! BracketSeeding::isManual($seeding)) {
            return null;
        }

        $pairs = $seeding['pairs'] ?? [];

        if ($pairs === []) {
            return ApiResponse::error('Isi minimal satu pasangan untuk seeding manual.', [
                'pairs' => ['Pasangan babak pertama wajib diisi.'],
            ], 422);
        }

        $orders = array_column($pairs, 'order');
        if (count($orders) !== count(array_unique($orders))) {
            return ApiResponse::error('Setiap slot bracket hanya boleh diisi sekali.', [
                'pairs' => ['Ada slot yang dikirim lebih dari sekali.'],
            ], 422);
        }

        if (BracketSeeding::duplicateTeam($pairs) !== null) {
            return ApiResponse::error('Satu tim tidak boleh mengisi dua slot bracket.', [
                'pairs' => ['Ada tim yang dipilih lebih dari sekali.'],
            ], 422);
        }

        // A team the organizer did not pair is no longer an error: it takes a
        // bye, which generation seats for it (see BracketSeeding::fill()). That
        // is the whole reason the form stopped asking for them — a field of 36
        // in a bracket of 64 would otherwise be twenty-eight rows reading
        // "team vs Bye", which is the organizer doing arithmetic the bracket
        // already did.
        //
        // What is still refused is the opposite: more pairings than the bracket
        // has room for, which no amount of byes can absorb.
        if (count($pairs) > $slots) {
            return ApiResponse::error(
                "Bracket ini hanya punya {$slots} slot babak pertama.",
                ['pairs' => ['Jumlah pasangan melebihi kapasitas bracket.']],
                422,
            );
        }

        // And too *few* ties, which is the same failure from the other end: a
        // bracket of `slots` has room for `slots` byes at most, so a field of
        // `pool` must contain at least `pool - slots` real ties or somebody is
        // left with nowhere to stand. Four teams in a bracket of four need both
        // ties played; one pairing there would strand a team silently, because
        // fill() can only seat byes in slots nobody is already using.
        $needed = count($pool) - $slots;

        if ($needed > 0 && BracketSeeding::realTies($pairs) < $needed) {
            return ApiResponse::error(
                "Bracket ini butuh minimal {$needed} pertandingan di babak pertama — sisanya langsung lolos.",
                ['pairs' => ["Butuh minimal {$needed} pertandingan babak pertama."]],
                422,
            );
        }

        return null;
    }

    /**
     * A match that must produce a winner: any tie in a knockout format, the
     * knockout stage of a hybrid event, or a decider played to break a deadlock
     * in the table. Group fixtures may end level.
     */
    protected function mustProduceWinner(GameMatch $match): bool
    {
        return $this->results->mustProduceWinner($match);
    }

    /**
     * @return Collection<int, GameMatch>
     */
    protected function orderedMatches(EventCategory $category)
    {
        $matches = $category->matches()
            // Satu daftar, dipakai keempat pembaca jadwal — lihat
            // GameMatch::fixtureRelations() untuk alasan tiap relasinya.
            ->with(GameMatch::fixtureRelations($category))
            ->orderByRaw("coalesce(stage, '') asc")
            ->orderBy('round')
            ->orderBy('order')
            ->get();

        // Nomor partai ditempel ke daftar, bukan ditanyakan per baris: nomor
        // adalah properti daftarnya, dan bertanya per baris berarti satu sapuan
        // kategori untuk tiap laga — N+1 diam yang sama dengan yang dihindari
        // `fixtureRelations()`.
        return $this->numbers->attach($category, $matches);
    }

    protected function event(Request $request, string $eventId): Event
    {
        return $this->scopedEvent($request, $eventId);
    }

    /**
     * Resolve a category scoped to an event owned by the current organization.
     * The parent event is attached so the category's sport/date accessors don't
     * re-query.
     */
    protected function category(Request $request, string $eventId, string $categoryId): EventCategory
    {
        $event = $this->event($request, $eventId);
        $category = $event->categories()->findOrFail($categoryId);
        $category->setRelation('event', $event);

        return $category;
    }

    /**
     * Resolve a match by id — this route carries no `{event}` segment, so
     * `event.perm.scheduling:match,App\Models\GameMatch` has already
     * resolved + authorized the event via `EventOperatorAttribution` before
     * this runs, same reasoning as RubberController::match().
     */
    protected function match(Request $request, string $matchId): GameMatch
    {
        $event = $request->attributes->get('event');
        $org = $this->org($request);

        return GameMatch::query()
            ->when($event instanceof Event, fn ($q) => $q->where('event_id', $event->id))
            ->when(! ($event instanceof Event) && $org, fn ($q) => $q->whereHas('event', fn ($q2) => $q2->where('organization_id', $org->id)))
            ->findOrFail($matchId);
    }
}
