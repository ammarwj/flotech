<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\GameMatch;
use App\Models\Organization;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * Stat columns that run both ways — basketball's efisiensi and index.
 *
 * Every test here **compares two columns of the same payload**, because that is
 * the only thing that can tell the right build from either wrong one: a flat
 * `min:0` refuses a real −4, and a flat `min:-999` accepts −3 rebounds in the
 * column beside it. Asserting one column alone passes against both.
 *
 * The floor is read off `sport_stats.allows_negative` through
 * Catalog::statFloor(), never a stat_key literal — an admin renames keys from
 * /admin/sports, and a build keyed on `efficiency` would silently lose the minus
 * sign the day somebody renames it.
 */
class NegativeStatTest extends TestCase
{
    use CreatesPlannedEvents, RefreshDatabase;

    private User $user;

    private Organization $organization;

    protected function setUp(): void
    {
        parent::setUp();

        $this->user = User::factory()->create();
        $this->organization = $this->orgFor($this->user);
    }

    private function event(string $sport = 'basketball'): Event
    {
        $event = $this->organization->events()->create([
            'plan_id' => $this->planId(),
            'name' => 'Basket Cup',
            'slug' => 'basket-cup-'.uniqid(),
            'sport_type' => $sport,
            'status' => 'open',
            'start_date' => '2026-08-01',
            'end_date' => '2026-08-30',
        ]);

        $event->categories()->create([
            'name' => 'Umum',
            'slug' => 'umum',
            'tournament_format' => 'league',
            'registration_fee' => 0,
            'sort_order' => 0,
        ]);

        return $event->load('categories');
    }

    /**
     * A played fixture plus the home squad's one player.
     *
     * @return array{0: GameMatch, 1: string, 2: string} match, team id, player id
     */
    private function scene(Event $event): array
    {
        $category = $event->categories->first();

        $teams = collect(['Elang BC', 'Garuda BC'])->map(fn ($name) => $event->teams()->create([
            'category_id' => $category->id,
            'name' => $name,
            'status' => 'approved',
            'contact_name' => 'PIC',
            'contact_phone' => '0800',
        ]));

        $player = $teams[0]->players()->create(['full_name' => 'Dimas', 'jersey_number' => '7']);
        $teams[1]->players()->create(['full_name' => 'Lawan', 'jersey_number' => '9']);

        $match = GameMatch::create([
            'event_id' => $event->id,
            'category_id' => $category->id,
            'round' => 1,
            'order' => 0,
            'leg' => 1,
            'home_team_id' => $teams[0]->id,
            'away_team_id' => $teams[1]->id,
        ]);

        return [$match, $teams[0]->id, $player->id];
    }

    /**
     * @param  array<int, array<string, mixed>>  $stats
     */
    private function save(GameMatch $match, array $stats): \Illuminate\Testing\TestResponse
    {
        return $this->actingAs($this->user, 'api')
            ->putJson("/api/v1/organizations/{$this->organization->id}/matches/{$match->id}/stats", [
                'stats' => $stats,
            ]);
    }

    // ---- tests ----

    public function test_a_negative_efisiensi_saves_while_a_negative_rebound_is_refused(): void
    {
        [$match, , $player] = $this->scene($this->event());

        $this->save($match, [
            ['player_id' => $player, 'stat_key' => 'efficiency', 'value' => -4],
        ])->assertOk();

        $this->assertDatabaseHas('player_match_stats', [
            'match_id' => $match->id,
            'player_id' => $player,
            'stat_key' => 'efficiency',
            'value' => -4,
        ]);

        // The column beside it, same payload shape, same magnitude: a build with
        // one floor for the whole sport passes the assertion above and fails
        // here, which is the only way to tell the two apart.
        $this->save($match, [
            ['player_id' => $player, 'stat_key' => 'rebounds', 'value' => -3],
        ])->assertStatus(422)->assertJsonValidationErrors('stats.0.value');

        $this->assertDatabaseMissing('player_match_stats', [
            'match_id' => $match->id,
            'stat_key' => 'rebounds',
        ]);
    }

    public function test_index_runs_both_ways_in_one_save(): void
    {
        [$match, , $player] = $this->scene($this->event());

        // Both two-way columns in one request, one each side of zero: a build
        // that clamps on the way in stores 0 and still answers 200.
        $this->save($match, [
            ['player_id' => $player, 'stat_key' => 'index_rating', 'value' => -7],
            ['player_id' => $player, 'stat_key' => 'efficiency', 'value' => 12],
        ])->assertOk();

        $this->assertSame(
            -7,
            (int) $match->stats()->where('stat_key', 'index_rating')->value('value'),
        );
        $this->assertSame(
            12,
            (int) $match->stats()->where('stat_key', 'efficiency')->value('value'),
        );
    }

    /**
     * Zero still drops the row, and that is what separates "empty the box" from
     * "type a minus". The old filter was `value < 1`, which did both — a save
     * that reported success and stored nothing.
     */
    public function test_zero_drops_the_row_but_a_negative_one_survives(): void
    {
        [$match, , $player] = $this->scene($this->event());

        $this->save($match, [
            ['player_id' => $player, 'stat_key' => 'efficiency', 'value' => -4],
            ['player_id' => $player, 'stat_key' => 'index_rating', 'value' => 0],
        ])->assertOk();

        $this->assertDatabaseHas('player_match_stats', [
            'match_id' => $match->id,
            'stat_key' => 'efficiency',
            'value' => -4,
        ]);
        $this->assertDatabaseMissing('player_match_stats', [
            'match_id' => $match->id,
            'stat_key' => 'index_rating',
        ]);
    }

    /**
     * A sport whose columns are all one-way keeps the plain floor. Compared
     * against basketball above rather than asserted alone: a build that lost the
     * flag entirely would pass a lone "football refuses −2".
     */
    public function test_a_sport_with_no_two_way_column_refuses_every_negative(): void
    {
        [$match, , $player] = $this->scene($this->event('mini_soccer'));

        $this->save($match, [
            ['player_id' => $player, 'stat_key' => 'goals', 'value' => -2],
        ])->assertStatus(422)->assertJsonValidationErrors('stats.0.value');
    }

    /**
     * The flag travels with the catalog, so a column an admin flips today runs
     * both ways on the next request — the same "no deploy" promise `role` keeps.
     *
     * Compared in both directions in one test: flipping it on must open the
     * column *and* leave the floor where it was before, otherwise the assertion
     * is really about the seeder rather than about the flag.
     */
    public function test_the_floor_follows_the_admins_flag(): void
    {
        $event = $this->event();
        [$match, , $player] = $this->scene($event);

        $this->save($match, [
            ['player_id' => $player, 'stat_key' => 'rebounds', 'value' => -3],
        ])->assertStatus(422);

        $admin = User::factory()->create(['role' => 'super_admin']);
        $sport = \App\Models\Sport::where('slug', 'basketball')->firstOrFail();

        // Through the endpoint, not the model: the sync contract drops whatever
        // is not sent, so this also proves the flag survives a round trip.
        $this->actingAs($admin, 'api')
            ->putJson("/api/v1/admin/sports/{$sport->id}/stats", [
                'stats' => [
                    ['stat_key' => 'points', 'label' => 'Poin', 'short' => 'PTS', 'role' => 'goal'],
                    ['stat_key' => 'rebounds', 'label' => 'Rebound', 'short' => 'REB', 'allows_negative' => true],
                ],
            ])
            ->assertOk()
            ->assertJsonPath('data.stats.1.allows_negative', true)
            ->assertJsonPath('data.stats.0.allows_negative', false);

        $this->actingAs($this->user, 'api')
            ->putJson("/api/v1/organizations/{$this->organization->id}/matches/{$match->id}/stats", [
                'stats' => [['player_id' => $player, 'stat_key' => 'rebounds', 'value' => -3]],
            ])
            ->assertOk();

        // And the column that was *not* flipped still refuses one, so the flip
        // opened a column rather than the sport.
        $this->actingAs($this->user, 'api')
            ->putJson("/api/v1/organizations/{$this->organization->id}/matches/{$match->id}/stats", [
                'stats' => [['player_id' => $player, 'stat_key' => 'points', 'value' => -5]],
            ])
            ->assertStatus(422);
    }

    /**
     * The bench may only ever be given a card, and no card runs negative — so
     * the official half keeps its plain floor whatever the player half allows.
     */
    public function test_the_bench_floor_stays_at_zero(): void
    {
        $event = $this->event('mini_soccer');
        [$match, $teamId] = $this->scene($event);

        $official = \App\Models\Team::find($teamId)->officials()->create([
            'full_name' => 'Pelatih',
            'role' => 'head_coach',
            'sort_order' => 0,
        ]);

        $this->save($match, [])->assertOk();

        $this->actingAs($this->user, 'api')
            ->putJson("/api/v1/organizations/{$this->organization->id}/matches/{$match->id}/stats", [
                'stats' => [],
                'official_stats' => [
                    ['team_official_id' => $official->id, 'stat_key' => 'yellow_cards', 'value' => -1],
                ],
            ])
            ->assertStatus(422)
            ->assertJsonValidationErrors('official_stats.0.value');
    }
}
