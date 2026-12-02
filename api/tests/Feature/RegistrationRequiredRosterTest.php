<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\EventCategory;
use App\Models\Organization;
use App\Models\Team;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * The organizer's opt-in in `events.rules_config['registration']`: a squad entry
 * may not be left without a roster / without a bench.
 *
 * Every assertion here COMPARES the flag on against the flag off on an
 * otherwise identical event. Asserting only the 422 would pass just as well in
 * a build that refuses an empty roster unconditionally — which would lock out
 * every event that never asked for one, the default.
 *
 * Checked on every sync and not just the first, which is why the participant's
 * own edit door is exercised beside the organizer's: an organizer who requires
 * a roster at registration does not mean "unless the manager empties it out
 * again from the dashboard next week".
 */
class RegistrationRequiredRosterTest extends TestCase
{
    use CreatesPlannedEvents, RefreshDatabase;

    /** @param array<string, bool> $registration */
    private function event(array $registration = []): Event
    {
        $owner = User::factory()->create();
        $org = Organization::create([
            'name' => 'EO', 'slug' => 'eo-'.uniqid(), 'owner_id' => $owner->id,
        ]);

        $event = $org->events()->create([
            'plan_id' => $this->planId(),
            'name' => 'Cup', 'slug' => 'cup-'.uniqid(), 'sport_type' => 'football',
            'status' => 'open', 'start_date' => '2026-08-01', 'end_date' => '2026-08-10',
            'registration_open' => Carbon::now()->subDay(),
            'registration_close' => Carbon::now()->addDays(10),
            'rules_config' => $registration === [] ? [] : ['registration' => $registration],
        ]);

        $event->categories()->create([
            'name' => 'Umum', 'slug' => 'umum', 'tournament_format' => 'league',
            'registration_fee' => 0, 'sort_order' => 0,
        ]);

        return $event->load('categories', 'organization');
    }

    private function owner(Event $event): User
    {
        return User::findOrFail($event->organization->owner_id);
    }

    private function enter(Event $event, array $payload)
    {
        $org = $event->organization;

        return $this->actingAs($this->owner($event), 'api')->postJson(
            "/api/v1/organizations/{$org->id}/events/{$event->id}/registrations",
            [
                'category_id' => $event->categories->first()->id,
                'name' => 'Garuda FC',
                ...$payload,
            ],
        );
    }

    public function test_empty_roster_is_refused_only_when_the_organizer_asked_for_one(): void
    {
        $required = $this->event(['require_players' => true]);
        $optional = $this->event();

        $refused = $this->enter($required, ['players' => [], 'officials' => []]);
        $accepted = $this->enter($optional, ['players' => [], 'officials' => []]);

        $refused->assertStatus(422)->assertJsonPath(
            'errors.players.0',
            'Minimal 1 pemain wajib didaftarkan.',
        );
        $accepted->assertStatus(201);

        // The comparison that matters: the refusal wrote nothing, the default
        // still takes a team with no roster at all.
        $this->assertSame(0, $required->teams()->count());
        $this->assertSame(1, $optional->teams()->count());
    }

    public function test_empty_bench_is_refused_only_when_the_organizer_asked_for_one(): void
    {
        $required = $this->event(['require_officials' => true]);
        $optional = $this->event();

        $players = [['full_name' => 'Player One', 'jersey_number' => '10']];

        $refused = $this->enter($required, ['players' => $players, 'officials' => []]);
        $accepted = $this->enter($optional, ['players' => $players, 'officials' => []]);

        $refused->assertStatus(422)->assertJsonPath(
            'errors.officials.0',
            'Minimal 1 ofisial wajib didaftarkan.',
        );
        $accepted->assertStatus(201);

        $this->assertSame(0, $required->teams()->count());
        $this->assertSame(1, $optional->teams()->count());
    }

    public function test_required_roster_also_refuses_a_bench_only_entry(): void
    {
        $event = $this->event(['require_players' => true]);

        $this->enter($event, [
            'players' => [],
            'officials' => [['full_name' => 'Coach']],
        ])->assertStatus(422)->assertJsonPath(
            'errors.players.0',
            'Minimal 1 pemain wajib didaftarkan.',
        );

        $this->assertSame(0, $event->teams()->count());
    }

    public function test_participant_cannot_empty_a_required_roster_from_their_dashboard(): void
    {
        $required = $this->event(['require_players' => true]);
        $optional = $this->event();

        $teams = [];

        foreach (['required' => $required, 'optional' => $optional] as $key => $event) {
            $manager = User::factory()->create();
            $team = $event->teams()->create([
                'category_id' => $event->categories->first()->id,
                'name' => 'Garuda FC',
                'manager_user_id' => $manager->id,
                'status' => 'approved',
                'registered_at' => Carbon::now(),
                'payment_status' => 'paid',
                'payment_amount' => 0,
                'platform_fee' => 0,
            ]);
            $team->players()->create(['full_name' => 'Player One']);

            $teams[$key] = [$manager, $team];
        }

        [$managerA, $teamA] = $teams['required'];
        [$managerB, $teamB] = $teams['optional'];

        $payload = ['name' => 'Garuda FC', 'players' => []];

        $this->actingAs($managerA, 'api')
            ->patchJson("/api/v1/my-teams/{$teamA->id}", $payload)
            ->assertStatus(422)
            ->assertJsonPath('errors.players.0', 'Minimal 1 pemain wajib didaftarkan.');

        $this->actingAs($managerB, 'api')
            ->patchJson("/api/v1/my-teams/{$teamB->id}", $payload)
            ->assertSuccessful();

        // Compared, not asserted one-sided: the roster that had to survive did,
        // and the one that was allowed to go actually went.
        $this->assertSame(1, $teamA->players()->count());
        $this->assertSame(0, $teamB->players()->count());
    }

    /**
     * The public door, which is the one the flag is written for: the organizer
     * turning it on is saying "teams may not claim a slot and fill the list in
     * later". It shares TeamRosterService with the organizer's door, so this
     * compares the two events rather than re-asserting the message — a build
     * where only the organizer side is guarded passes every assertion above.
     *
     * The team row is created before the roster is synced, so what matters is
     * that the refusal leaves NOTHING behind: a pending team with no players
     * would sit in the organizer's list as a registration nobody can complete.
     */
    public function test_public_registration_is_refused_only_when_the_organizer_asked_for_a_roster(): void
    {
        $required = $this->event(['require_players' => true]);
        $optional = $this->event();

        foreach ([[$required, 422, 0], [$optional, 201, 1]] as [$event, $status, $teams]) {
            $org = $event->organization;

            $this->actingAs(User::factory()->create(), 'api')->postJson(
                "/api/v1/public/events/{$org->slug}/{$event->slug}/register",
                [
                    'category_id' => $event->categories->first()->id,
                    'name' => 'Garuda FC',
                    'contact_name' => 'Andi',
                    'contact_phone' => '08123456789',
                    'players' => [],
                ],
            )->assertStatus($status);

            // The transaction rolled back, so no half-registered team is left
            // holding a slot in the category's quota.
            $this->assertSame($teams, $event->teams()->count());
        }
    }

    public function test_singles_roster_rule_is_untouched_by_the_flag(): void
    {
        // A singles entry is exactly one player for a different reason — its
        // name IS its players — and "at least one" would only weaken that. The
        // flag must not change which message a wrong-sized roster gets.
        $event = $this->event(['require_players' => true]);
        $category = EventCategory::create([
            'event_id' => $event->id,
            'name' => 'Tunggal', 'slug' => 'tunggal', 'tournament_format' => 'league',
            'participant_type' => 'single', 'registration_fee' => 0, 'sort_order' => 1,
        ]);

        $org = $event->organization;

        $this->actingAs($this->owner($event), 'api')->postJson(
            "/api/v1/organizations/{$org->id}/events/{$event->id}/registrations",
            [
                'category_id' => $category->id,
                'name' => 'placeholder',
                'players' => [
                    ['full_name' => 'A'],
                    ['full_name' => 'B'],
                ],
            ],
        )->assertStatus(422)->assertJsonPath(
            'errors.players.0',
            'Kategori tunggal diisi tepat 1 pemain.',
        );

        $this->assertSame(0, Team::where('category_id', $category->id)->count());
    }
}
