<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Concerns\ResolvesEventScope;
use App\Http\Controllers\Controller;
use App\Http\Requests\Certificate\GenerateCertificatesRequest;
use App\Http\Requests\Certificate\UpdateCertificateRequest;
use App\Http\Resources\CertificateResource;
use App\Jobs\GenerateCertificateZipJob;
use App\Jobs\SendCertificateJob;
use App\Models\Certificate;
use App\Models\Event;
use App\Services\CertificateService;
use App\Services\PlanGate;
use App\Services\R2StorageService;
use App\Support\ApiResponse;
use App\Support\CertificateNumber;
use App\Support\Search;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

class CertificateController extends Controller
{
    use ResolvesEventScope;

    /**
     * What the search box matches, spelled once.
     *
     * index() and zip() both read it, and the list is what the zip is packed
     * from: two column lists would drift, and the drift is a file whose
     * contents disagree with the rows the organizer was looking at when they
     * pressed the button.
     *
     * `certificate_number` is in it because that is the form the question
     * usually arrives in — somebody holding the paper reads the number out —
     * and it is the only column here that identifies one row.
     */
    protected const SEARCH_COLUMNS = [
        'certificate_number',
        'recipient_name',
        'team_name',
        'award_title',
    ];

    public function __construct(
        protected PlanGate $gate,
        protected CertificateService $certificates,
        protected R2StorageService $r2,
    ) {}

    /**
     * Issued certificates, newest first; optionally narrowed to one event.
     *
     * Paginated, like the check-in log and the buyer list: this is the one
     * payload here that grows without bound. An organizer handing a certificate
     * to every runner in a fun run has thousands of rows, and the unpaginated
     * version sent all of them on every visit to the page.
     *
     * `total` is deliberately the count over the whole filter rather than the
     * rows on screen — the bulk-zip button reads it to decide whether there is
     * anything to pack, and that question is about the filter, not the page.
     */
    public function index(Request $request, string $organization): JsonResponse
    {
        $filters = $request->validate([
            'event_id' => ['nullable', 'uuid'],
            'q' => ['nullable', 'string', 'max:120'],
            'page' => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
        ]);

        // No `{event}` segment on this route, so an operator (no `organization`
        // attribute) is narrowed to their one event rather than the whole
        // org's history — same reasoning as IdCardController::index().
        $operator = $request->attributes->get('operator');

        $query = $operator
            ? Certificate::query()->where('event_id', $operator->event_id)
            : $this->org($request)->certificates();

        $page = $query
            ->with('event:id,name')
            ->when($filters['event_id'] ?? null, fn ($q, $id) => $q->where('event_id', $id))
            // Search::anyColumn rather than a plain LIKE: LIKE is
            // case-sensitive on Postgres, so "Budi" would miss "budi".
            ->when($filters['q'] ?? null, fn ($q, $term) => $q->where(
                fn ($w) => Search::anyColumn($w, self::SEARCH_COLUMNS, $term),
            ))
            ->latest('issued_at')
            ->paginate(min((int) ($filters['per_page'] ?? 20), 100));

        return ApiResponse::success([
            'items' => CertificateResource::collection($page->items()),
            'meta' => [
                'page' => $page->currentPage(),
                'last_page' => $page->lastPage(),
                'total' => $page->total(),
            ],
        ]);
    }

    /** Who can still be handed a certificate for this event. */
    public function recipients(Request $request, string $organization, string $event): JsonResponse
    {
        $model = $this->findEvent($request, $event);
        $pool = $this->certificates->recipients($model);

        return ApiResponse::success([
            'teams' => $pool['teams']->map(fn ($team) => [
                'id' => $team->id,
                'name' => $team->name,
                'email' => $team->manager?->email,
                'players_count' => $team->players->count(),
            ])->values(),
            'players' => $pool['players']->map(fn ($player) => [
                'id' => $player->id,
                'name' => $player->full_name,
                'team_id' => $player->team_id,
                'jersey_number' => $player->jersey_number,
            ])->values(),
        ]);
    }

    /** Issue + render a batch of certificates, optionally emailing them. */
    public function generate(GenerateCertificatesRequest $request, string $organization, string $event): JsonResponse
    {
        $org = $this->org($request);

        // findEvent first: the entitlement belongs to the event, so there is
        // nothing to ask until we know which event this is.
        $model = $this->findEvent($request, $event);

        if ($denied = $this->ensureEnabled($model)) {
            return $denied;
        }

        $data = $request->validated();

        $sendEmail = (bool) ($data['send_email'] ?? false);

        if ($sendEmail && ! $this->gate->allows($model, 'certificate_email')) {
            return ApiResponse::error(
                'Pengiriman sertifikat via email tidak tersedia di paketmu.',
                ['feature' => 'certificate_email'],
                403,
            );
        }

        $template = $org->certificateTemplates()
            ->where('id', $data['certificate_template_id'])
            ->firstOrFail();

        $issued = $this->certificates->issueBatch(
            $model,
            $template,
            $data['recipients'],
            $data['award_title'],
        );

        if ($sendEmail) {
            $issued->each(fn (Certificate $certificate) => SendCertificateJob::dispatch($certificate));
        }

        $skipped = count($data['recipients']) - $issued->count();

        $message = $issued->count().' sertifikat diterbitkan.'
            .($skipped > 0 ? " {$skipped} dilewati (sudah punya penghargaan ini)." : '');

        return ApiResponse::success(
            CertificateResource::collection($issued),
            $message,
            201,
        );
    }

    /**
     * Correct the number on an already-issued certificate, re-rendering its PDF.
     *
     * A valve, and hand-typed numbers are why it exists: a typo in
     * `001/JUARA/XII/2026` is not something an organizer can be asked to fix by
     * deleting the award and issuing it again, because deleting takes the row
     * out of the register too.
     *
     * Deliberately NOT gated on the plan, exactly like download() and destroy():
     * a certificate issued under a paid event stays correctable forever, and
     * blocking it later would punish a purchase already honoured.
     */
    public function update(UpdateCertificateRequest $request, string $organization, string $certificate): JsonResponse
    {
        $model = $this->find($request, $certificate);

        $number = $request->validated()['certificate_number'];

        if ($number === $model->certificate_number) {
            // Nothing changed, so nothing is re-rendered: a no-op save must not
            // rewrite the object in the bucket, which is the one step here that
            // can fail on its own.
            return ApiResponse::success(
                new CertificateResource($model->load('event:id,name')),
                'Nomor sertifikat tidak berubah.',
            );
        }

        $this->certificates->renumber($model, $number);

        return ApiResponse::success(
            new CertificateResource($model->load('event:id,name')),
            'Nomor sertifikat diperbarui dan PDF diterbitkan ulang.',
        );
    }

    /**
     * What the next number would look like, for the format being typed.
     *
     * Its own endpoint rather than letting the form assemble it: the token
     * grammar lives in App\Support\CertificateNumber and a second copy in the
     * browser is the `effective_payment_method` bug again — the drift would show
     * as a form promising a shape the API never issues. The same reason
     * `plan-orders/discount-preview` shares its resolver with checkout.
     *
     * Two callers, two meanings for an absent `format`, and the difference is
     * the key's PRESENCE rather than its value:
     *
     *  - Sent (even as blank) — the event form, previewing text somebody is
     *    typing. Blank there means they cleared the box to inherit, so it
     *    resolves to the platform default and NOT to whatever is still saved on
     *    the row behind them.
     *  - Absent — the issue page, asking what this event will actually number
     *    its certificates. That is the event's own saved format.
     *
     * Collapsing the two would break one of them: read as "saved", a cleared
     * box would keep previewing the format it was replacing; read as "default",
     * the issue page would promise platform numbering to every event that
     * configured its own. Checked against the raw input, because
     * ConvertEmptyStringsToNull has already turned `''` into null by here and
     * the validated bag cannot tell that from "never sent".
     */
    public function numberPreview(Request $request, string $organization, string $event): JsonResponse
    {
        $model = $this->findEvent($request, $event);

        $data = $request->validate([
            'format' => ['nullable', 'string', 'max:120'],
            'award_title' => ['nullable', 'string', 'max:120'],
        ]);

        $award = (string) ($data['award_title'] ?? 'Juara 1');

        $format = trim((string) ($data['format'] ?? ''));

        $effective = match (true) {
            $format !== '' => $format,
            $request->has('format') => CertificateNumber::formatFor(null),
            default => CertificateNumber::formatFor($model),
        };

        $series = CertificateNumber::parse($effective, $model, $award);

        // The platform scheme, resolved whether or not it is the one in use.
        // The form offers two modes side by side and each needs a real number
        // under it, so the default's sample cannot wait until it is chosen —
        // and it is the server's answer here for the same reason the custom
        // one is, rather than a literal in the card that drifts from
        // config('certificate.number_format').
        $default = CertificateNumber::parse(CertificateNumber::formatFor(null), $model, $award);

        return ApiResponse::success([
            'format' => $effective,
            'default_format' => CertificateNumber::formatFor(null),
            'default_samples' => [$default->format(1), $default->format(2), $default->format(3)],
            // Three in a row rather than one: a format that forgot `{SEQ}` looks
            // perfectly fine on a single sample, and looks like exactly what it
            // is — the same number three times — on three.
            'samples' => [$series->format(1), $series->format(2), $series->format(3)],
            'has_sequence' => CertificateNumber::hasSequence($effective),
            // The count, not just the boolean: two `{SEQ}` prints the second one
            // literally (braces and all), and the form has to be able to say
            // which of the two problems it is looking at.
            'sequence_count' => CertificateNumber::sequenceCount($effective),
            // The sequence token as actually written, so the width control can
            // show the width in force rather than a local default that drifts
            // from it the moment a format is typed or loaded.
            'sequence_token' => CertificateNumber::sequenceToken($effective),
            'unknown_tokens' => CertificateNumber::unknownTokens($effective),
            'tokens' => collect(CertificateNumber::TOKENS)
                ->map(fn (string $description, string $token) => [
                    'token' => '{'.$token.'}',
                    'description' => $description,
                ])
                ->values(),
        ]);
    }

    /** Queue the email for one already-issued certificate. */
    public function send(Request $request, string $organization, string $certificate): JsonResponse
    {
        $model = $this->find($request, $certificate);

        if (! $this->gate->allows($model->event, 'certificate_email')) {
            return ApiResponse::error(
                'Pengiriman sertifikat via email tidak tersedia di paket event ini.',
                ['feature' => 'certificate_email'],
                403,
            );
        }

        if (! $model->recipient_email) {
            return ApiResponse::error('Penerima ini tidak punya alamat email.', null, 422);
        }

        SendCertificateJob::dispatch($model);

        return ApiResponse::success(null, 'Sertifikat sedang dikirim ke '.$model->recipient_email);
    }

    /** Stream the rendered PDF. The bucket key never leaves the server. */
    public function download(Request $request, string $organization, string $certificate): StreamedResponse|JsonResponse
    {
        $model = $this->find($request, $certificate);

        if (! $model->pdf_key) {
            return ApiResponse::error('PDF sertifikat belum tersedia.', null, 404);
        }

        $filename = str_replace('/', '-', $model->certificate_number).'.pdf';

        return $this->r2->disk()->download($model->pdf_key, $filename, [
            'Content-Type' => 'application/pdf',
        ]);
    }

    /**
     * Queue a bulk zip of every issued certificate, optionally narrowed to one
     * event. 202 rather than 201: nothing has been packed yet, and the client is
     * being handed an id to poll, not a resource.
     *
     * Deliberately ungated on the plan, exactly like download() below and for
     * the same reason — this *is* download(), repeated. It is also what lets
     * "semua event" be answered without a second rule: with no event in hand
     * there is no plan to ask, so a gate here would need an aggregate rule of
     * its own and the two would drift.
     */
    public function zip(Request $request, string $organization): JsonResponse
    {
        $operator = $request->attributes->get('operator');
        $org = $this->org($request) ?? ($operator ? $operator->event->organization : null);

        $data = $request->validate([
            // Required for an operator — this route carries no `{event}`
            // segment to resolve them against, so "zip the whole org" (the
            // `event_id`-less branch below) is not an option for one.
            'event_id' => [$operator ? 'required' : 'nullable', 'uuid'],
            // The same term index() takes, and it has to be accepted here: the
            // button's own label and `disabled` read `meta.total`, which is the
            // count over the search. A zip that ignored the term would hand
            // over the whole org from a screen showing three rows, with
            // nothing on it saying so.
            'q' => ['nullable', 'string', 'max:120'],
        ]);

        if ($operator && isset($data['event_id']) && $data['event_id'] !== $operator->event_id) {
            return ApiResponse::error('Kamu tidak punya akses ke event ini.', null, 403);
        }

        // Scoped to this organization's own events — an event_id belonging to
        // another org must 404 here exactly as it would for `tenant`, not
        // resolve globally and only then fail later with the wrong status.
        $event = isset($data['event_id'])
            ? $org->events()->findOrFail($data['event_id'])
            : null;

        // Resolved from the organization's own rows rather than from a list of
        // ids in the request: the same reasoning as IdCardController::generate(),
        // and here it is the whole ownership story — zipping whatever the client
        // named would hand over another organizer's documents.
        $certificates = Certificate::query()
            ->when($operator, fn ($q) => $q->where('event_id', $operator->event_id))
            ->when(! $operator, fn ($q) => $q->whereIn('event_id', $org->events()->select('id')))
            ->when($event, fn ($q) => $q->where('event_id', $event->id))
            // Same columns as index(), from the same constant.
            ->when($data['q'] ?? null, fn ($q, $term) => $q->where(
                fn ($w) => Search::anyColumn($w, self::SEARCH_COLUMNS, $term),
            ))
            // A row still waiting on its PDF has nothing to contribute. Filtered
            // here rather than inside zip() so `total` is the number of files the
            // organizer will actually get, not the number of rows on screen.
            ->whereNotNull('pdf_key')
            ->latest('issued_at')
            ->limit((int) config('certificate.max_batch'))
            ->pluck('id')
            ->all();

        if ($certificates === []) {
            return ApiResponse::error('Belum ada sertifikat yang bisa diunduh.', null, 422);
        }

        $batchId = (string) Str::uuid();

        Cache::put(GenerateCertificateZipJob::cacheKey($batchId), [
            'status' => 'queued',
            // The ownership check every later read makes. Without it the batch
            // id is a bearer token for anyone who can guess one.
            'organization_id' => $org->id,
            'event_id' => $event?->id,
            'total' => count($certificates),
            'done' => 0,
            'key' => null,
            'filename' => null,
            'error' => null,
        ], now()->addHours(GenerateCertificateZipJob::TTL_HOURS));

        GenerateCertificateZipJob::dispatch($batchId, $certificates, $event?->id);

        return ApiResponse::success(
            ['batch_id' => $batchId, 'total' => count($certificates)],
            count($certificates).' sertifikat sedang dikemas.',
            202,
        );
    }

    /** Poll target. Deliberately ungated — see ensureOwnedBatch(). */
    public function zipStatus(Request $request, string $organization, string $batch): JsonResponse
    {
        $payload = $this->ensureOwnedBatch($request, $batch);

        if ($payload === null) {
            return ApiResponse::error('Batch tidak ditemukan atau sudah kedaluwarsa.', null, 404);
        }

        return ApiResponse::success([
            'batch_id' => $batch,
            'status' => $payload['status'] ?? 'queued',
            'total' => (int) ($payload['total'] ?? 0),
            'done' => (int) ($payload['done'] ?? 0),
            'filename' => $payload['filename'] ?? null,
            'error' => $payload['error'] ?? null,
        ]);
    }

    /** Stream the finished zip. The bucket key never leaves the server. */
    public function zipDownload(Request $request, string $organization, string $batch): StreamedResponse|JsonResponse
    {
        $payload = $this->ensureOwnedBatch($request, $batch);

        if ($payload === null) {
            return ApiResponse::error('Batch tidak ditemukan atau sudah kedaluwarsa.', null, 404);
        }

        if (($payload['status'] ?? null) !== 'done' || ! ($payload['key'] ?? null)) {
            return ApiResponse::error('Zip belum selesai dibuat.', null, 409);
        }

        // Through the service, not Storage::disk('r2') directly: it is the half
        // that wrote the object and the only thing that knows which disk that
        // was. Two readers of the same rule would drift, and the drift here is a
        // 404 on a file that exists.
        return $this->certificates->storage()->download(
            $payload['key'],
            $payload['filename'] ?? 'sertifikat.zip',
            ['Content-Type' => 'application/zip'],
        );
    }

    /**
     * The batch entry, but only if it belongs to the calling organization.
     *
     * Not gated on the plan, for the same reason download() is not. What it *is*
     * checked for is ownership — a batch id is a UUID in a shared cache, and
     * without this comparison holding one would be enough to read another
     * organization's certificates.
     *
     * A 404 (not 403) for a foreign batch: whether an id exists is itself not
     * something a stranger should learn. Twin of IdCardController::ensureOwned().
     *
     * @return array<string, mixed>|null
     */
    protected function ensureOwnedBatch(Request $request, string $batch): ?array
    {
        $payload = Cache::get(GenerateCertificateZipJob::cacheKey($batch));

        if (! is_array($payload)) {
            return null;
        }

        // No `{event}` segment on this route — same reasoning as
        // IdCardController::ensureOwned(). A batch narrowed to "semua event"
        // (null `event_id`) is never owned by an operator, who only ever has
        // one.
        $operator = $request->attributes->get('operator');

        if ($operator) {
            return $payload['event_id'] !== null && $payload['event_id'] === $operator->event_id ? $payload : null;
        }

        $org = $this->org($request);

        return $org && ($payload['organization_id'] ?? null) === $org->id ? $payload : null;
    }

    public function destroy(Request $request, string $organization, string $certificate): JsonResponse
    {
        $model = $this->find($request, $certificate);

        if ($model->pdf_key) {
            $this->r2->delete($model->pdf_key);
        }

        $model->delete();

        return ApiResponse::success(null, 'Sertifikat dihapus');
    }

    /**
     * Gates issuing only. `download()` and `destroy()` are deliberately left
     * open: a certificate legitimately issued under a paid event must stay
     * downloadable and deletable forever, and blocking it later would punish a
     * purchase that was already honoured. Same reasoning as
     * EventMediaController::updateSponsor().
     */
    protected function ensureEnabled(Event $event): ?JsonResponse
    {
        if (! $this->gate->allows($event, 'certificate_generator')) {
            return ApiResponse::error(
                'Generator sertifikat tidak tersedia di paket event ini.',
                ['feature' => 'certificate_generator'],
                403,
            );
        }

        return null;
    }

    /**
     * `certificates/{certificate}/…` carries no `{event}` segment, so
     * `event.perm.documents:certificate,App\Models\Certificate` has already
     * resolved + authorized the event (via `Certificate::event()`, through
     * `EventOperatorAttribution`) before this runs — same reasoning as
     * TicketCategoryController::findCategory().
     */
    protected function find(Request $request, string $id): Certificate
    {
        $event = $request->attributes->get('event');
        $org = $this->org($request);

        return Certificate::query()
            ->when($event instanceof Event, fn ($q) => $q->where('event_id', $event->id))
            ->when(! ($event instanceof Event) && $org, fn ($q) => $q->where('organization_id', $org->id))
            ->where('id', $id)
            ->firstOrFail();
    }

    protected function findEvent(Request $request, string $id): Event
    {
        return $this->scopedEvent($request, $id);
    }
}
