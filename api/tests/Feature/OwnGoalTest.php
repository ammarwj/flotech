<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\GameMatch;
use App\Models\Organization;
use App\Models\Sport;
use App\Models\User;
use App\Services\Catalog;
use App\Services\MatchReportService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * Own goals in the three football codes, and the one piece of arithmetic they
 * add: a goal recorded by one squad that counts for the **other**.
 *
 * Every test here **compares the two directions**, because that is the only
 * shape that can fail honestly. A suite that records one own goal and asserts
 * "the tally moved" passes against a build that credits it to the squad that
 * scored it — which is the whole bug — and asserting a single assist ceiling
 * passes against a build that reads the raw scoreline.
 *
 * The sport is `football` from the seeder, never a synthetic one with
 * hand-written stats: the own-goal column is catalogue data, and the
 * `platform_fee_percent` affair is what twelve green tests on invented plans
 * cost last time.
 */
class OwnGoalTest extends TestCase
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

    // ---- fixtures ----

    private function event(string $sport = 'football'): Event
    {
        $event = $this->eventOn($this->org, attrs: [
            'sport_type' => $sport,
            'registration_open' => now()->subDay(),
            'registration_close' => now()->addDays(10),
            // Two-player squads, so football's real eleven cannot be met. The
            // event override is SquadRules' third layer doing its job rather
            // than the rule being loosened for the test.
            'rules_config' => ['squad' => ['starters' => 1, 'max_substitutes' => 5]],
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

    private function categoryId(Event $event): string
    {
        return $event->categories->first()->id;
    }

    /**
     * @param  array<int, string>  $players
     * @return array{id: string, players: array<string, string>}
     */
    private function team(Event $event, string $name, array $players): array
    {
        $manager = User::factory()->create();

        $data = $this->actingAs($manager, 'api')
            ->postJson("/api/v1/public/events/{$this->org->slug}/{$event->slug}/register", [
                'category_id' => $this->categoryId($event),
                'name' => $name,
                'contact_name' => 'Andi',
                'contact_phone' => '08123456789',
                'players' => array_map(
                    fn (string $p, int $i) => ['full_name' => $p, 'jersey_number' => (string) ($i + 1)],
                    $players,
                    array_keys($players),
                ),
                'officials' => [['full_name' => $name.' Coach', 'role' => 'head_coach']],
            ])
            ->assertCreated()
            ->json('data.team');

        $this->actingAs($this->owner, 'api')
            ->patchJson("/api/v1/organizations/{$this->org->id}/events/{$event->id}/registrations/{$data['id']}", [
                'status' => 'approved',
            ])
            ->assertOk();

        return [
            'id' => $data['id'],
            'players' => collect($data['players'])->pluck('id', 'full_name')->all(),
        ];
    }

    private function fixture(Event $event, string $home, string $away): string
    {
        return $this->actingAs($this->owner, 'api')
            ->postJson("/api/v1/organizations/{$this->org->id}/events/{$event->id}/categories/{$this->categoryId($event)}/matches", [
                'home_team_id' => $home,
                'away_team_id' => $away,
                'scheduled_at' => '2026-08-01 10:00:00',
            ])
            ->assertCreated()
            ->json('data.id');
    }

    /** The owner administers the org, so this signs the result off in one call. */
    private function finish(string $matchId, int $home, int $away): void
    {
        $this->actingAs($this->owner, 'api')
            ->patchJson("/api/v1/organizations/{$this->org->id}/matches/{$matchId}", [
                'status' => 'finished', 'home_score' => $home, 'away_score' => $away,
            ])
            ->assertOk();
    }

    /**
     * Save stats through the organizer's own door, the way they are really
     * written.
     *
     * @param  array<int, array{player_id: string, stat_key: string, value: int}>  $rows
     */
    private function stats(string $matchId, array $rows)
    {
        return $this->actingAs($this->owner, 'api')
            ->putJson("/api/v1/organizations/{$this->org->id}/matches/{$matchId}/stats", ['stats' => $rows]);
    }

    // ---- the catalogue ----

    public function test_only_the_football_codes_get_an_own_goal_column(): void
    {
        // Compared across four sports in one assertion run: a build that gives
        // every running-score sport the column passes a lone "football has it",
        // and basket is the one that proves the gate is not `scoring = 'goal'`.
        $this->assertSame('own_goals', Catalog::statKeyForRole('football', 'own_goal'));
        $this->assertSame('own_goals', Catalog::statKeyForRole('futsal', 'own_goal'));
        $this->assertSame('own_goals', Catalog::statKeyForRole('mini_soccer', 'own_goal'));

        // Basket is scored the same way football is and still has no own goal.
        $this->assertNull(Catalog::statKeyForRole('basketball', 'own_goal'));
        $this->assertNull(Catalog::statKeyForRole('volleyball', 'own_goal'));
    }

    public function test_the_own_goal_column_is_last_and_carries_no_fair_play_weight(): void
    {
        $columns = Catalog::statColumns('football');
        $keys = array_column($columns, 'key');

        // Last, and compared against the primary: the lowest sort_order is what
        // the leaderboard ranks by, so a column slipped ahead of Gol would
        // silently re-rank every football table in flight.
        $this->assertSame('goals', $keys[0]);
        $this->assertSame('own_goals', end($keys));

        // Not a booking. An own goal is a misfortune, and the fair-play
        // tiebreaker is a separate question from the scoreboard — compared
        // against the red card, which does weigh.
        $weights = Catalog::fairPlayWeights('football');
        $this->assertArrayNotHasKey('own_goals', $weights);
        $this->assertSame(3, $weights['red_cards']);
    }

    /**
     * `2026_12_01_110000_add_own_goal_stat_to_football_codes` — the column on a
     * database that was already running.
     *
     * Needed because every other test here is satisfied by SportSeeder, which
     * the suite runs: without this the migration could do nothing at all and the
     * file above would stay green while production never got the column.
     */
    public function test_the_migration_adds_the_column_once_and_leaves_an_admins_label_alone(): void
    {
        $migrate = fn () => (require __DIR__.'/../../database/migrations/2026_12_01_110000_add_own_goal_stat_to_football_codes.php')->up();

        $sportId = DB::table('sports')->where('slug', 'football')->value('id');

        // Back to the pre-migration state: the seeder has already put the column
        // there, so the only way to watch the migration work is to take it away.
        // Renamed rather than restored afterwards, because the label is the half
        // an admin owns.
        DB::table('sport_stats')->where('sport_id', $sportId)->where('role', 'own_goal')->delete();
        Catalog::flush();
        $this->assertNull(Catalog::statKeyForRole('football', 'own_goal'));

        $migrate();
        Catalog::flush();

        $this->assertSame('own_goals', Catalog::statKeyForRole('football', 'own_goal'));
        // Appended, never slipped ahead of the primary stat — the same thing the
        // seeder's ordering promises, now proven on the other path.
        $keys = array_column(Catalog::statColumns('football'), 'key');
        $this->assertSame('goals', $keys[0]);
        $this->assertSame('own_goals', end($keys));

        DB::table('sport_stats')
            ->where('sport_id', $sportId)
            ->where('stat_key', 'own_goals')
            ->update(['label' => 'Gol Sendiri']);

        $migrate();

        // Idempotent, and the comparison is what proves it: a second run that
        // re-upserted the row would restore the catalogue label and silently
        // undo the rename, while a run that inserted again would double the
        // column. Counting rows alone misses the first.
        $rows = DB::table('sport_stats')->where('sport_id', $sportId)->where('role', 'own_goal')->get();
        $this->assertCount(1, $rows);
        $this->assertSame('Gol Sendiri', $rows->first()->label);
    }

    // ---- the arithmetic ----

    public function test_an_own_goal_counts_for_the_other_team_in_the_assist_ceiling(): void
    {
        $event = $this->event();
        $home = $this->team($event, 'Garuda FC', ['Budi', 'Sigit']);
        $away = $this->team($event, 'Rajawali United', ['Lawan', 'Bek Lawan']);

        $matchId = $this->fixture($event, $home['id'], $away['id']);
        // 2-0 to the home side, one of them off an away defender's shin: the
        // home squad scored one, the away squad put one past itself.
        $this->finish($matchId, home: 2, away: 0);

        $rows = fn (int $assists) => [
            ['player_id' => $home['players']['Budi'], 'stat_key' => 'goals', 'value' => 1],
            ['player_id' => $home['players']['Sigit'], 'stat_key' => 'assists', 'value' => $assists],
            ['player_id' => $away['players']['Bek Lawan'], 'stat_key' => 'own_goals', 'value' => 1],
        ];

        // The pair that makes this honest. The home side's scoreline is 2, but
        // only one of those goals was scored by one of its players, so the
        // second one cannot have been assisted — a build reading the scoreline
        // raw accepts this.
        $this->stats($matchId, $rows(2))
            ->assertStatus(422)
            ->assertJsonStructure(['errors' => ['assists']]);

        // And one assist, on the goal a teammate really did score, goes through.
        $this->stats($matchId, $rows(1))->assertOk();
    }

    public function test_the_own_goal_is_stored_against_the_player_who_scored_it(): void
    {
        $event = $this->event();
        $home = $this->team($event, 'Garuda FC', ['Budi']);
        $away = $this->team($event, 'Rajawali United', ['Bek Lawan']);

        $matchId = $this->fixture($event, $home['id'], $away['id']);
        $this->finish($matchId, home: 1, away: 0);

        $this->stats($matchId, [
            ['player_id' => $away['players']['Bek Lawan'], 'stat_key' => 'own_goals', 'value' => 1],
        ])->assertOk();

        $match = GameMatch::with('stats')->findOrFail($matchId);
        $row = $match->stats->firstWhere('stat_key', 'own_goals');

        // The row belongs to the squad that conceded it — only the *reading* of
        // it crosses over, never the row. Compared against the match's home
        // side, because storing it under the beneficiary is exactly the shortcut
        // that would make every other reader wrong.
        $this->assertNotNull($row);
        $this->assertSame($away['id'], $row->team_id);
        $this->assertNotSame($home['id'], $row->team_id);
        $this->assertSame($away['players']['Bek Lawan'], $row->player_id);
    }

    public function test_an_own_goal_does_not_raise_its_own_sides_assist_ceiling(): void
    {
        $event = $this->event();
        $home = $this->team($event, 'Garuda FC', ['Budi', 'Sigit']);
        $away = $this->team($event, 'Rajawali United', ['Lawan']);

        $matchId = $this->fixture($event, $home['id'], $away['id']);
        // 0-1: the only goal of the match is the home side's own.
        $this->finish($matchId, home: 0, away: 1);

        // The other direction of the same rule. The home squad put one past
        // itself, so it has nothing to assist — a build that counted an own goal
        // towards its scorer's own side would let this assist through.
        $this->stats($matchId, [
            ['player_id' => $home['players']['Budi'], 'stat_key' => 'own_goals', 'value' => 1],
            ['player_id' => $home['players']['Sigit'], 'stat_key' => 'assists', 'value' => 1],
        ])->assertStatus(422);

        // And the comparison: the same assist is fine the moment a teammate
        // actually scores, which is what tells a correct ceiling from a ceiling
        // of zero.
        $this->finish($matchId, home: 1, away: 1);
        $this->stats($matchId, [
            ['player_id' => $home['players']['Budi'], 'stat_key' => 'goals', 'value' => 1],
            ['player_id' => $home['players']['Sigit'], 'stat_key' => 'assists', 'value' => 1],
        ])->assertOk();
    }

    public function test_a_sport_without_the_column_keeps_the_arithmetic_it_had(): void
    {
        $event = $this->event('basketball');
        $home = $this->team($event, 'Elang BC', ['Budi', 'Sigit']);
        $away = $this->team($event, 'Garuda BC', ['Lawan']);

        $matchId = $this->fixture($event, $home['id'], $away['id']);
        $this->finish($matchId, home: 2, away: 0);

        // Basket has no own-goal column, so the ceiling is the scoreline and
        // nothing is crossed over. The pair: two assists on a 2-point scoreline
        // pass, three do not — a build that subtracted a phantom own goal would
        // refuse the first.
        $this->stats($matchId, [
            ['player_id' => $home['players']['Budi'], 'stat_key' => 'points', 'value' => 2],
            ['player_id' => $home['players']['Sigit'], 'stat_key' => 'assists', 'value' => 2],
        ])->assertOk();

        $this->stats($matchId, [
            ['player_id' => $home['players']['Budi'], 'stat_key' => 'points', 'value' => 2],
            ['player_id' => $home['players']['Sigit'], 'stat_key' => 'assists', 'value' => 3],
        ])->assertStatus(422);
    }

    // ---- the surfaces ----

    public function test_the_editor_payload_offers_the_column_to_the_squad_but_never_to_the_bench(): void
    {
        $event = $this->event();
        $home = $this->team($event, 'Garuda FC', ['Budi']);
        $away = $this->team($event, 'Rajawali United', ['Lawan']);

        $matchId = $this->fixture($event, $home['id'], $away['id']);

        $data = $this->actingAs($this->owner, 'api')
            ->getJson("/api/v1/organizations/{$this->org->id}/matches/{$matchId}/stats")
            ->assertOk()
            ->json('data');

        // Compared across the two lists of one payload: a coach cannot put the
        // ball in their own net, so the bench's columns stay the two cards. A
        // build that widened `card_columns` to "everything but goals" passes an
        // assertion that the squad has the column.
        $this->assertContains('own_goals', array_column($data['columns'], 'key'));
        $this->assertSame(
            ['yellow_cards', 'red_cards'],
            array_column($data['card_columns'], 'key'),
        );
    }

    public function test_an_official_may_not_be_given_an_own_goal(): void
    {
        $event = $this->event();
        $home = $this->team($event, 'Garuda FC', ['Budi']);
        $away = $this->team($event, 'Rajawali United', ['Lawan']);

        $matchId = $this->fixture($event, $home['id'], $away['id']);

        $coachId = GameMatch::findOrFail($matchId)->homeTeam->officials->first()->id;

        // Refused rather than silently dropped, and compared against the card
        // the bench may carry — a build that refused everything for officials
        // passes the first half alone.
        $this->actingAs($this->owner, 'api')
            ->putJson("/api/v1/organizations/{$this->org->id}/matches/{$matchId}/stats", [
                'stats' => [],
                'official_stats' => [
                    ['team_official_id' => $coachId, 'stat_key' => 'own_goals', 'value' => 1],
                ],
            ])
            ->assertStatus(422);

        $this->actingAs($this->owner, 'api')
            ->putJson("/api/v1/organizations/{$this->org->id}/matches/{$matchId}/stats", [
                'stats' => [],
                'official_stats' => [
                    ['team_official_id' => $coachId, 'stat_key' => 'yellow_cards', 'value' => 1],
                ],
            ])
            ->assertOk();
    }

    public function test_the_report_lists_own_goals_separately_from_the_scorers(): void
    {
        Notification::fake();

        $event = $this->event();
        $home = $this->team($event, 'Garuda FC', ['Budi']);
        $away = $this->team($event, 'Rajawali United', ['Bek Lawan']);

        $matchId = $this->fixture($event, $home['id'], $away['id']);
        $this->finish($matchId, home: 2, away: 0);

        $this->stats($matchId, [
            ['player_id' => $home['players']['Budi'], 'stat_key' => 'goals', 'value' => 1],
            ['player_id' => $away['players']['Bek Lawan'], 'stat_key' => 'own_goals', 'value' => 1],
        ])->assertOk();

        $html = app(MatchReportService::class)->html(GameMatch::findOrFail($matchId));

        $scorers = $this->tableFor($html, 'Daftar Pencetak Gol');
        $ownGoals = $this->tableFor($html, 'Daftar Gol Bunuh Diri');

        // The two lists do not share a source, and that is the comparison: the
        // defender under "Daftar Pencetak Gol" would claim a goal they scored
        // against themselves, and asserting the own-goal table exists passes on
        // a sheet that prints the same names in both.
        $this->assertStringContainsString('Budi', $scorers);
        $this->assertStringNotContainsString('Bek Lawan', $scorers);
        $this->assertStringContainsString('Bek Lawan', $ownGoals);
        $this->assertStringNotContainsString('Budi', $ownGoals);

        // The own-goal list never names the bench, so its second column is a
        // shirt number — printing a jabatan under "NPG" sends the reader looking
        // for a number that is not there. Compared against a card list, which
        // does carry one.
        $this->assertStringContainsString('NPG / Jabatan', $this->tableFor($html, 'Daftar Kartu Kuning'));
        $this->assertStringNotContainsString('NPG / Jabatan', $ownGoals);
    }

    public function test_a_sport_without_the_column_prints_no_own_goal_table(): void
    {
        Notification::fake();

        $event = $this->event();
        $home = $this->team($event, 'Garuda FC', ['Budi']);
        $away = $this->team($event, 'Rajawali United', ['Lawan']);

        $matchId = $this->fixture($event, $home['id'], $away['id']);
        $this->finish($matchId, home: 1, away: 0);

        $football = app(MatchReportService::class)->html(GameMatch::findOrFail($matchId));
        $this->assertStringContainsString('Daftar Gol Bunuh Diri', $football);

        // Drop the column the way an admin would at /admin/sports. The list is
        // keyed off the role, so it follows the catalogue — and the comparison
        // is what proves it, because "no own-goal table" also holds on a
        // template that never had one.
        Sport::where('slug', $event->sport_type)->firstOrFail()
            ->stats()->where('role', 'own_goal')->delete();
        Catalog::flush();

        $without = app(MatchReportService::class)->html(GameMatch::findOrFail($matchId)->fresh());

        $this->assertStringNotContainsString('Daftar Gol Bunuh Diri', $without);
        // Scoring survives: the gate is per role, not a blanket switch.
        $this->assertStringContainsString('Daftar Pencetak Gol', $without);
    }

    /** The slice of HTML one filing table occupies. */
    private function tableFor(string $html, string $title): string
    {
        $at = strpos($html, $title);
        $this->assertNotFalse($at, "Tabel {$title} tidak ada di lembar.");

        $close = strpos($html, '</table>', $at);

        return substr($html, $at, $close - $at);
    }
}
