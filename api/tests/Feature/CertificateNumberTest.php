<?php

namespace Tests\Feature;

use App\Models\Certificate;
use App\Models\CertificateTemplate;
use App\Models\Event;
use App\Models\Organization;
use App\Models\Team;
use App\Models\User;
use App\Services\CertificateService;
use App\Services\R2StorageService;
use App\Support\CertificateNumber;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * Certificate numbering: the event's own format, numbers typed by hand, and
 * correcting one after the fact.
 *
 * Every case compares two states, as the rest of this suite does. A build that
 * ignores the format entirely satisfies "a number was issued"; a build that
 * always takes the typed number satisfies "the typed number was used". What
 * makes either assertion mean something is the other half sitting beside it.
 */
class CertificateNumberTest extends TestCase
{
    use CreatesPlannedEvents, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('r2');

        // The template's artwork is fetched over HTTP before the first render.
        // Faked to nothing rather than to an image: what is under test is the
        // number, and `backgroundDataUri()` already returns null for bytes it
        // cannot read — a certificate with no background still renders.
        Http::fake(['*' => Http::response('', 404)]);

        // CertificateService::store() parks the PDF through R2StorageService,
        // which drives the S3 client directly instead of going through Storage —
        // tests/bootstrap.php blanks the credentials, so the real call throws.
        // This stand-in writes to the faked disk the service READS through
        // (CertificateService::storage()), which is what lets the renumber test
        // compare the stored bytes before and after. The pattern itself is
        // TemplateCustomFieldsTest's; the write is the part added here.
        $this->instance(R2StorageService::class, new class extends R2StorageService
        {
            public function __construct() {}

            public function put(string $key, string $contents, ?string $contentType = null, bool $immutable = false): void
            {
                Storage::disk('r2')->put($key, $contents);
            }
        });
    }

    private function template(Organization $org): CertificateTemplate
    {
        return $org->certificateTemplates()->create([
            'name' => 'Piagam',
            'background_url' => 'https://example.test/bg.png',
            'orientation' => 'landscape',
            'fields' => [
                ['key' => 'recipient_name', 'x' => 50, 'y' => 40, 'size' => 24],
                ['key' => 'certificate_number', 'x' => 50, 'y' => 80, 'size' => 10],
            ],
        ]);
    }

    private function approvedTeam(Event $event, string $name): Team
    {
        $category = $event->categories()->create([
            'name' => 'Umum',
            'slug' => 'umum-'.uniqid(),
            'tournament_format' => 'league',
            'participant_type' => 'team',
            'registration_fee' => 0,
        ]);

        return $event->teams()->create([
            'category_id' => $category->id,
            'name' => $name,
            'status' => 'approved',
        ]);
    }

    private function certificateRow(Organization $org, Event $event, string $number): Certificate
    {
        return Certificate::create([
            'organization_id' => $org->id,
            'event_id' => $event->id,
            'certificate_number' => $number,
            'recipient_type' => 'player',
            'recipient_id' => (string) Str::uuid(),
            'recipient_name' => 'Ahmad Fauzi',
            'award_title' => 'Juara 1',
            'issued_at' => now(),
        ]);
    }

    // ---- the format ----

    /**
     * The event's own format is what prints, and an event that sets none keeps
     * the platform shape it had before this column existed.
     *
     * Both halves in one test on purpose: a build that never reads the column
     * passes the second assertion alone, and a build that lost the default
     * passes the first.
     */
    public function test_an_events_format_is_used_and_an_event_without_one_keeps_the_default(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);

        $custom = $this->eventOn($org, null, [
            'certificate_number_format' => '{SEQ:3}/JUARA/{MONTH_ROMAN}/{YYYY}',
        ]);
        $plain = $this->eventOn($org);

        /** @var CertificateService $service */
        $service = app(CertificateService::class);

        $this->assertMatchesRegularExpression(
            '#^\d{3}/JUARA/[IVX]+/\d{4}$#',
            $service->nextNumber($custom),
        );

        $this->assertMatchesRegularExpression(
            '/^CERT-\d{4}-\d{2}-\d{4}$/',
            $service->nextNumber($plain),
        );
    }

    /**
     * The sequence restarts on whatever the format's literals say, because those
     * literals ARE the series — there is no stored counter to keep in step.
     *
     * Compared against a second event whose format shares nothing: a build that
     * keyed the sequence on the whole table would have the second event start at
     * 2, and a build that keyed it on the event id would start both at 1 no
     * matter what the formats say.
     */
    public function test_the_sequence_is_derived_per_series_not_per_table(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);

        $a = $this->eventOn($org, null, ['certificate_number_format' => 'LIGA-{SEQ:3}']);
        $b = $this->eventOn($org, null, ['certificate_number_format' => 'CUP-{SEQ:3}']);

        /** @var CertificateService $service */
        $service = app(CertificateService::class);

        $this->certificateRow($org, $a, $service->nextNumber($a));

        // Same series continues; a different series starts over.
        $this->assertSame('LIGA-002', $service->nextNumber($a));
        $this->assertSame('CUP-001', $service->nextNumber($b));
    }

    /**
     * `{AWARD}` in the format puts each award on its own sequence, and that
     * falls out of the literals rather than from a rule about awards.
     */
    public function test_award_in_the_format_gives_each_award_its_own_sequence(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);

        $event = $this->eventOn($org, null, ['certificate_number_format' => '{SEQ:3}/{AWARD}']);

        /** @var CertificateService $service */
        $service = app(CertificateService::class);

        $first = $service->nextNumber($event, 'Juara 1');
        $this->assertSame('001/JUARA-1', $first);

        $this->certificateRow($org, $event, $first);

        $this->assertSame('002/JUARA-1', $service->nextNumber($event, 'Juara 1'));
        $this->assertSame('001/PESERTA', $service->nextNumber($event, 'Peserta'));
    }

    /**
     * A stored number that does not belong to the series is not read as one.
     *
     * The LIKE pattern is a cheap net, so a hand-typed oddity can be caught by
     * it; `sequenceIn()` is what refuses it. Without that refusal one odd row
     * sends the whole series off to a random number — and the number it lands on
     * is whatever digits happened to sit in the middle.
     */
    public function test_a_number_outside_the_series_does_not_move_the_sequence(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);

        $event = $this->eventOn($org, null, ['certificate_number_format' => 'LIGA-{SEQ:3}']);

        // Matches `LIGA-%` but its middle is not digits.
        $this->certificateRow($org, $event, 'LIGA-KHUSUS-REKTOR');

        /** @var CertificateService $service */
        $service = app(CertificateService::class);

        $this->assertSame('LIGA-001', $service->nextNumber($event));
    }

    /**
     * A format whose literals contain a SQL wildcard only matches its own
     * series.
     *
     * `_` is a single-character wildcard in LIKE, so an unescaped pattern
     * matches a neighbouring series and continues the sequence from a number
     * that is not its own. Compared against the series that really does carry
     * 007 — a build that escapes correctly answers 001 here and 008 there.
     */
    public function test_like_wildcards_in_the_format_are_escaped(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);

        $under = $this->eventOn($org, null, ['certificate_number_format' => 'A_B-{SEQ:3}']);
        $other = $this->eventOn($org, null, ['certificate_number_format' => 'AXB-{SEQ:3}']);

        $this->certificateRow($org, $other, 'AXB-007');

        /** @var CertificateService $service */
        $service = app(CertificateService::class);

        $this->assertSame('A_B-001', $service->nextNumber($under));
        $this->assertSame('AXB-008', $service->nextNumber($other));
    }

    // ---- validating the format ----

    public function test_a_format_without_a_sequence_token_is_refused(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        // Without {SEQ} every certificate would carry the same number: the
        // first insert succeeds and the second dies on the unique index,
        // halfway through a batch.
        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/events/{$event->id}", [
                'certificate_number_format' => 'SERT/{YYYY}',
            ])
            ->assertStatus(422)
            ->assertJsonPath('errors.certificate_number_format.0', fn ($m) => str_contains($m, '{SEQ}'));

        // The accepted half beside it: a build that refuses every format passes
        // the assertion above on its own.
        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/events/{$event->id}", [
                'certificate_number_format' => 'SERT/{YYYY}/{SEQ:3}',
            ])
            ->assertOk();

        $this->assertSame('SERT/{YYYY}/{SEQ:3}', $event->fresh()->certificate_number_format);
    }

    public function test_an_unknown_token_is_refused_and_named(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/events/{$event->id}", [
                'certificate_number_format' => '{TAHUN}/{SEQ:3}',
            ])
            ->assertStatus(422)
            ->assertJsonPath(
                'errors.certificate_number_format.0',
                fn ($m) => str_contains($m, '{TAHUN}'),
            );
    }

    /**
     * Emptying the field stores null, not `''`.
     *
     * Two spellings of "inherit the platform default" are two branches that will
     * disagree, which is why the model's mutator collapses them. Compared
     * against the saved format it replaces, so a build that ignores the field on
     * update passes nothing here.
     */
    public function test_clearing_the_format_stores_null(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org, null, ['certificate_number_format' => 'LIGA-{SEQ:3}']);

        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/events/{$event->id}", [
                'certificate_number_format' => '',
            ])
            ->assertOk();

        $this->assertNull($event->fresh()->certificate_number_format);
    }

    /**
     * A token guessed in Indonesian is refused, and `{SEQ}` is named for it.
     *
     * `sertifku-{no urut}` is the shape an organizer writes before being
     * told the grammar — and the braces mean the regex sees `{no` as nothing at
     * all, so the refusal has to come from the missing-sequence rule and still
     * say where the number goes. Both halves asserted: a message that only
     * lists nine token names leaves them matching their own words against it.
     */
    public function test_a_sequence_token_guessed_in_words_is_refused_with_a_pointer(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/events/{$event->id}", [
                'certificate_number_format' => 'sertifku-{no urut}',
            ])
            ->assertStatus(422)
            ->assertJsonPath(
                'errors.certificate_number_format.0',
                fn ($m) => str_contains($m, '{SEQ}'),
            );

        // The shape it should have been, accepted beside it — a build that
        // refuses every brace passes the assertion above on its own.
        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/events/{$event->id}", [
                'certificate_number_format' => 'sertifku-{SEQ}',
            ])
            ->assertOk();

        /** @var CertificateService $service */
        $service = app(CertificateService::class);

        $this->assertSame('sertifku-0001', $service->nextNumber($event->fresh()));
    }

    /**
     * Two sequences in one format are refused.
     *
     * `parse()` splits on the FIRST `{SEQ}`, so a second one rides along in the
     * literals — and `renderLiterals()` leaves tokens it does not know alone,
     * which means the issued number really would read `sertif-0001-{SEQ}`,
     * braces and all, on the document and in its verify URL. Neither
     * `unknownTokens()` (SEQ is catalogued) nor `isPrintable()` (braces are
     * allowed) can see it, so this rule is the only thing standing in front of
     * it. The one-sequence format beside it is what makes the assertion mean
     * something.
     */
    public function test_two_sequences_in_one_format_are_refused(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/events/{$event->id}", [
                'certificate_number_format' => 'sertif-{SEQ}-{SEQ:2}',
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors('certificate_number_format');

        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/events/{$event->id}", [
                'certificate_number_format' => 'sertif-{SEQ}',
            ])
            ->assertOk();
    }

    /**
     * A FORMAT typed into a recipient's number box is refused by saying so.
     *
     * This is the mistake the field invites: the format lives on the event's
     * settings page, so `sertifku-{SEQ}` gets typed here instead — and
     * on two recipients it is two identical strings, so the organizer was told
     * their number was a duplicate. True, and no help at all in working out
     * that this box never expands anything. Asserted on the MESSAGE, because a
     * build that only answers 422 answers the duplicate one too.
     */
    public function test_a_format_typed_into_a_recipients_number_is_refused_with_a_pointer(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $a = $this->approvedTeam($event, 'SMP 1 Barunawati');
        $b = $this->approvedTeam($event, 'SMP Al Chasanah');

        $response = $this->actingAs($user, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events/{$event->id}/certificates", [
                'certificate_template_id' => $this->template($org)->id,
                'award_title' => 'Peserta',
                'recipients' => [
                    ['type' => 'team', 'id' => $a->id, 'number' => 'sertifku-{SEQ}'],
                    ['type' => 'team', 'id' => $b->id, 'number' => 'sertifku-{SEQ}'],
                ],
            ])
            ->assertStatus(422);

        // The whole bag, because the key is the literal string
        // `recipients.0.number` — `json('errors.recipients.0.number')` would
        // walk it as a nested path and find nothing.
        $errors = $response->json('errors');

        $this->assertStringContainsString(
            'tab Pengaturan',
            $errors['recipients.0.number'][0] ?? '',
        );

        $this->assertSame(0, Certificate::where('event_id', $event->id)->count());
    }

    /**
     * An omitted `format` previews what the event actually issues; a blank one
     * previews the platform default.
     *
     * Two callers, two meanings, told apart by the key's presence — and
     * collapsing them breaks one: read as "saved", a box somebody just cleared
     * would keep previewing the format it replaced; read as "default", the
     * issue page would promise platform numbering to every event that
     * configured its own. Both halves here, because either reading alone
     * satisfies one of them.
     */
    public function test_an_omitted_format_previews_the_events_own_while_a_blank_one_previews_the_default(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org, null, ['certificate_number_format' => 'LIGA-{SEQ:3}']);

        $this->actingAs($user, 'api')
            ->postJson(
                "/api/v1/organizations/{$org->id}/events/{$event->id}/certificate-number-preview",
                [],
            )
            ->assertOk()
            ->assertJsonPath('data.samples.0', 'LIGA-001');

        $this->actingAs($user, 'api')
            ->postJson(
                "/api/v1/organizations/{$org->id}/events/{$event->id}/certificate-number-preview",
                ['format' => ''],
            )
            ->assertOk()
            ->assertJsonPath(
                'data.samples.0',
                fn ($s) => (bool) preg_match('/^CERT-\d{4}-\d{2}-0001$/', $s),
            );
    }

    /**
     * The preview reports the sequence token as WRITTEN.
     *
     * The width control shows this rather than a value of its own, and the
     * reason is a bug that shipped: holding its own default, the dropdown went
     * on reading "empat angka" above a format spelled `{SEQ:3}` — two answers
     * to one question, with the wrong one on screen. Compared against the bare
     * spelling beside it, because echoing a constant satisfies either case on
     * its own.
     */
    public function test_the_preview_reports_the_sequence_token_as_written(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $ask = fn (string $format) => $this->actingAs($user, 'api')
            ->postJson(
                "/api/v1/organizations/{$org->id}/events/{$event->id}/certificate-number-preview",
                ['format' => $format],
            )
            ->assertOk();

        $this->assertSame('{SEQ:3}', $ask('mantapu-{YYYY}-{MM}-{SEQ:3}')->json('data.sequence_token'));
        $this->assertSame('{SEQ}', $ask('mantapu-{SEQ}')->json('data.sequence_token'));

        // Null, not "{SEQ}": a format with no sequence has no width to show,
        // and a token invented here would have the control claim one is
        // installed while the samples repeat the same number three times.
        $this->assertNull($ask('mantapu-{YYYY}')->json('data.sequence_token'));
    }

    /**
     * The preview answers BOTH modes at once.
     *
     * The form puts "otomatis dari sistem" and "format sendiri" side by side,
     * each with a real number under it, so the platform scheme has to be
     * resolved whether or not it is the one in use. Compared against the custom
     * samples in the same response: a build that echoes one list into both
     * fields passes any assertion about either on its own.
     */
    public function test_the_preview_carries_the_platform_default_alongside_the_custom_format(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $response = $this->actingAs($user, 'api')
            ->postJson(
                "/api/v1/organizations/{$org->id}/events/{$event->id}/certificate-number-preview",
                ['format' => 'sertifku-{SEQ}'],
            )
            ->assertOk();

        $this->assertSame('sertifku-0001', $response->json('data.samples.0'));
        $this->assertMatchesRegularExpression(
            '/^CERT-\d{4}-\d{2}-0001$/',
            $response->json('data.default_samples.0'),
        );
        $this->assertSame(
            config('certificate.number_format'),
            $response->json('data.default_format'),
        );
    }

    /** The preview is the server's answer, so the form cannot promise a shape the API refuses. */
    public function test_the_preview_shows_three_consecutive_numbers(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $response = $this->actingAs($user, 'api')
            ->postJson(
                "/api/v1/organizations/{$org->id}/events/{$event->id}/certificate-number-preview",
                ['format' => '{SEQ:3}/JUARA/{MONTH_ROMAN}/{YYYY}', 'award_title' => 'Juara 1'],
            )
            ->assertOk();

        $samples = $response->json('data.samples');

        $this->assertCount(3, $samples);
        $this->assertTrue($response->json('data.has_sequence'));
        $this->assertSame([], $response->json('data.unknown_tokens'));
        // Three in a row, so a format missing {SEQ} cannot look fine here.
        $this->assertNotSame($samples[0], $samples[1]);
    }

    // ---- hand-typed numbers ----

    /**
     * A recipient carrying a number keeps it; the one beside it is minted from
     * the format.
     *
     * One batch, both branches: a build that always auto-numbers and a build
     * that demands a number for everybody each pass half of this on their own.
     */
    public function test_a_typed_number_is_used_verbatim_while_a_blank_one_is_minted(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org, null, ['certificate_number_format' => 'LIGA-{SEQ:3}']);

        $winner = $this->approvedTeam($event, 'Garuda FC');
        $runnerUp = $this->approvedTeam($event, 'Rajawali FC');

        $this->actingAs($user, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events/{$event->id}/certificates", [
                'certificate_template_id' => $this->template($org)->id,
                'award_title' => 'Juara 1',
                'recipients' => [
                    ['type' => 'team', 'id' => $winner->id, 'number' => '001/KHUSUS/XII/2026'],
                    ['type' => 'team', 'id' => $runnerUp->id],
                ],
            ])
            ->assertStatus(201);

        $this->assertSame(
            '001/KHUSUS/XII/2026',
            Certificate::where('recipient_id', $winner->id)->value('certificate_number'),
        );
        $this->assertSame(
            'LIGA-001',
            Certificate::where('recipient_id', $runnerUp->id)->value('certificate_number'),
        );
    }

    /**
     * A batch of auto-numbered recipients is not read as duplicates of each
     * other.
     *
     * `distinct` protects the hand-typed number, and the normal case arrives
     * from the form as two hundred empty strings — so without the trim in
     * prepareForValidation() the rule would reject exactly the case it is not
     * about. The `distinct` half is asserted below.
     */
    public function test_many_blank_numbers_are_not_duplicates(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $a = $this->approvedTeam($event, 'A FC');
        $b = $this->approvedTeam($event, 'B FC');

        $this->actingAs($user, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events/{$event->id}/certificates", [
                'certificate_template_id' => $this->template($org)->id,
                'award_title' => 'Peserta',
                'recipients' => [
                    ['type' => 'team', 'id' => $a->id, 'number' => ''],
                    ['type' => 'team', 'id' => $b->id, 'number' => '   '],
                ],
            ])
            ->assertStatus(201);

        $this->assertSame(2, Certificate::where('event_id', $event->id)->count());
    }

    /**
     * Two identical numbers inside ONE payload are refused, and nothing is
     * issued.
     *
     * `unique` only sees rows that already exist, so both pass it and the second
     * insert then hits the index with the first half of the batch already
     * written. The count is what proves nothing was issued — a 422 on its own
     * stays green in a build that wrote the first row before failing.
     */
    public function test_two_identical_numbers_in_one_payload_are_refused(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $a = $this->approvedTeam($event, 'A FC');
        $b = $this->approvedTeam($event, 'B FC');

        $this->actingAs($user, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events/{$event->id}/certificates", [
                'certificate_template_id' => $this->template($org)->id,
                'award_title' => 'Peserta',
                'recipients' => [
                    ['type' => 'team', 'id' => $a->id, 'number' => 'DUP-001'],
                    ['type' => 'team', 'id' => $b->id, 'number' => 'DUP-001'],
                ],
            ])
            ->assertStatus(422);

        $this->assertSame(0, Certificate::where('event_id', $event->id)->count());
    }

    /** A number already on another row is refused as a field error, not a 500. */
    public function test_a_number_already_issued_is_refused(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $this->certificateRow($org, $event, 'TAKEN-001');

        $team = $this->approvedTeam($event, 'A FC');

        $this->actingAs($user, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events/{$event->id}/certificates", [
                'certificate_template_id' => $this->template($org)->id,
                'award_title' => 'Peserta',
                'recipients' => [['type' => 'team', 'id' => $team->id, 'number' => 'TAKEN-001']],
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors('recipients.0.number');
    }

    /**
     * A number with a space or a URL-breaking character is refused; a slash is
     * accepted.
     *
     * Both halves, because the number is a URL segment and a filename: a build
     * that refuses everything and a build that accepts everything each pass one
     * assertion here. The slash is the shape being asked for
     * (`001/JUARA/XII/2026`) and is why the verify routes are catch-all.
     */
    public function test_a_number_may_contain_slashes_but_not_spaces(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $a = $this->approvedTeam($event, 'A FC');

        $this->actingAs($user, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events/{$event->id}/certificates", [
                'certificate_template_id' => $this->template($org)->id,
                'award_title' => 'Peserta',
                'recipients' => [['type' => 'team', 'id' => $a->id, 'number' => '001 JUARA']],
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors('recipients.0.number');

        $this->actingAs($user, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events/{$event->id}/certificates", [
                'certificate_template_id' => $this->template($org)->id,
                'award_title' => 'Peserta',
                'recipients' => [['type' => 'team', 'id' => $a->id, 'number' => '001/JUARA/XII/2026']],
            ])
            ->assertStatus(201);
    }

    // ---- correcting one ----

    /**
     * Renumbering writes the column AND re-renders the PDF.
     *
     * The re-render is the whole point: the number is printed on the document
     * and encoded in its QR, so a build that only writes the column leaves the
     * paper in somebody's hand disagreeing with the record that is meant to
     * prove it. Compared by the stored bytes, because the key is derived from
     * the row id and does not change.
     */
    public function test_renumbering_rewrites_the_pdf(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);
        $template = $this->template($org);

        $team = $this->approvedTeam($event, 'Garuda FC');

        $this->actingAs($user, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events/{$event->id}/certificates", [
                'certificate_template_id' => $template->id,
                'award_title' => 'Juara 1',
                'recipients' => [['type' => 'team', 'id' => $team->id]],
            ])
            ->assertStatus(201);

        $certificate = Certificate::where('event_id', $event->id)->firstOrFail();
        $before = Storage::disk('r2')->get($certificate->pdf_key);

        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/certificates/{$certificate->id}", [
                'certificate_number' => '001/JUARA/XII/2026',
            ])
            ->assertOk();

        $certificate->refresh();

        $this->assertSame('001/JUARA/XII/2026', $certificate->certificate_number);
        // Asserted against the earlier bytes rather than for a marker inside
        // them: dompdf output is a compressed stream, so "the new number is in
        // there" cannot be read off it — but "this is not the document it was"
        // can, and that is the half a column-only build fails.
        $this->assertNotSame($before, Storage::disk('r2')->get($certificate->pdf_key));
    }

    /** A number already held by another certificate is refused on this door too. */
    public function test_renumbering_to_a_taken_number_is_refused(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $mine = $this->certificateRow($org, $event, 'A-001');
        $this->certificateRow($org, $event, 'A-002');

        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/certificates/{$mine->id}", [
                'certificate_number' => 'A-002',
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors('certificate_number');

        $this->assertSame('A-001', $mine->fresh()->certificate_number);
    }

    /** Saving a certificate's own number back is not a collision with itself. */
    public function test_renumbering_to_the_same_number_is_accepted(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $certificate = $this->certificateRow($org, $event, 'A-001');

        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/certificates/{$certificate->id}", [
                'certificate_number' => 'A-001',
            ])
            ->assertOk();
    }

    /**
     * Only the number is reachable through this door.
     *
     * `$model->update($data)` swallows anything in `$fillable`, so a request
     * that loosened would write the snapshot columns without error — and those
     * snapshots exist precisely to keep saying what the PDF says. The whole row
     * is compared, because asserting "the number changed" passes in a build
     * that wrote the rest too.
     */
    public function test_renumbering_cannot_reach_the_snapshot_columns(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $certificate = $this->certificateRow($org, $event, 'A-001');

        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/certificates/{$certificate->id}", [
                'certificate_number' => 'A-009',
                'recipient_name' => 'Orang Lain',
                'award_title' => 'Juara 2',
                'recipient_email' => 'lain@example.test',
                'issued_at' => '2000-01-01 00:00:00',
            ])
            ->assertOk();

        $certificate->refresh();

        $this->assertSame('A-009', $certificate->certificate_number);
        $this->assertSame('Ahmad Fauzi', $certificate->recipient_name);
        $this->assertSame('Juara 1', $certificate->award_title);
        $this->assertNull($certificate->recipient_email);
        $this->assertNotSame('2000-01-01', $certificate->issued_at->toDateString());
    }

    // ---- verification ----

    /**
     * A number containing slashes verifies, which is what the catch-all route
     * is for.
     *
     * Compared against the dash-separated shape beside it: a build with a plain
     * `{number}` segment answers the second and 404s the first — on the one
     * surface whose entire job is to prove the document is real.
     */
    public function test_a_number_with_slashes_can_be_verified(): void
    {
        $user = User::factory()->create();
        $org = $this->orgFor($user);
        $event = $this->eventOn($org);

        $this->certificateRow($org, $event, '001/JUARA/XII/2026');
        $this->certificateRow($org, $event, 'CERT-2026-12-0001');

        $this->getJson('/api/v1/public/certificates/001/JUARA/XII/2026')
            ->assertOk()
            ->assertJsonPath('data.certificate_number', '001/JUARA/XII/2026');

        $this->getJson('/api/v1/public/certificates/CERT-2026-12-0001')
            ->assertOk()
            ->assertJsonPath('data.certificate_number', 'CERT-2026-12-0001');
    }

    // ---- the support class ----

    /** A format with no `{SEQ}` still parses, so the preview can show what is wrong. */
    public function test_parse_tolerates_a_format_without_a_sequence(): void
    {
        $series = CertificateNumber::parse('SERT/{YYYY}');

        // Appended rather than thrown: parse() also serves the preview, over
        // text somebody is in the middle of typing.
        $this->assertStringStartsWith('SERT/', $series->format(1));
        $this->assertFalse(CertificateNumber::hasSequence('SERT/{YYYY}'));
    }

    public function test_unknown_tokens_are_reported(): void
    {
        $this->assertSame(['TAHUN'], CertificateNumber::unknownTokens('{TAHUN}-{SEQ:3}'));
        $this->assertSame([], CertificateNumber::unknownTokens('{YYYY}-{SEQ:3}'));
    }
}
