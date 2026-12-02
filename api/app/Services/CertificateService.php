<?php

namespace App\Services;

use App\Models\Certificate;
use App\Models\CertificateTemplate;
use App\Models\Event;
use App\Models\Player;
use App\Models\Team;
use App\Support\CertificateNumber;
use App\Support\QrImage;
use App\Support\TemplateFields;
use App\Support\TextFit;
use Barryvdh\DomPDF\Facade\Pdf;
use Illuminate\Filesystem\FilesystemAdapter;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Intervention\Image\Drivers\Gd\Driver as GdDriver;
use Intervention\Image\Encoders\JpegEncoder;
use Intervention\Image\ImageManager;
use RuntimeException;
use Throwable;
use ZipArchive;

/**
 * Issues and renders certificates.
 *
 * The only thing allowed to mint a certificate number or write a PDF. Numbers
 * come from the same locked-sequence scheme as invoices (see EventPlanOrderService)
 * because a certificate is a document too: it is quoted, verified and must never
 * collide.
 */
class CertificateService
{
    /**
     * Where a bulk-download zip lives.
     *
     * Deliberately *not* `certificates/`: that prefix holds the permanent PDFs
     * `pdf_key` points at, and `certificates:prune-zips` deletes everything old
     * under this one. Same reasoning as IdCardService::BATCH_PREFIX, written out
     * there — an extension check alone is a one-typo-deep guard in front of a
     * delete loop, and here that loop would eat the documents themselves.
     */
    public const BATCH_PREFIX = 'certificate-batches';

    public function __construct(protected R2StorageService $r2) {}

    /**
     * Everyone in an event who could receive a certificate: the approved teams,
     * and every active player in them.
     *
     * @return array{teams: Collection<int, Team>, players: Collection<int, Player>}
     */
    public function recipients(Event $event): array
    {
        $teams = $event->teams()
            ->where('status', 'approved')
            // `category` eager for the same reason as IdCardService: a template
            // may place `category_name`, and read lazily that is one query per
            // squad on an event with eighty of them.
            ->with([
                'manager:id,email',
                'category:id,name',
                'players' => fn ($q) => $q->where('is_active', true)->orderBy('full_name'),
            ])
            ->orderBy('name')
            ->get();

        return [
            'teams' => $teams,
            'players' => $teams->flatMap(fn (Team $team) => $team->players)->values(),
        ];
    }

    /**
     * Issue one certificate per recipient and render each PDF.
     *
     * Recipients already holding this award for this event are skipped rather
     * than failing the batch — re-running after adding a team is a normal thing
     * for an organizer to do, and the unique index would otherwise blow up.
     *
     * A recipient may carry its own `number`, which is then used verbatim; the
     * rest are minted from the event's format. One door, not two modes — see
     * nextNumber().
     *
     * @param  array<int, array{type: string, id: string, number?: ?string}>  $recipients
     * @return Collection<int, Certificate>
     */
    public function issueBatch(
        Event $event,
        CertificateTemplate $template,
        array $recipients,
        string $award,
    ): Collection {
        $pool = $this->recipients($event);
        $teams = $pool['teams']->keyBy('id');
        $players = $pool['players']->keyBy('id');

        $existing = Certificate::where('event_id', $event->id)
            ->where('award_title', $award)
            ->pluck('recipient_id')
            ->all();

        // The background is the same for every row — fetch it once, not N times.
        $background = $this->backgroundDataUri($template->background_url);

        $issued = collect();

        foreach ($recipients as $recipient) {
            $id = $recipient['id'];

            if (in_array($id, $existing, true)) {
                continue;
            }

            $subject = $recipient['type'] === 'player' ? $players->get($id) : $teams->get($id);

            if (! $subject) {
                continue; // not an approved team / active player of this event
            }

            $team = $recipient['type'] === 'player' ? $teams->get($subject->team_id) : $subject;

            $certificate = Certificate::create([
                'organization_id' => $event->organization_id,
                'event_id' => $event->id,
                'certificate_template_id' => $template->id,
                // Typed number wins; blank falls through to the event's format.
                // Read per row rather than as a batch mode so one batch can mix
                // a hand-numbered "Juara 1" with two hundred auto-numbered
                // participants — which is what an organizer actually does.
                'certificate_number' => trim((string) ($recipient['number'] ?? '')) !== ''
                    ? trim((string) $recipient['number'])
                    : $this->nextNumber($event, $award),
                'recipient_type' => $recipient['type'],
                'recipient_id' => $id,
                'recipient_name' => $recipient['type'] === 'player' ? $subject->full_name : $subject->name,
                'team_name' => $recipient['type'] === 'player' ? $team?->name : null,
                // Frozen here, with the name beside it and for the same reason:
                // this document is rendered once and quoted by number forever,
                // so what it printed must not change when next season's form is
                // edited. See the migration that added the column.
                'field_values' => $this->fieldValues($event, $recipient['type'], $subject, $team),
                // Neither teams nor players carry an email — the team's manager
                // account is the only address we have, so that's who receives it.
                'recipient_email' => $team?->manager?->email,
                'award_title' => $award,
                'issued_at' => Carbon::now(),
            ]);

            // The event is already in hand — hand it to the resource rather than
            // letting it re-query once per issued row.
            $certificate->setRelation('event', $event);

            $this->store($certificate, $template, $background);

            $issued->push($certificate);
        }

        return $issued;
    }

    /** Render the PDF and park it in R2, recording the key on the certificate. */
    public function store(Certificate $certificate, CertificateTemplate $template, ?string $background = null): Certificate
    {
        $pdf = $this->render($certificate, $template, $background);
        $key = 'certificates/'.$certificate->id.'.pdf';

        $this->r2->put($key, $pdf, 'application/pdf');

        $certificate->update(['pdf_key' => $key]);

        return $certificate;
    }

    /** The PDF bytes for one certificate. */
    public function render(Certificate $certificate, CertificateTemplate $template, ?string $background = null): string
    {
        return Pdf::loadView('pdf.certificate', $this->viewData($certificate, $template, $background))
            ->setPaper('a4', $template->orientation === 'portrait' ? 'portrait' : 'landscape')
            ->output();
    }

    /**
     * The same certificate as HTML, before dompdf gets it.
     *
     * Public for the reason ParticipantDocumentService::html() is: dompdf
     * output is compressed streams, so a test holding the bytes can only say
     * that *something* rendered — and that assertion stays green when a name
     * stops being shrunk to fit its plate, which is invisible until a batch has
     * been issued.
     */
    public function html(Certificate $certificate, CertificateTemplate $template, ?string $background = null): string
    {
        return view('pdf.certificate', $this->viewData($certificate, $template, $background))->render();
    }

    /**
     * Resolved once so html() and render() cannot differ.
     *
     * @return array<string, mixed>
     */
    protected function viewData(
        Certificate $certificate,
        CertificateTemplate $template,
        ?string $background = null,
    ): array {
        $certificate->loadMissing('event.organization');

        $values = $this->values($certificate);

        return [
            'certificate' => $certificate,
            'template' => $template,
            'background' => $background ?? $this->backgroundDataUri($template->background_url),
            'values' => $values,
            'qr' => QrImage::svgDataUri($certificate->verifyUrl()),
            // Resolved HERE, not in the view, because Blade cannot measure text
            // and dompdf cannot be asked in advance. Keyed by the field's index
            // so the template looks its own size up rather than re-deriving
            // which field it is on — see fittedSizes().
            'sizes' => $this->fittedSizes($template, $values),
        ];
    }

    /**
     * The point size each placed text field should actually print at, keyed by
     * its index in `$template->fields`.
     *
     * The certificate twin of IdCardService::fittedSize(), and the reason it
     * exists is the same: a template laid out around "Garuda FC" breaks on
     * "Persatuan Sepak Bola Mahasiswa Yogyakarta", which wraps to three lines,
     * triples the block's height and runs straight out of the plate the
     * organizer drew — discovered only once a batch has been issued.
     *
     * What differs is who measures. GD draws the card, so there the driver's
     * own font processor is asked and the answer is exact; here dompdf does the
     * layout and cannot be asked in advance, so TextFit::lineCount() estimates
     * the wrap against the same DejaVu TTF dompdf resolves `font-family: DejaVu
     * Sans` to. Being off by one line costs one 4% step, not a name outside its
     * box.
     *
     * Only fields carrying BOTH a wrap width and a box height are fitted: with
     * no width there is nothing to wrap against, and with no height there is
     * no limit to fit into. Everything else — which is every certificate
     * template written before this existed — is handed back the size it was
     * given, unchanged.
     *
     * @param  array<string, string>  $values
     * @return array<int, float>
     */
    public function fittedSizes(CertificateTemplate $template, array $values): array
    {
        $pageH = ($template->orientation ?? 'landscape') === 'portrait' ? 842 : 595;
        $pageW = ($template->orientation ?? 'landscape') === 'portrait' ? 595 : 842;

        $sizes = [];

        foreach ((array) $template->fields as $i => $field) {
            $key = (string) ($field['key'] ?? '');
            $size = (float) ($field['size'] ?? 18);

            $sizes[$i] = $size;

            if ($key === '' || $key === 'qr') {
                continue;
            }

            $value = (string) ($values[$key] ?? '');
            $wrapPercent = (float) ($field['w'] ?? $field['wrap'] ?? 0);
            $boxPercent = (float) ($field['h'] ?? 0);

            if ($value === '' || $wrapPercent <= 0 || $boxPercent <= 0) {
                continue;
            }

            if (($field['uppercase'] ?? false)) {
                $value = Str::upper($value);
            }

            $font = (string) config(
                ($field['bold'] ?? false) ? 'certificate.fonts.bold' : 'certificate.fonts.regular',
            );

            $maxWidth = ($wrapPercent / 100) * $pageW;
            $limit = ($boxPercent / 100) * $pageH;

            $sizes[$i] = TextFit::shrink(
                $size,
                $limit,
                // line-height 1.2, matching the view's own rule: a block of N
                // lines is N * 1.2 * size tall, which is what the absolutely
                // positioned div will occupy.
                fn (float $candidate): float => TextFit::lineCount($value, $font, $candidate, $maxWidth)
                    * $candidate * 1.2,
            );
        }

        return $sizes;
    }

    /**
     * What each placeholder prints, keyed exactly as a template places it.
     *
     * The fixed catalogue is resolved from the certificate's own frozen columns
     * and its event; everything else — the row's jersey/position/birth date and
     * the answers the entrant gave the registration form — comes out of
     * `field_values`, snapshotted at issue time.
     *
     * The snapshot is merged UNDER the fixed keys, never over them: a
     * registration question an organizer happened to key `award_title` must not
     * be able to displace the award this document was issued for. Null on rows
     * predating the column reads as an empty map, and the template draws nothing
     * for a key it has no value for — the same as an unanswered optional field.
     *
     * @return array<string, string>
     */
    public function values(Certificate $certificate): array
    {
        $event = $certificate->event;

        return [
            ...(is_array($certificate->field_values) ? $certificate->field_values : []),
            'recipient_name' => $certificate->recipient_name,
            'team_name' => $certificate->team_name ?? '',
            'award_title' => $certificate->award_title,
            'event_name' => $event?->name ?? '',
            'event_date' => $event?->start_date
                ? Carbon::parse($event->start_date)->translatedFormat('d F Y')
                : '',
            'organization_name' => $event?->organization?->name ?? '',
            'certificate_number' => $certificate->certificate_number,
        ];
    }

    /**
     * Everything a template may print for one recipient beyond the fixed
     * catalogue, resolved once and frozen onto the row.
     *
     * A team certificate carries the team's own answers and nothing else: the
     * three player columns and the player list have no meaning for a squad, and
     * printing one squad member's school on the squad's award would be picking
     * a person the document is not about.
     *
     * @return array<string, string>
     */
    protected function fieldValues(Event $event, string $type, Player|Team $subject, ?Team $team): array
    {
        // Resolved once for both branches: the category belongs to the TEAM, so
        // it is as true of a player's certificate as of their squad's — unlike
        // the three player columns below, which a team has no answer for.
        $category = ['category_name' => (string) ($team?->category?->name ?? '')];

        if ($type !== 'player') {
            return [
                ...$category,
                ...TemplateFields::values($event, ['team' => $subject->custom_fields]),
            ];
        }

        /** @var Player $subject */
        return [
            ...$category,
            'jersey_number' => (string) ($subject->jersey_number ?? ''),
            'position' => TemplateFields::positionLabel($event->sport_type, $subject->position),
            'date_of_birth' => $subject->date_of_birth
                ? Carbon::parse($subject->date_of_birth)->translatedFormat('d F Y')
                : '',
            ...TemplateFields::values($event, [
                'team' => $team?->custom_fields,
                'player' => $subject->custom_fields,
            ]),
        ];
    }

    /**
     * Next certificate number for an event, in the shape that event asks for —
     * `CERT-2026-12-0001` by default, `001/JUARA/XII/2026` if that is what the
     * organizer's paperwork already uses.
     *
     * Concurrent batches are serialized by locking the series' highest row; the
     * unique index on the column is the backstop.
     *
     * The sequence is DERIVED, never stored: the rendered literals around
     * `{SEQ}` are the series, so what a format mentions is what the numbering
     * restarts on, with no second rule to keep in step. The full invariant is
     * written out on App\Support\CertificateNumber.
     *
     * Beware the pair `likePattern()` makes with `sequenceIn()`: LIKE is a cheap
     * net that can catch a number of a *different* series whose literals happen
     * to collide, so the sequence a row really carries is read back by
     * `sequenceIn()` and a row that is not of this series is skipped. Taking the
     * LIKE match's digits on trust is how one hand-typed oddity sends the whole
     * series off to a random number.
     */
    public function nextNumber(?Event $event = null, string $award = ''): string
    {
        $series = CertificateNumber::parse(CertificateNumber::formatFor($event), $event, $award);

        return DB::transaction(function () use ($series) {
            // Postgres rejects FOR UPDATE alongside an aggregate, so take the
            // highest rows and lock *those* rather than locking a max().
            // Sequences are zero-padded, so lexical order is numeric order —
            // but only among numbers of the same width, which is why the scan
            // walks down a few rows instead of trusting the first.
            $candidates = Certificate::query()
                // `whereRaw`, because Eloquent's fourth argument is the boolean
                // and not an escape character: the ESCAPE clause has to be
                // spelled here. It is not cosmetic — SQLite has no default
                // escape at all, so a format containing `_` (and some do) would
                // match a neighbouring series and continue its sequence from a
                // number that is not its own. The pattern is a binding; only the
                // escape character itself is literal.
                ->whereRaw(
                    'certificate_number like ? escape \''.CertificateNumber::LIKE_ESCAPE.'\'',
                    [$series->likePattern()],
                )
                ->orderByDesc('certificate_number')
                ->lockForUpdate()
                ->limit(50)
                ->pluck('certificate_number');

            $seq = 0;

            foreach ($candidates as $number) {
                $found = $series->sequenceIn((string) $number);

                if ($found !== null && $found > $seq) {
                    $seq = $found;
                }
            }

            return $series->format($seq + 1);
        });
    }

    /**
     * Give an already-issued certificate a different number, and re-render it.
     *
     * The re-render is the whole point and is not optional: the number is
     * printed on the document AND encoded in its QR (see
     * Certificate::verifyUrl()), so writing the column alone leaves the paper in
     * somebody's hand disagreeing with the record it is supposed to prove — the
     * same class of split as a stored ban outliving the card that caused it.
     *
     * The old object is overwritten rather than kept: `pdf_key` is the row's id,
     * so there is no second file to leak, and a stale PDF under a number nobody
     * holds is a document claiming to be current.
     */
    public function renumber(Certificate $certificate, string $number): Certificate
    {
        $certificate->update(['certificate_number' => $number]);

        $template = $certificate->template;

        if ($template) {
            // Re-resolved from the template, not from the stored PDF: the QR has
            // to be regenerated for the new verify URL, and `values()` reads
            // `field_values`, so everything else the document said stays frozen.
            $this->store($certificate, $template);
        }

        return $certificate;
    }

    /**
     * Pack already-rendered PDFs into one zip on the bucket, returning its key.
     *
     * Nothing is rendered here — `store()` wrote every one of these objects when
     * the certificate was issued, so this is a copy, not a re-run. A row whose
     * object has gone missing is skipped rather than failing the batch, the same
     * way issueBatch() skips a recipient who already holds the award: one
     * unreadable row must not cost an organizer the other two hundred.
     *
     * Written to the bucket rather than local disk because docker-compose gives
     * `worker` no volume shared with `api` — a zip on the worker's disk is
     * invisible to the container that serves the download.
     *
     * @param  Collection<int, Certificate>  $certificates
     * @param  ?callable(int): void  $onProgress  called with the running count
     */
    public function zip(Collection $certificates, ?callable $onProgress = null): string
    {
        $path = tempnam(sys_get_temp_dir(), 'certzip').'.zip';

        $zip = new ZipArchive;
        $zip->open($path, ZipArchive::CREATE | ZipArchive::OVERWRITE);

        $disk = $this->storage();

        // Counts entries actually written, NOT the loop position, and the
        // difference is load-bearing twice over.
        //
        // `close()` on an archive holding nothing writes no file at all: the
        // reopen then returns 9 (ZipArchive::ER_NOENT) and every later call on
        // the object throws "Invalid or uninitialized Zip object" — including
        // `addFromString`, so one flush at the wrong moment kills the whole
        // batch. Flushing on `$i` reaches that state whenever the rows crossing
        // a boundary had no readable object between them, which is exactly the
        // skip path above. It also flushed for rows that added no memory to
        // flush.
        $written = 0;

        foreach ($certificates->values() as $i => $certificate) {
            // The certificate number is already unique and already the filename
            // download() hands over, so there is no NNN- prefix to add here:
            // unlike ID cards, where two people really are called the same
            // thing, two certificates cannot share a name.
            $name = str_replace('/', '-', (string) $certificate->certificate_number).'.pdf';

            try {
                $bytes = $certificate->pdf_key ? $disk->get($certificate->pdf_key) : null;
            } catch (Throwable $e) {
                report($e);
                $bytes = null;
            }

            if ($bytes !== null) {
                $zip->addFromString($name, $bytes);
                $written++;

                // addFromString holds its payload in memory until the archive is
                // closed, so a 500-document batch would carry every PDF at once.
                if ($written % 25 === 0) {
                    $zip->close();
                    $zip->open($path);
                }
            }

            if ($onProgress) {
                $onProgress($i + 1);
            }
        }

        $zip->close();

        // Every row skipped, so nothing was ever added and the close above wrote
        // no file: `file_get_contents()` on it would warn and the batch would
        // land on the bucket as an empty object that downloads as a broken zip.
        // The controller already refuses a filter with no PDFs, so reaching here
        // means the objects went missing between the request and the worker —
        // rare, but the failure has to be the job's, not a corrupt download.
        if ($written === 0) {
            @unlink($path);

            throw new RuntimeException('Tidak ada berkas sertifikat yang bisa dibaca dari penyimpanan.');
        }

        $key = self::BATCH_PREFIX.'/'.Str::uuid()->toString().'.zip';

        $disk->put($key, (string) file_get_contents($path));

        @unlink($path);

        return $key;
    }

    /**
     * The disk a batch zip lives on.
     *
     * Read through here by zip(), the download endpoint *and* the prune command,
     * so none of the three can disagree about where the file is — the drift
     * there is a 404 on an object that exists, or a sweep of the wrong bucket.
     *
     * Note this is Storage, not R2StorageService::put(): that one writes through
     * its own S3Client and so cannot be faked, which would leave this whole
     * feature untestable end to end. Reading is already done this way — see
     * download() and fetchBytes().
     */
    public function storage(): FilesystemAdapter
    {
        /** @var FilesystemAdapter $disk */
        $disk = Storage::disk('r2');

        return $disk;
    }

    /** The filename the browser saves a batch under. */
    public function zipFilename(?Event $event): string
    {
        $scope = $event ? ($event->slug ?: Str::slug($event->name)) : 'semua-event';

        return 'sertifikat-'.$scope.'-'.now()->format('Ymd-His').'.zip';
    }

    /**
     * The artwork, inlined as JPEG.
     *
     * Two things force the re-encode: uploads land in the bucket as WebP (see
     * UploadController@image) and dompdf cannot draw WebP, and inlining spares
     * dompdf a remote fetch per certificate.
     */
    protected function backgroundDataUri(string $url): ?string
    {
        $bytes = $this->fetchBytes($url);

        if ($bytes === null) {
            return null;
        }

        $jpeg = (string) (new ImageManager(new GdDriver))
            ->decodeBinary($bytes)
            ->scaleDown(width: 2400, height: 2400)
            ->encode(new JpegEncoder(quality: 88));

        return 'data:image/jpeg;base64,'.base64_encode($jpeg);
    }

    /**
     * Bytes behind a stored image URL. Our own uploads are read straight off the
     * bucket — going back out through the public r2.dev host would be a needless
     * round trip, and the container can't verify its certificate anyway.
     */
    protected function fetchBytes(string $url): ?string
    {
        $publicBase = rtrim((string) config('r2.public_url'), '/');

        try {
            if ($publicBase !== '' && str_starts_with($url, $publicBase.'/')) {
                return $this->r2->disk()->get(ltrim(Str::after($url, $publicBase), '/'));
            }

            $response = Http::timeout(15)->get($url);

            return $response->successful() ? $response->body() : null;
        } catch (Throwable $e) {
            report($e);

            return null;
        }
    }
}
