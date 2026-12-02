<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\Sport;
use App\Models\User;
use App\Services\Catalog;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * The catalog — sports, formats, tiebreakers, sponsor tiers — is data now, and
 * everything downstream (validation, dropdowns) reads it.
 */
class CatalogTest extends TestCase
{
    use CreatesPlannedEvents, RefreshDatabase;

    public function test_public_catalog_lists_sports_and_options(): void
    {
        $data = $this->getJson('/api/v1/catalog')
            ->assertOk()
            ->json('data');

        // A literal, not Sport::count(): the number is here so that adding a
        // sport makes someone read this test rather than let the catalog drift
        // away from what it claims to ship. Nine from SportSeeder plus fun_run
        // and general_event, each seeded by its own migration rather than by the
        // seeder — see seed_fun_run_sport for why.
        $this->assertCount(11, $data['sports']);
        $this->assertSame('football', $data['sports'][0]['slug']);
        $this->assertSame('goal', $data['sports'][0]['stats'][0]['role']);
        $this->assertSame('set', collect($data['sports'])->firstWhere('slug', 'volleyball')['scoring']);

        // All four scoring values reach the client, compared rather than checked
        // one at a time: two of them say the sport holds no matches at all, and
        // asserting either alone would pass even if every sport reported it.
        // What separates those two is who pays — a fun run's entrants register,
        // an Acara Umum's audience buys a ticket — which is why they are two
        // values and not one `is_competitive: false`. GeneralEventTest holds the
        // matrix of the three gates that read them.
        $this->assertSame('none', collect($data['sports'])->firstWhere('slug', 'fun_run')['scoring']);
        $this->assertSame('ticket', collect($data['sports'])->firstWhere('slug', 'general_event')['scoring']);
        // And it carries no stored rulebook — same as volleyball, which is the
        // point: an empty config is NOT what switches these features off. That
        // is `scoring`, which is why the two sports look identical here and
        // answer differently in FunRunGatingTest. Asserting fun_run's emptiness
        // alone would read as the gate, and it never was.
        $this->assertSame([], collect($data['sports'])->firstWhere('slug', 'fun_run')['period_config']);
        $this->assertSame([], collect($data['sports'])->firstWhere('slug', 'volleyball')['period_config']);
        $this->assertNotSame([], collect($data['sports'])->firstWhere('slug', 'football')['squad_config']);
        // Nothing is played, so there is no duration to default.
        $this->assertSame(0, collect($data['sports'])->firstWhere('slug', 'fun_run')['default_match_minutes']);

        // Which columns run both ways travels with the sport too, and is
        // compared across two columns of the same one: a build that publishes
        // the flag as a sport-wide fact passes a lone "efisiensi allows it".
        $basketStats = collect(collect($data['sports'])->firstWhere('slug', 'basketball')['stats']);
        $this->assertTrue($basketStats->firstWhere('key', 'efficiency')['allows_negative']);
        $this->assertFalse($basketStats->firstWhere('key', 'rebounds')['allows_negative']);

        // Entrant shapes travel with the sport: racket sports field a lone
        // player, a pair, or a squad; everything else only ever a squad.
        $this->assertSame(['team'], collect($data['sports'])->firstWhere('slug', 'volleyball')['participant_modes']);
        $this->assertSame(
            ['single', 'double', 'team'],
            collect($data['sports'])->firstWhere('slug', 'badminton')['participant_modes'],
        );

        $this->assertCount(5, $data['tournament_formats']);
        $this->assertCount(13, $data['tiebreakers']);
        $this->assertCount(4, $data['sponsor_tiers']);
        $this->assertSame('hybrid', collect($data['tournament_formats'])->firstWhere('key', 'hybrid')['meta']['engine']);
    }

    public function test_a_sport_added_to_the_catalog_can_immediately_host_an_event(): void
    {
        $admin = User::factory()->create(['role' => 'super_admin']);

        // Handball is in no constant and in no seeder — it's created here, at
        // runtime, which is the whole point. Pick a sport SportSeeder does not
        // ship: one that is already seeded turns this into a uniqueness failure
        // and stops proving anything. (It used to be basketball, until
        // basketball was seeded.)
        $this->actingAs($admin, 'api')
            ->postJson('/api/v1/admin/sports', [
                'slug' => 'handball',
                'name' => 'Bola Tangan',
                'color' => '#F97316',
                'scoring' => 'goal',
                'default_match_minutes' => 40,
            ])
            ->assertCreated();

        $sport = Sport::where('slug', 'handball')->firstOrFail();

        $this->actingAs($admin, 'api')
            ->putJson("/api/v1/admin/sports/{$sport->id}/stats", [
                'stats' => [
                    ['stat_key' => 'points', 'label' => 'Poin', 'short' => 'PTS'],
                    ['stat_key' => 'assists', 'label' => 'Assist', 'short' => 'AST', 'role' => 'assist'],
                    ['stat_key' => 'fouls', 'label' => 'Foul', 'short' => 'F', 'fair_play_weight' => 1],
                ],
            ])
            ->assertOk()
            ->assertJsonPath('data.stats.0.stat_key', 'points');

        // An organizer can now run a handball event without a deploy.
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);
        // Creating an event spends a paid credit.
        $this->creditFor($org);

        $this->actingAs($owner, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events", [
                'name' => 'Jogja Handball Open',
                'sport_type' => 'handball',
                'start_date' => '2026-09-01',
                'end_date' => '2026-09-10',
                'categories' => [
                    ['name' => 'Umum', 'tournament_format' => 'league'],
                ],
            ])
            ->assertCreated()
            ->assertJsonPath('data.sport.name', 'Bola Tangan')
            ->assertJsonPath('data.sport.default_match_minutes', 40);
    }

    public function test_a_format_preset_reuses_an_existing_engine(): void
    {
        $admin = User::factory()->create(['role' => 'super_admin']);

        // "Liga 2 Putaran" is a preset: the league engine, home & away by default.
        $this->actingAs($admin, 'api')
            ->postJson('/api/v1/admin/config-options', [
                'group' => 'tournament_format',
                'key' => 'league_double',
                'label' => 'Liga 2 Putaran',
                'meta' => ['engine' => 'league', 'defaults' => ['home_away' => true, 'legs' => 2]],
            ])
            ->assertCreated();

        $owner = User::factory()->create();
        $org = $this->orgFor($owner);
        // Creating an event spends a paid credit.
        $this->creditFor($org);

        $event = $this->actingAs($owner, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events", [
                'name' => 'Liga Jogja',
                'sport_type' => 'futsal',
                'start_date' => '2026-09-01',
                'end_date' => '2026-10-30',
                'categories' => [
                    ['name' => 'Umum', 'tournament_format' => 'league_double'],
                ],
            ])
            ->assertCreated()
            ->assertJsonPath('data.categories.0.engine', 'league')       // runs on the league engine
            ->assertJsonPath('data.categories.0.bracket_config.legs', 2) // preset defaults applied
            ->json('data');

        // Four teams, double round robin → 12 fixtures, purely from the preset.
        $eventModel = Event::findOrFail($event['id']);
        $category = $eventModel->categories()->firstOrFail();
        foreach (range(1, 4) as $i) {
            $eventModel->teams()->create(['category_id' => $category->id, 'name' => "Team {$i}", 'status' => 'approved']);
        }

        $this->actingAs($owner, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events/{$eventModel->id}/categories/{$category->id}/schedule")
            ->assertCreated()
            ->assertJsonCount(12, 'data');
    }

    public function test_a_format_without_a_real_engine_is_rejected(): void
    {
        $admin = User::factory()->create(['role' => 'super_admin']);

        // Compared against a format whose engine *does* exist, below: asserting
        // only the rejection would still pass if the whitelist rejected
        // everything, including the engines that ship with the app.
        $this->actingAs($admin, 'api')
            ->postJson('/api/v1/admin/config-options', [
                'group' => 'tournament_format',
                'key' => 'ladder',
                'label' => 'Ladder / Challenge',
                'meta' => ['engine' => 'ladder'], // nothing implements this
            ])
            ->assertStatus(422);

        $this->actingAs($admin, 'api')
            ->postJson('/api/v1/admin/config-options', [
                'group' => 'tournament_format',
                'key' => 'ladder',
                'label' => 'Ladder / Challenge',
            ])
            ->assertStatus(422)
            ->assertJsonStructure(['errors' => ['meta.engine']]);

        // Same shape, real engine: a preset over `swiss` is accepted.
        $this->actingAs($admin, 'api')
            ->postJson('/api/v1/admin/config-options', [
                'group' => 'tournament_format',
                'key' => 'swiss_fast',
                'label' => 'Swiss 3 Ronde',
                'meta' => ['engine' => 'swiss'],
            ])
            ->assertCreated();
    }

    public function test_sport_slug_is_locked_once_events_use_it(): void
    {
        $admin = User::factory()->create(['role' => 'super_admin']);
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);

        $org->events()->create([
            'plan_id' => $this->planId(),
            'name' => 'Cup', 'slug' => 'cup', 'sport_type' => 'futsal',
            'tournament_format' => 'league', 'start_date' => '2026-08-01', 'end_date' => '2026-08-05',
        ]);

        $futsal = Sport::where('slug', 'futsal')->firstOrFail();

        $this->actingAs($admin, 'api')
            ->putJson("/api/v1/admin/sports/{$futsal->id}", ['slug' => 'futsal5', 'name' => 'Futsal'])
            ->assertStatus(422);

        // Renaming and retiring are still fine.
        $this->actingAs($admin, 'api')
            ->putJson("/api/v1/admin/sports/{$futsal->id}", ['name' => 'Futsal Indoor', 'is_active' => false])
            ->assertOk()
            ->assertJsonPath('data.name', 'Futsal Indoor');
    }

    public function test_a_roster_only_accepts_positions_the_sport_defines(): void
    {
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);

        $event = $org->events()->create([
            'plan_id' => $this->planId(),
            'name' => 'Cup', 'slug' => 'cup-'.uniqid(), 'sport_type' => 'futsal',
            'start_date' => '2026-08-01', 'end_date' => '2026-08-05',
        ]);
        $category = $event->categories()->create([
            'name' => 'Umum', 'slug' => 'umum', 'tournament_format' => 'league', 'registration_fee' => 0, 'sort_order' => 0,
        ]);

        $url = "/api/v1/organizations/{$org->id}/events/{$event->id}/registrations";
        $team = [
            'category_id' => $category->id,
            'name' => 'Garuda FC',
            'contact_name' => 'Budi',
            'contact_phone' => '08123456789',
        ];

        // 'pivot' is one of futsal's positions (SportSeeder); 'sweeper' is not.
        $this->actingAs($owner, 'api')
            ->postJson($url, [...$team, 'players' => [['full_name' => 'Andi', 'position' => 'pivot']]])
            ->assertCreated();

        $this->actingAs($owner, 'api')
            ->postJson($url, [...$team, 'name' => 'Rajawali FC', 'players' => [
                ['full_name' => 'Budi', 'position' => 'sweeper'],
            ]])
            ->assertStatus(422)
            ->assertJsonStructure(['errors' => ['players.0.position']]);
    }

    public function test_renaming_a_position_reaches_every_roster_and_deleting_a_used_one_does_not(): void
    {
        $admin = User::factory()->create(['role' => 'super_admin']);
        $owner = User::factory()->create();
        $org = $this->orgFor($owner);

        $event = $org->events()->create([
            'plan_id' => $this->planId(),
            'name' => 'Cup', 'slug' => 'cup-'.uniqid(), 'sport_type' => 'futsal',
            'start_date' => '2026-08-01', 'end_date' => '2026-08-05',
        ]);
        $category = $event->categories()->create([
            'name' => 'Umum', 'slug' => 'umum', 'tournament_format' => 'league', 'registration_fee' => 0, 'sort_order' => 0,
        ]);

        $this->actingAs($owner, 'api')
            ->postJson("/api/v1/organizations/{$org->id}/events/{$event->id}/registrations", [
                'category_id' => $category->id,
                'name' => 'Garuda FC',
                'contact_name' => 'Budi',
                'contact_phone' => '08123456789',
                'players' => [['full_name' => 'Andi', 'position' => 'pivot']],
            ])
            ->assertCreated();

        $futsal = Sport::where('slug', 'futsal')->firstOrFail();
        $keep = [
            ['position_key' => 'goalkeeper', 'label' => 'Kiper'],
            ['position_key' => 'anchor', 'label' => 'Anchor'],
            ['position_key' => 'flank', 'label' => 'Flank'],
        ];

        // Dropping 'pivot' would leave Andi holding a position nobody can name.
        $this->actingAs($admin, 'api')
            ->putJson("/api/v1/admin/sports/{$futsal->id}/positions", ['positions' => $keep])
            ->assertStatus(422);

        // Renaming it is the whole point — the roster stores the key, not the word.
        $this->actingAs($admin, 'api')
            ->putJson("/api/v1/admin/sports/{$futsal->id}/positions", [
                'positions' => [...$keep, ['position_key' => 'pivot', 'label' => 'Target Man']],
            ])
            ->assertOk();

        $futsal = collect($this->getJson('/api/v1/catalog')->json('data.sports'))
            ->firstWhere('slug', 'futsal');

        $this->assertSame(
            'Target Man',
            collect($futsal['positions'])->firstWhere('key', 'pivot')['label'],
        );
    }

    public function test_the_catalog_resolves_card_stat_keys_by_role(): void
    {
        // The suspension engine asks the catalog which stat is a booking, and it
        // has to get a straight "none" for a sport that doesn't book anyone —
        // otherwise the feature switches itself on where it can never fire.
        $this->assertSame('yellow_cards', Catalog::statKeyForRole('football', 'yellow'));
        $this->assertSame('red_cards', Catalog::statKeyForRole('football', 'red'));

        $this->assertNull(Catalog::statKeyForRole('badminton', 'yellow'));
        // Volleyball is the interesting one: squad-based and stat-tracking, yet
        // it has no card column.
        $this->assertNull(Catalog::statKeyForRole('volleyball', 'yellow'));
    }

    public function test_only_super_admin_can_manage_the_catalog(): void
    {
        $user = User::factory()->create();

        $this->actingAs($user, 'api')->getJson('/api/v1/admin/sports')->assertForbidden();
        $this->actingAs($user, 'api')
            ->postJson('/api/v1/admin/config-options', ['group' => 'sponsor_tier', 'key' => 'x', 'label' => 'X'])
            ->assertForbidden();
    }
}
