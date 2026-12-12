<?php

namespace App\Models;

use App\Services\Catalog;
use App\Services\PlanGate;
use App\Support\HtmlSanitizer;
use App\Support\RegistrationForm;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Event extends Model
{
    use HasUuids;

    /**
     * This event's normalized registration form, resolved at most once per
     * loaded instance. See registrationForm(), the only reader and writer.
     */
    protected ?RegistrationForm $registrationFormMemo = null;

    /**
     * Which status an event may move to next, keyed by where it is now.
     *
     * Skipping forward is allowed on purpose — a one-day tournament is closed
     * the moment it ends, and nobody wants to march it through every step. Two
     * moves go backwards: reopening registration, and reactivating a cancelled
     * event (see nextStatuses(), which is why `cancelled` reads empty here and
     * is not). `finished` is the only terminal status, because an ended event's
     * money is exempt from the withdrawal minimum (Wallet::minimumWaivedBalance())
     * and the organizer may have already drained it below that floor — there is no
     * undoing that.
     *
     * @var array<string, array<int, string>>
     */
    public const TRANSITIONS = [
        'draft' => ['open', 'cancelled'],
        'open' => ['registration_closed', 'ongoing', 'finished', 'cancelled'],
        'registration_closed' => ['open', 'ongoing', 'finished', 'cancelled'],
        'ongoing' => ['finished', 'cancelled'],
        'finished' => [],
        'cancelled' => [],
    ];

    /**
     * Where a cancelled event goes when nothing recorded where it came from.
     *
     * Not `draft`: a draft with nothing attached can be deleted, and deleting it
     * hands the plan credit back — a published event reaching `draft` would turn
     * one payment into unlimited events. Not `open` either: reopening
     * registration is a decision the organizer makes, not a side effect of
     * undoing a cancellation. The page goes back up, the door stays shut.
     */
    public const RESTORE_FALLBACK = 'registration_closed';

    /**
     * What the ticket checkout does with the buyer's phone number.
     *
     * One column read twice with two operators — `off` decides whether the
     * field is rendered at all, `required` decides whether an empty one is
     * refused — and that is the whole reason it is one column. Two booleans
     * ("ditanyakan" + "wajib") can spell a state that means nothing ("not
     * asked but mandatory") and would need a second rule to clamp it.
     *
     * The order is the reading order of the radio group; `optional` is the
     * default and is what every event did before the column existed.
     *
     * @var array<int, string>
     */
    public const TICKET_PHONE_MODES = ['off', 'optional', 'required'];

    /** Spelled once, read by both ticket doors and both resources. */
    public const TICKET_PHONE_DEFAULT = 'optional';

    protected $fillable = [
        'organization_id',
        'plan_id',
        'payment_method',
        // Per-event overrides of the three participant-paid platform margins;
        // null = inherit the platform rate. Written ONLY by
        // Admin\EventController::updateServiceFees() and read ONLY through
        // App\Support\ServiceFees — the organizer's own EventController never
        // accepts these (this is our margin, and the party who pays it is not
        // the party who should set it).
        'ticket_service_fee_amount',
        'registration_service_fee_amount',
        'race_entry_service_fee_amount',
        'name',
        'slug',
        'custom_domain',
        // The label half of a platform subdomain. `custom_domain` still carries
        // the full hostname — see the migration for why both are stored.
        'subdomain',
        'domain_verified_at',
        'domain_certified_at',
        'domain_error',
        'domain_attempted_at',
        'sport_type',
        'status',
        'status_before_cancel',
        'start_date',
        'end_date',
        'timezone',
        'registration_open',
        'registration_close',
        'location_name',
        'location_address',
        'courts',
        'description',
        'banner_url',
        'rules_config',
        // Bentuk nomor sertifikat yang diterbitkan event ini; null = default
        // platform. See App\Support\CertificateNumber.
        'certificate_number_format',
        // Apakah checkout tiket menanyakan No. HP pembeli, dan apakah wajib.
        // Dibaca HANYA lewat ticketPhoneMode().
        'ticket_buyer_phone',
        'registration_form',
    ];

    protected function casts(): array
    {
        return [
            'start_date' => 'date',
            'end_date' => 'date',
            'registration_open' => 'datetime',
            'registration_close' => 'datetime',
            'domain_verified_at' => 'datetime',
            'domain_certified_at' => 'datetime',
            'domain_attempted_at' => 'datetime',
            'courts' => 'array',
            'rules_config' => 'array',
            'registration_form' => 'array',
        ];
    }

    /**
     * The public "Tentang Event" copy, as rich text.
     *
     * > **Invariant: `events.description` only ever holds sanitised HTML.**
     * > That is what lets PublicEventResource ship it verbatim and the event
     * > page render it with dangerouslySetInnerHTML — the same contract
     * > `blog_posts.body` has, and for the same reason: sanitising on WRITE
     * > means every reader is safe without knowing this class exists.
     *
     * A mutator rather than a service, because the pattern that holds the blog
     * — one door the guard cannot be forgotten at — has no equivalent here:
     * EventController writes the column, so do DemoEventSeeder and
     * events:backfill-plan, and a fourth writer tomorrow would not fail
     * anywhere. The row saves, the page renders, and the only difference is
     * that one event now runs its organizer's script in every visitor's
     * browser. Attached to the attribute itself, it cannot be bypassed by any
     * of them.
     *
     * Blank in, null out: an editor emptied by the organizer emits `<p></p>`,
     * and two spellings of "no description" are two branches that will
     * disagree — the public page already decides on `ev.description` being
     * falsy. Same call as `help_text` on registration-form fields.
     */
    protected function description(): Attribute
    {
        return Attribute::set(fn (?string $value) => [
            'description' => self::cleanDescription($value),
        ]);
    }

    /**
     * One spelling of "inherit the platform default", and it is null.
     *
     * An emptied input posts `''`, not null, and the two are indistinguishable
     * on screen while behaving differently everywhere a reader asks "does this
     * event set its own format?". `CertificateNumber::formatFor()` already
     * trims before testing, so `''` would work today — and that is exactly the
     * kind of agreement that quietly breaks when a second reader appears.
     * Attached to the attribute rather than to the controller for the reason
     * written on `description` above: the column has several writers.
     */
    protected function certificateNumberFormat(): Attribute
    {
        return Attribute::set(function (?string $value) {
            $trimmed = $value === null ? null : trim($value);

            return ['certificate_number_format' => $trimmed === '' ? null : $trimmed];
        });
    }

    /**
     * Emptiness is asked of the TEXT, not of the markup: `<p></p>` is what an
     * emptied editor emits and it is 11 characters long. The tag check is what
     * keeps a description that is only a poster image — no caption — from being
     * thrown away as blank, which `strip_tags` alone would do.
     */
    private static function cleanDescription(?string $value): ?string
    {
        if ($value === null) {
            return null;
        }

        $clean = HtmlSanitizer::clean($value);

        $hasText = HtmlSanitizer::toText($clean) !== '';
        $hasMedia = (bool) preg_match('/<(img|hr)\b/i', $clean);

        return $hasText || $hasMedia ? $clean : null;
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(Organization::class);
    }

    /**
     * The plan this event runs on — bought once, for this event alone.
     *
     * A snapshot, not a lookup: it survives the plan order being refunded or
     * deleted, and buying a bigger plan later does not upgrade an event that
     * already exists. PlanGate reads entitlements from here and nowhere else.
     */
    public function plan(): BelongsTo
    {
        return $this->belongsTo(Plan::class);
    }

    /**
     * The competitions inside this event (U17, U19, Woman, …). Every event has
     * at least one; format, bracket config and fee live on each.
     */
    public function categories(): HasMany
    {
        return $this->hasMany(EventCategory::class)->orderBy('sort_order')->orderBy('created_at');
    }

    public function teams(): HasMany
    {
        return $this->hasMany(Team::class);
    }

    public function matches(): HasMany
    {
        return $this->hasMany(GameMatch::class);
    }

    /** Referees and match staff. Not on any team — see EventPersonnel. */
    public function personnel(): HasMany
    {
        return $this->hasMany(EventPersonnel::class)->orderBy('sort_order')->orderBy('created_at');
    }

    /**
     * Event operators — a slice of this event's organizer surface handed to
     * someone who holds no `organization_members` row. Independent of
     * `personnel()` above: see EventOperator's docblock.
     */
    public function operators(): HasMany
    {
        return $this->hasMany(EventOperator::class);
    }

    public function operatorInvites(): HasMany
    {
        return $this->hasMany(EventOperatorInvite::class);
    }

    public function idCards(): HasMany
    {
        return $this->hasMany(IdCard::class);
    }

    public function photos(): HasMany
    {
        return $this->hasMany(EventPhoto::class)->orderBy('sort_order')->orderBy('created_at');
    }

    public function sponsors(): HasMany
    {
        return $this->hasMany(EventSponsor::class)->orderBy('sort_order')->orderBy('created_at');
    }

    /**
     * The sale windows of a fun run: Early Bird, Pre Sale, Last Call.
     *
     * Ordered by when they start rather than by `sort_order`: the order they
     * run in is the order they are read in, and a drag-handle that disagreed
     * with the calendar would be a second answer to "which comes first".
     * `sort_order` is kept for the ties a same-day window can produce.
     *
     * Only a `scoring: 'none'` event has any of these. Empty everywhere else,
     * which is why nothing has to ask the sport before loading it.
     */
    public function racePeriods(): HasMany
    {
        return $this->hasMany(RacePeriod::class)->orderBy('starts_at')->orderBy('sort_order');
    }

    /** The categories a fun run sells entries in (Mahasiswa, Umum, 5K). */
    public function raceCategories(): HasMany
    {
        return $this->hasMany(RaceCategory::class)->orderBy('sort_order')->orderBy('created_at');
    }

    /** The runners. The fun run counterpart of both `teams` and `ticketOrders`. */
    public function raceEntries(): HasMany
    {
        return $this->hasMany(RaceEntry::class);
    }

    /**
     * Announcements the organizer has mailed to this event's participants.
     *
     * Cascades with the event, unlike `certificates` and `ticket_orders` whose
     * cascade EventController::destroy() exists to prevent: a sent letter has no
     * QR anybody holds and no record of who paid — it is a log of something the
     * organizer did, and a deletable draft event has none worth keeping.
     */
    public function broadcasts(): HasMany
    {
        return $this->hasMany(EventBroadcast::class);
    }

    /**
     * Discount codes a participant may type while registering for this event.
     *
     * Both rails read them — team registration fees and fun run entries — so
     * this is not gated on the sport. Deliberately unordered beyond the default:
     * the organizer's list is short and `latest()` is applied where it is shown.
     */
    public function discountCodes(): HasMany
    {
        return $this->hasMany(EventDiscountCode::class);
    }

    public function ticketCategories(): HasMany
    {
        return $this->hasMany(TicketCategory::class);
    }

    /**
     * The one answer to "does this checkout ask for a phone number?".
     *
     * > **Invarian: satu pembaca, dan ketiga keadaan dijawab olehnya.**
     * > Dipakai kedua pintu yang menerbitkan tiket (checkout publik dan box
     * > office) lewat `ResolvesBuyerPhone`, dan diterbitkan apa adanya oleh
     * > `EventResource`/`PublicEventResource` supaya form merender pertanyaan
     * > yang sama dengan yang server tegakkan. Klien **tidak pernah**
     * > menyusunnya sendiri dari kolom lain — itu bug `effective_payment_method`
     * > dalam bentuk lain, dan di sini bentuknya field yang tampil opsional
     * > lalu 422 saat submit.
     *
     * Nilai di luar katalog jatuh ke default alih-alih melempar: baris yang
     * ditulis sebelum sebuah keadaan baru dihapus tidak boleh mematikan
     * penjualan tiket (alasan yang sama dengan `ServiceFees::rateFor()` yang
     * mengembalikan tarif platform untuk audience di luar daftarnya).
     */
    public function ticketPhoneMode(): string
    {
        $mode = (string) ($this->ticket_buyer_phone ?? '');

        return in_array($mode, self::TICKET_PHONE_MODES, true)
            ? $mode
            : self::TICKET_PHONE_DEFAULT;
    }

    public function ticketOrders(): HasMany
    {
        return $this->hasMany(TicketOrder::class);
    }

    public function tickets(): HasMany
    {
        return $this->hasMany(Ticket::class);
    }

    /** Daily public page traffic. Written only by EventViewService. */
    public function viewDaily(): HasMany
    {
        return $this->hasMany(EventViewDaily::class);
    }

    /**
     * Every calendar day this event runs, inclusive, as `Y-m-d` strings.
     *
     * The single answer to "which days does this event have?" — ticket
     * categories validate their dates against it, a `pass` covers all of them,
     * and the buyer's day chips come from the same range (web/lib/match-dates
     * mirrors it). Both columns are plain `date` with no time component, so
     * this is calendar arithmetic and the event's timezone does not enter into
     * it; the only place a *clock* matters is deciding what "today" is at the
     * gate, which ScanController does in the event's own zone.
     *
     * An end date behind the start date is no range at all, so it answers the
     * start day alone rather than an empty list — same guard, same reason as
     * ScheduleService's `$availableDays`.
     *
     * @return list<string>
     */
    public function days(): array
    {
        if (! $this->start_date) {
            return [];
        }

        $start = $this->start_date->copy()->startOfDay();
        $end = $this->end_date && $this->end_date->greaterThanOrEqualTo($start)
            ? $this->end_date->copy()->startOfDay()
            : $start;

        $days = [];
        for ($day = $start; $day->lessThanOrEqualTo($end); $day->addDay()) {
            $days[] = $day->toDateString();
        }

        return $days;
    }

    /** Catalog entry for this event's sport (name, colour, scoring, stats). */
    public function sportDefinition(): ?array
    {
        return Catalog::sport($this->sport_type);
    }

    /**
     * This event's registration form, normalized once per loaded event.
     *
     * Memoized on the INSTANCE, which is the only lifetime that is safe to
     * memoize here — see the DisciplineService note on why a service-level memo
     * outlives the request that filled it. An Event object lives as long as the
     * response being built, and the column it reads cannot change inside one,
     * so a per-fixture caller cannot see a stale schema.
     *
     * It exists because MatchResource asks per row: a 158-fixture category would
     * otherwise re-clean the same six lists 316 times to print the same club
     * names.
     */
    public function registrationForm(): RegistrationForm
    {
        return $this->registrationFormMemo ??= RegistrationForm::forEvent($this);
    }

    public function isSetBased(): bool
    {
        return Catalog::isSetBased($this->sport_type);
    }

    /**
     * Statuses this event may move to from where it stands.
     *
     * @return array<int, string>
     */
    public function nextStatuses(): array
    {
        // Cancelling spends nothing that cannot be given back — no payout, no
        // refund, no notification, and the wallet reads the status live — so it
        // is the one terminal-looking status with a way out: back to exactly
        // where the event stood, and nowhere else. (`cancelled` does waive the
        // withdrawal minimum, but taking that back is harmless: the waiver is
        // recomputed per request, and what was already withdrawn stays spent.)
        if ($this->status === 'cancelled') {
            return [$this->restoreTarget()];
        }

        return self::TRANSITIONS[$this->status] ?? [];
    }

    /**
     * The status reactivating this event would restore.
     *
     * Read from the snapshot rather than chosen, so the restored status is one
     * the event genuinely held — that is what keeps a published event out of
     * `draft` without a second rule saying so.
     */
    public function restoreTarget(): string
    {
        return $this->status_before_cancel ?: self::RESTORE_FALLBACK;
    }

    /**
     * How far this event's custom domain has got: none | pending | active | failed.
     *
     * Derived, never stored. "Active" means a certificate exists and nginx is
     * serving it — a fact about files on disk that a status column starts lying
     * about the moment a cert is deleted or a renewal fails.
     *
     * `failed` is checked before `pending` so a domain that errored does not
     * read as merely waiting; clearing `domain_error` is what puts it back in
     * the queue (see DomainService::assign()).
     */
    public function domainStatus(): string
    {
        if (! $this->custom_domain) {
            return 'none';
        }

        if ($this->domain_certified_at) {
            return 'active';
        }

        return $this->domain_error ? 'failed' : 'pending';
    }

    /** Whether this event is reachable on its own hostname right now. */
    public function hasLiveDomain(): bool
    {
        return $this->domainStatus() === 'active';
    }

    /** Was the live hostname issued by us under floevent.id, or brought by the organizer? */
    public function usesPlatformSubdomain(): bool
    {
        return $this->subdomain !== null;
    }

    /**
     * Does this event present itself as its own site rather than as one entry in
     * ours?
     *
     * White label is DERIVED from the live domain, and that is the whole design:
     * there is no `white_label` column, so there is no second fact to drift. An
     * event is unlisted from the public catalogue and drops the "Didukung
     * flo-event" link exactly while its hostname is serving — and if the
     * certificate is revoked or the domain released, it reappears in the
     * catalogue instead of becoming unreachable from everywhere at once.
     *
     * Both halves read this one method: PublicEventController::index() excludes
     * these rows, and PublicEventResource publishes the flag the page branches
     * on. Recomposing it anywhere else is the `effective_payment_method` bug
     * again — two readers of one rule, disagreeing invisibly.
     */
    public function isWhiteLabel(): bool
    {
        return $this->hasLiveDomain();
    }

    public function canTransitionTo(string $status): bool
    {
        return in_array($status, $this->nextStatuses(), true);
    }

    public function isRegistrationOpen(): bool
    {
        if ($this->status !== 'open') {
            return false;
        }

        $now = now();

        return (! $this->registration_open || $this->registration_open->lte($now))
            && (! $this->registration_close || $this->registration_close->gte($now));
    }

    /**
     * Whether a visitor may sign a team up right now: the window above AND the
     * plan's `online_registration`.
     *
     * Both halves live here, in one method, for the reason PaymentRails::methodFor()
     * exists — PublicEventController::register() enforces the pair, and a second
     * reader that checked only the window is what put a live "Daftar" button on
     * an event whose plan refuses the form. It drifted invisibly: the button
     * worked, looked right, and 422'd on submit.
     *
     * Deliberately NOT a replacement for isRegistrationOpen(). The organizer's
     * own door (RegistrationController) is ungated by design — an event without
     * online registration still takes entries, typed by the organizer — and the
     * dashboard has to keep saying the window is open while this says the public
     * form is not.
     *
     * Reads the plan through the container like PublicEventResource does with
     * PaymentRails; PlanGate memoizes by plan id, so a page of events on one
     * plan costs one features query. Callers listing events should still
     * `->with('plan')` or the relation is lazy-loaded per row.
     *
     * The third half is the sport, and it is here for the same reason the plan
     * is: an Acara Umum has no registration form at all — no `event_categories`
     * and no `race_categories` — so an event in it would otherwise publish
     * `registration_is_open: true` off its window columns alone, and every
     * surface reading that flag would put up a "Daftar" button over a door that
     * does not exist. Asked through `Catalog::takesEntrants()` rather than
     * negating the ticket gate: they are three independent questions, and the
     * negation is what let the new value through everywhere else.
     */
    public function registrationIsPubliclyOpen(): bool
    {
        return Catalog::takesEntrants($this->sport_type)
            && $this->isRegistrationOpen()
            && app(PlanGate::class)->allows($this, 'online_registration');
    }
}
