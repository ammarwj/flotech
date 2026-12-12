<?php

namespace Tests\Feature;

use App\Jobs\SendBroadcastEmailJob;
use App\Mail\EventBroadcastMail;
use App\Models\Event;
use App\Models\EventBroadcast;
use App\Models\EventBroadcastRecipient;
use App\Models\Organization;
use App\Models\TicketCategory;
use App\Models\TicketOrder;
use App\Models\User;
use App\Services\TicketService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * Broadcast email to an event's participants.
 *
 * Nearly every assertion here COMPARES, because this feature's failure mode is
 * silence: an audience that resolves to the wrong set still reports a clean
 * success, and an announcement that reached nobody looks exactly like one that
 * went out fine. "Paid buyers were found" passes just as well in a build that
 * mails everybody.
 */
class EventBroadcastTest extends TestCase
{
    use CreatesPlannedEvents, RefreshDatabase;

    private User $owner;

    private Organization $org;

    protected function setUp(): void
    {
        parent::setUp();

        $this->owner = User::factory()->create();
        $this->org = $this->orgFor($this->owner);
    }

    // ---- who the audiences resolve to ----

    /**
     * > **Invariant: paid and unpaid are different sets, and the dead rows are
     * > in neither.** Compared in one test: asserting "2 pembeli lunas" alone
     * > passes in a build that returns every order to both rails, and asserting
     * > the unpaid arm alone passes in a build that never filters at all.
     */
    public function test_paid_and_unpaid_ticket_rails_are_different_sets(): void
    {
        $event = $this->eventOn($this->org);
        $category = $this->ticketCategory($event);

        $this->order($category, 'Budi Lunas', 'paid');
        $this->order($category, 'Siti Lunas', 'paid');
        $this->order($category, 'Agus Nunggu', 'pending');
        // Released its seat long ago; a reminder to pay for it would be worse
        // than silence.
        $this->order($category, 'Dedi Batal', 'cancelled');
        $this->order($category, 'Eka Hangus', 'expired');

        $paid = $this->preview($event, ['ticket_buyers_paid']);
        $unpaid = $this->preview($event, ['ticket_buyers_unpaid']);

        $this->assertSame(2, $paid['recipients']);
        $this->assertSame(1, $unpaid['recipients']);
    }

    /**
     * > **Invariant: two axes on `teams`, and the dead one wins.** A team the
     * > organizer rejected is not a participant, however settled its invoice is
     * > — production holds 129 rows exactly like the second one here. Compared
     * > against a live paid team, because asserting only that the live team is
     * > reachable passes in a build that reads the money column alone.
     */
    public function test_rejected_and_withdrawn_teams_are_excluded_even_when_paid(): void
    {
        $event = $this->eventOn($this->org);

        $this->team($event, 'Garuda', 'approved', 'paid', 'garuda@test.com');
        $this->team($event, 'Rajawali', 'rejected', 'paid', 'rajawali@test.com');
        $this->team($event, 'Elang', 'withdrawn', 'paid', 'elang@test.com');

        $preview = $this->preview($event, ['teams_paid']);

        $this->assertSame(1, $preview['recipients']);
        $this->assertSame(0, $preview['skipped_no_email']);
    }

    /**
     * > **Invariant: a team with no manager account is reported, not dropped.**
     * > `teams` has no email column, so an entry the organizer typed in
     * > themselves cannot be written to at all. Compared against a reachable
     * > team in the same breath: asserting "1 penerima" alone passes in a build
     * > that silently forgets the other one, which is this feature's worst
     * > failure — an organizer who believes the letter reached every team.
     */
    public function test_teams_without_a_manager_account_are_counted_as_skipped(): void
    {
        $event = $this->eventOn($this->org);

        $this->team($event, 'Punya Akun', 'approved', 'paid', 'manajer@test.com');
        $this->team($event, 'Entri Offline', 'approved', 'paid', null);

        $preview = $this->preview($event, ['teams_paid']);

        $this->assertSame(1, $preview['recipients']);
        $this->assertSame(1, $preview['skipped_no_email']);
    }

    /**
     * One person on two rails is one letter.
     *
     * The unique index is the real guarantee, but the count the organizer reads
     * before pressing send has to agree with it — a confirm dialog quoting 2
     * over a send that posts 1 is the `effective_payment_method` bug again.
     */
    public function test_an_address_on_two_rails_is_one_recipient(): void
    {
        $event = $this->eventOn($this->org);
        $category = $this->ticketCategory($event);

        $this->order($category, 'Dua Peran', 'paid', 'dua@test.com');
        $this->team($event, 'Dua Peran FC', 'approved', 'paid', 'dua@test.com');

        $preview = $this->preview($event, ['ticket_buyers_paid', 'teams_paid']);

        $this->assertSame(1, $preview['recipients']);
        // And the per-rail breakdown explains the total rather than contradicting
        // it: the second rail contributed nobody new.
        $this->assertSame([1, 0], array_column($preview['audiences'], 'count'));
    }

    /**
     * Case is not a second person. Postgres' unique index is case-sensitive
     * while mailboxes are not, so without the normalisation these two would be
     * two rows and the buyer would get the letter twice.
     */
    public function test_addresses_differing_only_in_case_are_one_recipient(): void
    {
        $event = $this->eventOn($this->org);
        $category = $this->ticketCategory($event);

        $this->order($category, 'Huruf Besar', 'paid', 'Budi@Test.com');
        $this->team($event, 'Huruf Kecil FC', 'approved', 'paid', 'budi@test.com');

        $this->assertSame(1, $this->preview($event, ['ticket_buyers_paid', 'teams_paid'])['recipients']);
    }

    /**
     * > **Invariant: the audiences offered follow the kind of event.** Compared
     * > across all three in one test: a tournament has no runners, a fun run has
     * > no spectator gate, and an Acara Umum has neither teams nor runners.
     * > Asserting one event's list alone passes in a build that offers all six
     * > to everybody — and a checkbox reading "0 penerima" cannot tell "nobody
     * > yet" from "never here".
     */
    public function test_audiences_offered_follow_the_event_kind(): void
    {
        $competition = $this->eventOn($this->org, null, ['sport_type' => 'football']);
        $race = $this->eventOn($this->org, null, ['sport_type' => 'fun_run']);
        $general = $this->eventOn($this->org, null, ['sport_type' => 'general_event']);

        $this->assertSame([
            'ticket_buyers_paid', 'ticket_buyers_unpaid', 'teams_paid', 'teams_unpaid',
        ], $this->audienceKeys($competition));

        $this->assertSame(['runners_paid', 'runners_unpaid'], $this->audienceKeys($race));

        $this->assertSame(['ticket_buyers_paid', 'ticket_buyers_unpaid'], $this->audienceKeys($general));
    }

    // ---- sending ----

    /**
     * > **Invariant: recipients are a snapshot, and one job carries one
     * > letter.** The rows are written in the same transaction as the broadcast,
     * > so a team paying its invoice a minute later cannot change who this
     * > letter went to.
     */
    public function test_sending_snapshots_the_recipients_and_queues_one_job_each(): void
    {
        Queue::fake();

        $event = $this->eventOn($this->org);
        $category = $this->ticketCategory($event);
        $this->order($category, 'Satu', 'paid');
        $this->order($category, 'Dua', 'paid');

        $this->actingAs($this->owner, 'api')
            ->postJson($this->url($event), [
                'subject' => 'Technical meeting',
                'body' => '<p>Sabtu pukul 09.00.</p>',
                'audiences' => ['ticket_buyers_paid'],
            ])
            ->assertCreated()
            ->assertJsonPath('data.recipients_total', 2)
            ->assertJsonPath('data.pending_count', 2);

        $this->assertDatabaseCount('event_broadcast_recipients', 2);
        Queue::assertPushed(SendBroadcastEmailJob::class, 2);
    }

    /**
     * The two columns this feature reads off `users`, asserted on their VALUES.
     *
     * Both were first written as `name`, which `users` does not have — the
     * column is `full_name`. Nothing caught it: sqlite does not reject an
     * unknown column in an eager-load select, so the suite stayed green while
     * Postgres answered 42703 the moment an organizer opened the page. So the
     * guard cannot be "the request succeeded"; it has to read the strings back.
     *
     * `contact_name` is left null on purpose — the fallback to the account
     * holder is the only path that touches `users.full_name` at all, and every
     * other test in this file sets a contact and short-circuits past it.
     */
    public function test_the_author_and_the_manager_fallback_name_are_read_from_users(): void
    {
        $event = $this->eventOn($this->org);
        $manager = User::factory()->create([
            'email' => 'manajer@test.com',
            'full_name' => 'Budi Santoso',
        ]);

        $event->teams()->create([
            'category_id' => $event->categories()->create([
                'name' => 'Umum',
                'slug' => 'umum',
                'tournament_format' => 'league',
                'registration_fee' => 0,
                'sort_order' => 0,
            ])->id,
            'name' => 'PB Uncrown',
            'contact_name' => null,
            'contact_phone' => '08120000000',
            'status' => 'approved',
            'payment_status' => 'paid',
            'manager_user_id' => $manager->id,
        ]);

        $this->actingAs($this->owner, 'api')
            ->postJson($this->url($event), [
                'subject' => 'Technical meeting',
                'body' => '<p>Sabtu pukul 09.00.</p>',
                'audiences' => ['teams_paid'],
            ])
            ->assertCreated()
            ->assertJsonPath('data.author_name', $this->owner->full_name);

        $this->assertDatabaseHas('event_broadcast_recipients', [
            'email' => 'manajer@test.com',
            'name' => 'Budi Santoso',
        ]);

        // And again on the way back out: `index()` eager-loads the author on a
        // non-empty list, which is the select that actually failed in Postgres.
        $this->actingAs($this->owner, 'api')
            ->getJson($this->url($event))
            ->assertOk()
            ->assertJsonPath('data.items.0.author_name', $this->owner->full_name);
    }

    /**
     * > **Invariant: a retried worker does not post a second letter.** Compared
     * > as two runs of the same job: asserting "one mail sent" after a single
     * > run proves nothing about the retry, which is the case the unique index
     * > and the `pending` re-check exist for.
     */
    public function test_running_the_same_job_twice_sends_one_letter(): void
    {
        Mail::fake();

        $event = $this->eventOn($this->org);
        $recipient = $this->broadcastTo($event, ['penerima@test.com']);

        (new SendBroadcastEmailJob($recipient->id))->handle();
        (new SendBroadcastEmailJob($recipient->id))->handle();

        Mail::assertSent(EventBroadcastMail::class, 1);
        $this->assertSame('sent', $recipient->fresh()->status);
    }

    /**
     * > **Invariant: the body is sanitised on WRITE.** Compared as a pair in one
     * > test: the editor's own formatting survives (so the allow-list really is
     * > the toolbar's) while the injected tag does not. Either assertion alone
     * > passes — one in a build that strips everything, one in a build that
     * > strips nothing — and the second is a letter that mails a script tag to
     * > every participant.
     */
    public function test_the_body_is_sanitised_when_it_is_stored(): void
    {
        $event = $this->eventOn($this->org);
        $recipient = $this->broadcastTo(
            $event,
            ['penerima@test.com'],
            '<p><strong>Penting</strong> — <a href="https://floevent.id">rundown</a>.</p>'
            .'<script>alert(1)</script>',
        );

        $body = $recipient->broadcast->body;

        $this->assertStringContainsString('<strong>Penting</strong>', $body);
        $this->assertStringContainsString('href="https://floevent.id"', $body);
        $this->assertStringNotContainsString('<script', $body);
    }

    /**
     * > **Invariant: the letter never invites a reply.** The From address is the
     * > platform's and nothing reads the mailbox behind it, so "balas email ini"
     * > sends a participant's question somewhere it dies — worse than silence,
     * > because they stop looking for the real channel. Asserted as a pair: the
     * > invitation gone AND somewhere to go in its place, since a build that
     * > deletes the whole subcopy passes the first half on its own.
     *
     * The link points at the event page and the copy promises only what that
     * page holds. The organizer's own contacts sit on the organizer PROFILE,
     * behind an entitlement Pro does not carry.
     */
    public function test_the_letter_does_not_invite_a_reply(): void
    {
        $event = $this->eventOn($this->org);
        $html = (new EventBroadcastMail($this->broadcastTo($event, ['penerima@test.com'])))->render();

        $this->assertStringNotContainsString('Balas email ini', $html);
        $this->assertStringContainsString('balasannya tidak dibaca', $html);
        $this->assertStringContainsString(
            '/'.$this->org->slug.'/'.$event->slug,
            $html,
        );
    }

    /**
     * A `javascript:` link is the same hole wearing the toolbar's clothes — the
     * editor cannot produce one, but the payload is typed by a client, not by
     * the toolbar. Compared against the https link that must survive.
     */
    public function test_an_unsafe_link_scheme_is_stripped_from_the_body(): void
    {
        $event = $this->eventOn($this->org);
        $recipient = $this->broadcastTo(
            $event,
            ['penerima@test.com'],
            '<p><a href="javascript:alert(1)">klik</a> dan <a href="https://floevent.id">ini</a>.</p>',
        );

        $body = $recipient->broadcast->body;

        $this->assertStringNotContainsString('javascript:', $body);
        // The word stays — HTMLPurifier drops the attribute, not the text, and a
        // letter that silently loses a sentence is worse than one that loses a
        // link.
        $this->assertStringContainsString('klik', $body);
        $this->assertStringContainsString('href="https://floevent.id"', $body);
    }

    /**
     * > **Invariant: a body that is only markup is an empty letter.** `required`
     * > cannot see it — `<p></p>` is eleven characters long — so it is asked of
     * > the TEXT. Compared against a body whose only content is an image, which
     * > must be accepted for the reason `Event::cleanDescription()` gives: a
     * > letter that is one poster is a letter.
     */
    public function test_a_body_that_sanitises_down_to_nothing_is_refused(): void
    {
        Queue::fake();

        $event = $this->eventOn($this->org);
        $this->order($this->ticketCategory($event), 'Satu', 'paid');

        $this->actingAs($this->owner, 'api')
            ->postJson($this->url($event), [
                'subject' => 'Halo',
                'body' => '<p></p><script>alert(1)</script>',
                'audiences' => ['ticket_buyers_paid'],
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors('body');

        $this->actingAs($this->owner, 'api')
            ->postJson($this->url($event), [
                'subject' => 'Halo',
                'body' => '<p><img src="https://floevent.id/poster.webp" alt="Rundown"></p>',
                'audiences' => ['ticket_buyers_paid'],
            ])
            ->assertCreated();
    }

    // ---- the doors ----

    /**
     * Diuji dengan **tiga aktor satu payload** (owner / `operator` / anggota org
     * lain → 201/403/403). Assert owner sukses lolos identik di bawah `tenant`
     * biasa, dan di sana petugas scan tiket bisa menyurati antrean yang sedang
     * ia pindai — surat yang tak bisa ditarik kembali.
     */
    public function test_sending_requires_org_admin(): void
    {
        Queue::fake();

        $event = $this->eventOn($this->org);
        $category = $this->ticketCategory($event);
        $this->order($category, 'Satu', 'paid');

        $operator = User::factory()->create();
        $this->org->members()->create(['user_id' => $operator->id, 'role' => 'operator']);
        $stranger = User::factory()->create();
        $this->orgFor($stranger);

        $payload = [
            'subject' => 'Halo',
            'body' => '<p>Isi.</p>',
            'audiences' => ['ticket_buyers_paid'],
        ];

        $this->actingAs($stranger, 'api')->postJson($this->url($event), $payload)->assertStatus(403);
        $this->actingAs($operator, 'api')->postJson($this->url($event), $payload)->assertStatus(403);
        $this->actingAs($this->owner, 'api')->postJson($this->url($event), $payload)->assertCreated();
    }

    /**
     * > **Invariant: no plan key, no letters.** Compared against the same
     * > payload on a plan that carries it — asserting the 403 alone passes in a
     * > build where the feature never works, which is indistinguishable from
     * > this one by its refusal.
     */
    public function test_the_plan_gate_refuses_an_event_without_the_feature(): void
    {
        Queue::fake();

        $without = $this->eventOn($this->org, $this->planWith(['qr_tickets' => 'true']));
        $with = $this->eventOn($this->org, $this->planWith([
            'qr_tickets' => 'true',
            'email_broadcast' => 'true',
        ]));

        foreach ([$without, $with] as $event) {
            $this->order($this->ticketCategory($event), 'Satu '.uniqid(), 'paid');
        }

        $payload = ['subject' => 'Halo', 'body' => '<p>Isi.</p>', 'audiences' => ['ticket_buyers_paid']];

        $this->actingAs($this->owner, 'api')
            ->postJson($this->url($without), $payload)
            ->assertStatus(403)
            // The organizer-door shape: `errors.feature` is what the client turns
            // into a toast rather than an unbound field error.
            ->assertJsonPath('errors.feature', 'email_broadcast');

        $this->actingAs($this->owner, 'api')->postJson($this->url($with), $payload)->assertCreated();

        // The index is deliberately NOT gated — it has to be readable so the page
        // can render the panel that explains what the plan is missing.
        $this->actingAs($this->owner, 'api')
            ->getJson($this->url($without))
            ->assertOk()
            ->assertJsonPath('data.enabled', false);
    }

    /**
     * > **Invariant: the dialog puts the failures first.** The reason to open it
     * > is the handful of addresses that did not arrive, and an alphabetical list
     * > buries them. Compared against an address that sorts BEFORE the failed one
     * > (`aaa@` vs `zzz@`): assert "the failed row is present" and a plain
     * > `orderBy('email')` passes too.
     */
    public function test_the_recipient_list_puts_failures_first(): void
    {
        $event = $this->eventOn($this->org);
        $recipient = $this->broadcastTo($event, ['aaa@test.com', 'zzz@test.com']);
        $broadcast = $recipient->broadcast;

        $broadcast->recipients()->where('email', 'zzz@test.com')->update([
            'status' => 'failed',
            'error' => 'Mailbox tidak ditemukan',
        ]);

        $this->actingAs($this->owner, 'api')
            ->getJson($this->url($event)."/{$broadcast->id}/recipients")
            ->assertOk()
            ->assertJsonPath('data.meta.count', 2)
            ->assertJsonPath('data.progress.failed', 1)
            ->assertJsonPath('data.items.0.email', 'zzz@test.com')
            // The reason travels with the row: "gagal" on its own sends the
            // organizer to ask us something we already know.
            ->assertJsonPath('data.items.0.error', 'Mailbox tidak ditemukan')
            ->assertJsonPath('data.items.0.audience_label', 'Pembeli tiket sudah bayar')
            ->assertJsonPath('data.items.1.email', 'aaa@test.com');
    }

    /**
     * > **Invariant: the broadcast is reached THROUGH the event.** Another
     * > tenant's letter is a 404 by construction rather than by a check somebody
     * > has to remember. Compared as a pair in one test, because asserting the
     * > owner's own broadcast resolves says nothing about the other one.
     */
    public function test_recipients_of_another_events_broadcast_are_not_readable(): void
    {
        $mine = $this->eventOn($this->org);
        $theirs = $this->eventOn($this->orgFor(User::factory()->create()));

        $ours = $this->broadcastTo($mine, ['kami@test.com'])->broadcast;
        $foreign = $this->broadcastTo($theirs, ['mereka@test.com'])->broadcast;

        $this->actingAs($this->owner, 'api')
            ->getJson($this->url($mine)."/{$ours->id}/recipients")
            ->assertOk()
            ->assertJsonPath('data.items.0.email', 'kami@test.com');

        $this->actingAs($this->owner, 'api')
            ->getJson($this->url($mine)."/{$foreign->id}/recipients")
            ->assertNotFound();
    }

    /**
     * A typo'd audience key is refused rather than resolved to nobody — the
     * `plan_features` lesson, where a string column accepted a misspelling that
     * nothing then read.
     */
    public function test_an_unknown_audience_key_is_refused(): void
    {
        $event = $this->eventOn($this->org);

        $this->actingAs($this->owner, 'api')
            ->postJson($this->url($event), [
                'subject' => 'Halo',
                'body' => '<p>Isi.</p>',
                'audiences' => ['ticket_buyers_pad'],
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors('audiences.0');
    }

    /**
     * > **Invariant: an empty audience is refused and leaves nothing behind.**
     * > Asserted as a pair — the 422 and the absent row — because a build that
     * > writes the broadcast and then refuses would pass the first assertion
     * > while leaving a letter in the log that was never sent to anybody.
     */
    public function test_an_audience_that_reaches_nobody_is_refused_and_stored_nowhere(): void
    {
        $event = $this->eventOn($this->org);
        // One team, no manager account: the rail has a row and no address.
        $this->team($event, 'Entri Offline', 'approved', 'paid', null);

        $this->actingAs($this->owner, 'api')
            ->postJson($this->url($event), [
                'subject' => 'Halo',
                'body' => '<p>Isi.</p>',
                'audiences' => ['teams_paid'],
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors('audiences');

        $this->assertDatabaseCount('event_broadcasts', 0);
        $this->assertDatabaseCount('event_broadcast_recipients', 0);
    }

    // ---- helpers ----

    private function url(Event $event): string
    {
        return "/api/v1/organizations/{$this->org->id}/events/{$event->id}/broadcasts";
    }

    /**
     * @param  list<string>  $audiences
     * @return array{audiences: list<array<string, mixed>>, recipients: int, skipped_no_email: int}
     */
    private function preview(Event $event, array $audiences): array
    {
        $response = $this->actingAs($this->owner, 'api')
            ->postJson($this->url($event).'/preview', ['audiences' => $audiences])
            ->assertOk();

        return $response->json('data');
    }

    /** @return list<string> */
    private function audienceKeys(Event $event): array
    {
        return array_column(
            $this->actingAs($this->owner, 'api')->getJson($this->url($event))->assertOk()->json('data.audiences'),
            'key',
        );
    }

    private function ticketCategory(Event $event): TicketCategory
    {
        return $event->ticketCategories()->create([
            'name' => 'Reguler',
            'day_mode' => 'none',
            'price' => 40000,
            'is_active' => true,
        ])->fresh();
    }

    private function order(
        TicketCategory $category,
        string $holder,
        string $status,
        ?string $email = null,
    ): TicketOrder {
        /** @var TicketService $service */
        $service = app(TicketService::class);

        $order = $service->purchase(
            category: $category,
            buyer: [
                'quantity' => 1,
                'buyer_name' => $holder,
                'buyer_email' => $email ?? Str::slug($holder).'@test.com',
                'buyer_phone' => '08120000000',
            ],
            holderNames: [$holder],
            orderId: 'MID-'.uniqid(),
            userId: null,
            dates: [],
            seats: 1,
        );

        $order->update(['status' => $status]);

        return $order->fresh();
    }

    /**
     * A team, optionally with a manager account behind it.
     *
     * `$email === null` is the offline entry the organizer typed in: a row with
     * a phone number and nobody to write to.
     */
    private function team(
        Event $event,
        string $name,
        string $status,
        string $paymentStatus,
        ?string $email,
    ): void {
        $category = $event->categories()->firstOrCreate(
            ['slug' => 'umum'],
            ['name' => 'Umum', 'tournament_format' => 'league', 'registration_fee' => 0, 'sort_order' => 0],
        );

        $event->teams()->create([
            'category_id' => $category->id,
            'name' => $name,
            'contact_name' => 'Kontak '.$name,
            'contact_phone' => '08120000000',
            'status' => $status,
            'payment_status' => $paymentStatus,
            'manager_user_id' => $email ? User::factory()->create(['email' => $email])->id : null,
        ]);
    }

    /**
     * A broadcast already written, with its recipient rows — for the tests that
     * are about the sending rather than about who was picked.
     *
     * @param  list<string>  $emails
     */
    private function broadcastTo(
        Event $event,
        array $emails,
        string $body = '<p>Isi.</p>',
    ): EventBroadcastRecipient {
        $broadcast = EventBroadcast::create([
            'event_id' => $event->id,
            'created_by' => $this->owner->id,
            'subject' => 'Pengumuman',
            'body' => $body,
            'audiences' => ['ticket_buyers_paid'],
            'recipients_total' => count($emails),
            'skipped_no_email' => 0,
        ]);

        foreach ($emails as $email) {
            $recipient = $broadcast->recipients()->create([
                'email' => $email,
                'name' => 'Penerima',
                'audience' => 'ticket_buyers_paid',
            ]);
        }

        return $recipient;
    }
}
