<?php

namespace Tests\Feature;

use App\Models\EventCategory;
use App\Models\Organization;
use App\Models\User;
use App\Services\StandingService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * How many teams a hybrid group stage sends through, and the slots it may not
 * ask for.
 *
 * The case that started this is a production league: one group of eight, a
 * semifinal of four. "Lolos otomatis" stopped at 3, so the organizer reached for
 * "best third place = 2" — which ranks third-placed teams *across groups*, and
 * a single group has exactly one. The second slot stayed empty, the bracket was
 * sized for it anyway, and the top seed would have walked into the final.
 */
class HybridQualificationLimitTest extends TestCase
{
    use CreatesPlannedEvents, RefreshDatabase;

    /**
     * A hybrid category with every group fixture already played: Team 1 beats
     * everyone, Team 2 everyone but Team 1, and so on — a strict table.
     *
     * @param  array<string, mixed>  $config
     */
    private function category(Organization $org, array $config): EventCategory
    {
        $event = $this->eventOn($org, null, [
            'sport_type' => 'futsal',
            'start_date' => '2026-12-01',
            'end_date' => '2026-12-30',
        ]);

        $category = $event->categories()->create([
            'name' => 'KU 11',
            'slug' => 'ku-11',
            'tournament_format' => 'hybrid',
            'registration_fee' => 0,
            'sort_order' => 0,
            'bracket_config' => $config,
        ]);

        $teams = $config['groups'] * $config['teams_per_group'];
        foreach (range(1, $teams) as $i) {
            $event->teams()->create([
                'category_id' => $category->id,
                // Zero-padded so the alphabetical team order is the rank order.
                'name' => sprintf('Team %02d', $i),
                'status' => 'approved',
            ]);
        }

        return $category;
    }

    private function playGroups(User $owner, EventCategory $category): void
    {
        $event = $category->event;

        $this->actingAs($owner, 'api')
            ->postJson("/api/v1/organizations/{$event->organization_id}/events/{$event->id}/categories/{$category->id}/schedule")
            ->assertCreated();

        foreach ($category->matches()->with(['homeTeam', 'awayTeam'])->get() as $m) {
            $homeWins = $m->homeTeam->name < $m->awayTeam->name;
            $m->update([
                'home_score' => $homeWins ? 2 : 0,
                'away_score' => $homeWins ? 0 : 2,
                'status' => 'finished',
                'confirmed_at' => now(),
            ]);
        }
    }

    /**
     * @param  array<string, mixed>  $config
     * @return TestResponse<\Illuminate\Http\JsonResponse>
     */
    private function save(User $owner, EventCategory $category, array $config, string $format = 'hybrid'): TestResponse
    {
        $event = $category->event;

        return $this->actingAs($owner, 'api')
            ->putJson("/api/v1/organizations/{$event->organization_id}/events/{$event->id}", [
                'categories' => [[
                    'id' => $category->id,
                    'name' => $category->name,
                    'tournament_format' => $format,
                    'bracket_config' => $config,
                ]],
            ]);
    }

    /**
     * The pair that matters: the config that used to be the only way to ask
     * for four is refused — and nothing of it lands — while "top four" saves
     * and builds a full semifinal from places 1-4 with no bye in it.
     */
    public function test_one_group_sends_its_top_four_where_best_thirds_could_not(): void
    {
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);

        $base = ['groups' => 1, 'teams_per_group' => 8, 'knockout_start' => 'semifinal'];
        $category = $this->category($org, [...$base, 'qualification' => ['top_per_group' => 2]]);
        $this->playGroups($owner, $category);

        $this->save($owner, $category, [
            ...$base,
            'qualification' => ['top_per_group' => 2, 'best_runners_up' => 2, 'best_thirds' => 2],
        ])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['categories.0.bracket_config.qualification.best_thirds'])
            // Runner-up already qualifies automatically, so its leftover 2 is
            // not what is wrong here and must not be reported.
            ->assertJsonMissingValidationErrors(['categories.0.bracket_config.qualification.best_runners_up']);

        $this->assertSame(['top_per_group' => 2], $category->fresh()->bracket_config['qualification']);

        // The old best_thirds value rides along, as the form leaves it behind
        // in a disabled field: once place 3 qualifies outright it is ignored,
        // and it must not block the save that fixes the config.
        $this->save($owner, $category, [
            ...$base,
            'qualification' => ['top_per_group' => 4, 'best_runners_up' => 2, 'best_thirds' => 2],
        ])->assertOk();

        $slots = app(StandingService::class)->qualifierSlots($category->fresh());
        $this->assertSame(['A1', 'A2', 'A3', 'A4'], array_column($slots, 'key'));
        $this->assertSame(
            ['Team 01', 'Team 02', 'Team 03', 'Team 04'],
            array_map(fn ($s) => $s['team']['name'] ?? null, $slots),
        );

        $event = $category->event;
        $this->actingAs($owner, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events/{$event->id}/categories/{$category->id}/knockout")
            ->assertCreated();

        $semis = $category->matches()->where('stage', 'knockout')->where('round', 1)->get();
        $this->assertCount(2, $semis);
        foreach ($semis as $m) {
            $this->assertNotNull($m->home_team_id, 'no bye in the semifinal');
            $this->assertNotNull($m->away_team_id, 'no bye in the semifinal');
        }
        $this->assertEqualsCanonicalizing(
            ['Team 01', 'Team 02', 'Team 03', 'Team 04'],
            $semis->load(['homeTeam', 'awayTeam'])
                ->flatMap(fn ($m) => [$m->homeTeam->name, $m->awayTeam->name])->all(),
        );
    }

    /** Both bounds, each against the value just inside it. */
    public function test_each_bound_is_the_group_itself(): void
    {
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);

        $base = ['groups' => 2, 'teams_per_group' => 4];
        $category = $this->category($org, [...$base, 'qualification' => ['top_per_group' => 2]]);

        // Every place in the group may go through; one more names nobody.
        $this->save($owner, $category, [...$base, 'qualification' => ['top_per_group' => 4]])->assertOk();
        $this->save($owner, $category, [...$base, 'qualification' => ['top_per_group' => 5]])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['categories.0.bracket_config.qualification.top_per_group']);

        // Two groups have two third-placed teams, and two runners-up.
        $this->save($owner, $category, [...$base, 'qualification' => ['top_per_group' => 2, 'best_thirds' => 2]])->assertOk();
        $this->save($owner, $category, [...$base, 'qualification' => ['top_per_group' => 2, 'best_thirds' => 3]])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['categories.0.bracket_config.qualification.best_thirds']);

        $this->save($owner, $category, [...$base, 'qualification' => ['top_per_group' => 1, 'best_runners_up' => 2]])->assertOk();
        $this->save($owner, $category, [...$base, 'qualification' => ['top_per_group' => 1, 'best_runners_up' => 3]])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['categories.0.bracket_config.qualification.best_runners_up']);

        $this->assertSame(
            ['top_per_group' => 1, 'best_runners_up' => 2],
            $category->fresh()->bracket_config['qualification'],
            'a refused save leaves the last good config in place',
        );
    }

    /**
     * League shares the column but never reads `qualification`, so a value
     * left there from a previous format must not block its save — compared
     * against the same payload on a hybrid category.
     */
    public function test_a_league_is_not_judged_on_qualification_it_never_reads(): void
    {
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);

        $config = ['groups' => 1, 'teams_per_group' => 4, 'qualification' => ['top_per_group' => 2, 'best_thirds' => 3]];
        $category = $this->category($org, ['groups' => 1, 'teams_per_group' => 4]);

        $this->save($owner, $category, $config, 'hybrid')->assertStatus(422);
        $this->save($owner, $category, $config, 'league')->assertOk();
    }
}
