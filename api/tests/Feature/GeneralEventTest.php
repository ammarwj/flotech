<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\Catalog;
use App\Support\DisciplineRules;
use App\Support\MatchClockRules;
use App\Support\SquadRules;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * Acara Umum: `sports.scoring = 'ticket'`. No fixture, no entrant — the
 * spectator tickets are the whole event.
 *
 * **Every test here compares all three shapes**, and that is the entire point
 * of the file rather than a style choice. Three sports answer three questions:
 *
 *                    schedules?   takes entrants?   sells tickets?
 *   football            yes            yes               yes
 *   fun_run             no             yes               no
 *   general_event       no             no                yes
 *
 * Each pair agrees on two of the three, which is exactly how one gate stood in
 * for another for twelve sports and then quietly stopped. A one-sided assert
 * here is worthless in both directions: `assertFalse(isCompetitive('general'))`
 * stays green in a build where nothing is competitive, and
 * `assertTrue(sellsTickets('general'))` stays green in one where fun runs sell
 * tickets too.
 *
 * The catalogue is the real one (`CatalogSeeder` via `TestCase::$seeder`, plus
 * the migration that seeds `general_event`), not a synthetic sport: what is
 * under test is the `scoring` value stored on the actual row.
 */
class GeneralEventTest extends TestCase
{
    use CreatesPlannedEvents;
    use RefreshDatabase;

    private const SLUG = 'general_event';

    // ---- catalogue ----

    public function test_general_event_is_in_the_catalogue_and_scored_as_ticket(): void
    {
        $this->assertSame('ticket', Catalog::scoringOf(self::SLUG));

        // The other three values, because an assert on `'ticket'` alone passes
        // in a build where `scoring` is misread and every sport answers the
        // same. And an unknown sport still has to be distinguishable from a
        // known one that holds no matches — that is why scoringOf() is nullable.
        $this->assertSame('goal', Catalog::scoringOf('football'));
        $this->assertSame('set', Catalog::scoringOf('badminton'));
        $this->assertSame('none', Catalog::scoringOf('fun_run'));
        $this->assertNull(Catalog::scoringOf('kurash'));
    }

    /**
     * The three gates, as a matrix. One test rather than three, because what is
     * being asserted is that they **disagree** — split up, each could be
     * rewritten as a copy of another and its own test would still pass.
     */
    public function test_the_three_sport_gates_answer_independently(): void
    {
        $matrix = [
            //                 competitive, entrants, tickets
            'football' => [true,  true,  true],
            'badminton' => [true,  true,  true],
            'fun_run' => [false, true,  false],
            self::SLUG => [false, false, true],
            // An unknown sport is not a non-competitive one. The difference is
            // load-bearing: `isSetBased()` defaults to 'goal', and gates built
            // on that default are what let a fun run through in the first place.
            'kurash' => [false, false, false],
        ];

        foreach ($matrix as $slug => [$competitive, $entrants, $tickets]) {
            $this->assertSame($competitive, Catalog::isCompetitive($slug), "isCompetitive({$slug})");
            $this->assertSame($entrants, Catalog::takesEntrants($slug), "takesEntrants({$slug})");
            $this->assertSame($tickets, Catalog::sellsTickets($slug), "sellsTickets({$slug})");
        }
    }

    /**
     * Clock, squad and discipline stay off, with nothing added to any of them.
     *
     * That is the dividend of those three gates having been rewritten as
     * positive reads (`scoring === 'goal'`) when fun_run landed: a fourth value
     * cannot reach them. Had any still been spelled `! isSetBased()` or
     * `!== 'none'`, an Acara Umum would publish a scoreboard with "Babak 1" and
     * a team sheet demanding eleven starters.
     */
    public function test_clock_squad_and_discipline_are_off_without_touching_their_gates(): void
    {
        $this->assertFalse(MatchClockRules::forSport(self::SLUG)->enabled);
        $this->assertFalse(SquadRules::forSport(self::SLUG)->enabled);
        $this->assertFalse(DisciplineRules::forSport(self::SLUG)->enabled);

        // The binding half: without it a constant `false` passes, which is ten
        // sports losing their clock and their team sheet at once.
        $this->assertTrue(MatchClockRules::forSport('football')->enabled);
        $this->assertTrue(SquadRules::forSport('football')->enabled);
        $this->assertTrue(DisciplineRules::forSport('football')->enabled);

        // Null, not an array of invented numbers. `max(1, …)` inside both
        // classes would otherwise mint one period of one minute and eleven
        // starters, and the client reads the array's presence as "this sport
        // runs on a clock".
        $this->assertNull(MatchClockRules::forSport(self::SLUG)->toArray());
        $this->assertNull(SquadRules::forSport(self::SLUG)->toArray());
    }

    // ---- ticket gate ----

    /**
     * The gate this value was added for, and the one that split
     * `isCompetitive()` from `sellsTickets()`.
     *
     * Three events on the SAME plan, so the plan cannot explain any difference:
     * an Acara Umum is admitted, a fun run is refused with a 422 about the
     * sport, and a football event is admitted. Asserting the Acara Umum alone
     * would pass a build that opened ticket categories to fun runs as well —
     * which is a feature switched on for the one sport whose runners already
     * carry a QR of their own.
     *
     * The status codes are asserted, not incidental. 403 with `errors.feature`
     * is the plan door, which `isPlanLimitError()` turns into an "upgrade your
     * plan" toast; sending that for a sport-based refusal would point the
     * organizer at a purchase that cannot change the answer.
     */
    public function test_only_a_fun_run_is_refused_a_spectator_ticket_category(): void
    {
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);
        $plan = $this->fullPlan();

        $payload = ['name' => 'Reguler', 'price' => 50_000, 'quota' => 300, 'is_active' => true];

        $general = $this->eventOn($org, $plan, ['sport_type' => self::SLUG]);
        $this->actingAs($owner, 'api')
            ->postJson($this->ticketUrl($org->id, $general->id), $payload)
            ->assertCreated();
        $this->assertSame(1, $general->ticketCategories()->count());

        $race = $this->eventOn($org, $plan, ['sport_type' => 'fun_run']);
        $this->actingAs($owner, 'api')
            ->postJson($this->ticketUrl($org->id, $race->id), $payload)
            ->assertStatus(422)
            ->assertJsonMissingPath('errors.feature');
        $this->assertSame(0, $race->ticketCategories()->count());

        $football = $this->eventOn($org, $plan, ['sport_type' => 'football']);
        $this->actingAs($owner, 'api')
            ->postJson($this->ticketUrl($org->id, $football->id), $payload)
            ->assertCreated();
        $this->assertSame(1, $football->ticketCategories()->count());
    }

    /**
     * The plan still gates tickets for an Acara Umum, and the refusal keeps its
     * own shape.
     *
     * Paired with the test above because the two refusals are deliberately
     * different and both reach this sport: the sport gate never fires here, so
     * without this the plan gate could have been bypassed for it and nothing
     * would say so. `qr_tickets` is the entitlement, and it is a purchase
     * decision — 403 + `errors.feature`, which the client turns into a toast
     * pointing at the plan.
     */
    public function test_the_plan_still_gates_tickets_for_a_general_event(): void
    {
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);

        $payload = ['name' => 'Reguler', 'price' => 50_000, 'quota' => 300, 'is_active' => true];

        $without = $this->planWith(['qr_tickets' => 'false', 'max_categories' => '-1']);
        $event = $this->eventOn($org, $without, ['sport_type' => self::SLUG]);

        $this->actingAs($owner, 'api')
            ->postJson($this->ticketUrl($org->id, $event->id), $payload)
            ->assertStatus(403)
            ->assertJsonPath('errors.feature', 'qr_tickets');
        $this->assertSame(0, $event->ticketCategories()->count());

        // The binding half: the same sport on a plan that grants it is admitted,
        // so this cannot pass in a build that refuses the sport outright.
        $granted = $this->eventOn($org, $this->fullPlan(), ['sport_type' => self::SLUG]);
        $this->actingAs($owner, 'api')
            ->postJson($this->ticketUrl($org->id, $granted->id), $payload)
            ->assertCreated();
    }

    // ---- competition categories ----

    /**
     * `POST events` demands a competition category from a competition sport and
     * from nothing else.
     *
     * This is the bug fun_run hit on its own first live run — the create
     * request's `EventCategoryRules::make('required')` made the sport
     * impossible to create at all — and the reason that gate had to stop being
     * spelled `scoringOf() === 'none'`: that spelling would have demanded a
     * category from an Acara Umum, which has no `event_categories` to give.
     *
     * Compared against football in the same test, because an assert that the
     * two categoryless sports are accepted passes in a build where the rule was
     * simply deleted.
     */
    public function test_competition_categories_are_required_only_for_a_competition_sport(): void
    {
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);

        foreach ([self::SLUG, 'fun_run'] as $slug) {
            $this->creditFor($org);
            $this->actingAs($owner, 'api')
                ->postJson("/api/v1/organizations/{$org->id}/events", $this->eventPayload($slug))
                ->assertCreated();
        }

        $this->creditFor($org);
        $this->actingAs($owner, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events", $this->eventPayload('football'))
            ->assertStatus(422)
            ->assertJsonValidationErrors('categories');
    }

    /**
     * Saving an Acara Umum never runs the category sweep.
     *
     * `syncCategories()` opens with a delete pass over anything not in the
     * submitted list, so reaching it with an empty `$keep` is what would drop
     * every row an event somehow had. The early return is read off
     * `isCompetitive()`, not `=== 'none'` — the negation would have let this
     * sport into the loop.
     *
     * Asserted by **comparing the stored rows before and after** a save that
     * sends no categories at all, on an event that has one. A football event
     * doing the same thing is the binding half: an absent key must leave its
     * categories alone there too, so this cannot pass in a build where the
     * sweep never runs for anybody.
     */
    public function test_saving_without_categories_never_sweeps_them(): void
    {
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);

        foreach ([self::SLUG, 'football'] as $slug) {
            $event = $this->eventOn($org, null, ['sport_type' => $slug]);
            $event->categories()->create([
                'name' => 'Umum',
                'slug' => 'umum-'.uniqid(),
                'tournament_format' => 'league',
                'registration_fee' => 0,
            ]);

            $this->actingAs($owner, 'api')
                ->putJson(
                    "/api/v1/organizations/{$org->id}/events/{$event->id}",
                    ['name' => 'Disimpan ulang'],
                )
                ->assertOk();

            $this->assertSame(1, $event->categories()->count(), "categories survived for {$slug}");
        }
    }

    // ---- public surfaces ----

    /**
     * An Acara Umum never advertises a registration form, and the window
     * columns are what proves the sport is doing the refusing.
     *
     * Three events with **identical** windows, all open, all on a plan that
     * grants `online_registration`: only the sport differs. Without the sport
     * half, `registrationIsPubliclyOpen()` would answer true off the window
     * alone, and every surface reading `registration_is_open` — the hero CTA,
     * the sidebar Pendaftaran card, the bottom CTA, the catalogue pill — would
     * offer a "Daftar" button for a door that does not exist. That is the
     * `online_registration` bug again, in a new costume.
     *
     * Asserting the Acara Umum's `false` alone would pass in a build where
     * nobody can register for anything; the two `true`s bind it.
     */
    public function test_only_a_general_event_never_opens_a_public_registration(): void
    {
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);
        $plan = $this->fullPlan();

        $windows = [
            'status' => 'open',
            'registration_open' => now()->subDay(),
            'registration_close' => now()->addDay(),
        ];

        $expected = [self::SLUG => false, 'fun_run' => true, 'football' => true];

        foreach ($expected as $slug => $open) {
            $event = $this->eventOn($org, $plan, ['sport_type' => $slug, ...$windows]);

            $this->assertSame($open, $event->registrationIsPubliclyOpen(), "publicly open for {$slug}");

            // The window itself is untouched for all three: this says the door
            // does not exist, not that it is shut. The organizer's own entry
            // door reads `isRegistrationOpen()` and stays open — the same
            // asymmetry `online_registration` already documents.
            $this->assertTrue($event->isRegistrationOpen(), "window open for {$slug}");
        }
    }

    /**
     * The public payload says nothing about registration for an Acara Umum, and
     * **both** flags have to be false for that silence to happen.
     *
     * This is the `online_registration` invariant with a new way to break it.
     * The page needs the pair because it says different things about two
     * different causes: a closed window earns "Pendaftaran ditutup", and an
     * event that never had a form earns silence. `showRegistrationClosed`
     * requires all three of `online_registration_enabled`,
     * `!registration_is_open` and not-yet-started — so an Acara Umum on a plan
     * that grants `online_registration` printed the closed notice over an event
     * that was never open and never could be. The flag that exists to prevent
     * that noise was delivering it.
     *
     * Three events, because two cannot tell the flags apart (the invariant in
     * CLAUDE.md spells out why): a football event with an open window answers
     * (true, true), the same event with a shut window answers (true, false), and
     * an Acara Umum answers (false, false) — the one combination that keeps the
     * page quiet. `tickets_on_sale` is asserted alongside, since the point is
     * that this event does advertise something, just not a form.
     */
    public function test_the_public_payload_offers_tickets_and_says_nothing_about_registration(): void
    {
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);
        $plan = $this->fullPlan();

        $cases = [
            // slug, window open?, expected [enabled, is_open]
            [self::SLUG, true, false, false],
            ['football', true, true, true],
            ['football', false, true, false],
        ];

        foreach ($cases as $i => [$slug, $windowOpen, $enabled, $isOpen]) {
            $event = $this->eventOn($org, $plan, [
                'sport_type' => $slug,
                'status' => 'open',
                'slug' => "verif-{$i}",
                'registration_open' => now()->subDays(2),
                'registration_close' => $windowOpen ? now()->addDay() : now()->subDay(),
            ]);
            $event->ticketCategories()->create([
                'name' => 'Reguler', 'price' => 50_000, 'quota' => 100, 'is_active' => true,
            ]);

            $body = $this->getJson("/api/v1/public/events/{$org->slug}/{$event->slug}")
                ->assertOk()
                ->json('data');

            $label = "{$slug} (window ".($windowOpen ? 'open' : 'shut').')';
            $this->assertSame($enabled, $body['online_registration_enabled'], "enabled for {$label}");
            $this->assertSame($isOpen, $body['registration_is_open'], "is_open for {$label}");

            // Tickets are the one thing an Acara Umum does advertise, so this
            // separates "the page is quiet about the form" from "the page is
            // quiet about everything".
            $this->assertTrue($body['tickets_on_sale'], "tickets for {$label}");
        }
    }

    // ---- helpers ----

    private function ticketUrl(string $orgId, string $eventId): string
    {
        return "/api/v1/organizations/{$orgId}/events/{$eventId}/ticket-categories";
    }

    /**
     * A create payload carrying no `categories` key at all — which is the thing
     * under test in the rules above.
     *
     * @return array<string, mixed>
     */
    private function eventPayload(string $sport): array
    {
        return [
            'name' => 'Acara '.uniqid(),
            'sport_type' => $sport,
            'start_date' => '2026-09-01',
            'end_date' => '2026-09-01',
        ];
    }
}
