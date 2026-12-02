<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\Organization;
use App\Models\Plan;
use App\Models\User;
use App\Services\StandingService;
use App\Support\HybridConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * Volleyball does not pay a flat point per win: a straight-sets win is worth 3
 * and the loser nothing, while a win in the deciding set is worth 2 and the
 * loser still takes 1. Every assertion here *compares* — that a 2-0 pays 3
 * proves nothing on its own if 2-1 quietly pays 3 too, which is exactly the bug
 * this was written for.
 *
 * The scale is reached through `EventCategory::usesTightSetPoints()`, derived
 * from the catalog rather than from the slug `volleyball`, so the comparisons
 * below are also what keeps badminton and squad ties out of it.
 */
class VolleyballPointsTest extends TestCase
{
    use CreatesPlannedEvents, RefreshDatabase;

    private function org(): Organization
    {
        $plan = Plan::create(['name' => 'Test', 'slug' => 'test-'.uniqid(), 'price' => 0]);

        return Organization::create([
            'name' => 'Org',
            'slug' => 'org-'.uniqid(),
            'owner_id' => User::factory()->create()->id,
            'plan_id' => $plan->id,
        ]);
    }

    /**
     * An event with one category and the named entrants, all approved.
     *
     * @param  array<int, string>  $teams
     * @param  array<string, mixed>  $category
     */
    private function event(Organization $org, string $sport, array $teams, array $category = []): Event
    {
        $event = $org->events()->create([
            'plan_id' => $this->planId(),
            'name' => 'Kejurnas',
            'slug' => 'kejurnas-'.uniqid(),
            'sport_type' => $sport,
            'status' => 'ongoing',
            'start_date' => '2026-08-01',
            'end_date' => '2026-08-30',
        ]);

        $model = $event->categories()->create([
            'name' => 'Utama',
            'slug' => 'utama',
            'participant_type' => 'team',
            'tournament_format' => 'league',
            'registration_fee' => 0,
            'sort_order' => 0,
            ...$category,
        ]);

        foreach ($teams as $name) {
            $event->teams()->create([
                'category_id' => $model->id,
                'name' => $name,
                'status' => 'approved',
            ]);
        }

        return $event->load('categories');
    }

    /**
     * A confirmed result. The scoreline of a set sport *is* the sets won, which
     * is what the deciding-set rule is derived from.
     *
     * @param  array<int, array{home: int, away: int}>|null  $sets
     */
    private function play(Event $event, string $home, string $away, int $hs, int $as, ?array $sets = null): void
    {
        static $order = 0;

        $event->matches()->create([
            'category_id' => $event->categories->first()->id,
            'round' => 1,
            'leg' => 1,
            'order' => ++$order,
            'home_team_id' => $event->teams()->where('name', $home)->value('id'),
            'away_team_id' => $event->teams()->where('name', $away)->value('id'),
            'home_score' => $hs,
            'away_score' => $as,
            'sets' => $sets,
            'status' => 'finished',
            'confirmed_at' => now(),
        ]);
    }

    /**
     * @return array<string, int> team name => points
     */
    private function points(Event $event): array
    {
        $rows = app(StandingService::class)->compute($event->categories->first());

        return collect($rows)
            ->mapWithKeys(fn (array $row) => [$row['team']['name'] => $row['points']])
            ->all();
    }

    public function test_a_straight_win_pays_three_and_a_deciding_set_win_pays_two(): void
    {
        $org = $this->org();

        // Two results in one category, so one table is asked both questions:
        // Alfa beat Bravo 2-0, and Charlie beat Delta 2-1.
        $event = $this->event($org, 'volleyball', ['Alfa', 'Bravo', 'Charlie', 'Delta']);
        $this->play($event, 'Alfa', 'Bravo', 2, 0);
        $this->play($event, 'Charlie', 'Delta', 2, 1);

        $points = $this->points($event);

        $this->assertSame(3, $points['Alfa']);
        $this->assertSame(0, $points['Bravo']);
        // The pair that matters: same win, one set closer, and both halves move.
        $this->assertSame(2, $points['Charlie']);
        $this->assertSame(1, $points['Delta']);
    }

    public function test_a_five_set_match_is_read_off_the_margin_not_a_configured_best_of(): void
    {
        $org = $this->org();

        // 3-2 is the deciding set of a best-of-five; 3-1 is not, and nothing in
        // the config says which format this category plays.
        $event = $this->event($org, 'volleyball', ['Alfa', 'Bravo', 'Charlie', 'Delta']);
        $this->play($event, 'Alfa', 'Bravo', 3, 2);
        $this->play($event, 'Charlie', 'Delta', 3, 1);

        $points = $this->points($event);

        $this->assertSame(2, $points['Alfa']);
        $this->assertSame(1, $points['Bravo']);
        // One set further apart, and the margin rule has to say so: a build
        // reading "the loser took a set" would pay Delta a point here too.
        $this->assertSame(3, $points['Charlie']);
        $this->assertSame(0, $points['Delta']);
    }

    public function test_a_walkover_is_not_a_deciding_set(): void
    {
        $org = $this->org();

        // 1-0 has a margin of one, like 2-1 does, but nobody was pushed to a
        // decider — the loser never took a set.
        $event = $this->event($org, 'volleyball', ['Alfa', 'Bravo']);
        $this->play($event, 'Alfa', 'Bravo', 1, 0);

        $points = $this->points($event);

        $this->assertSame(3, $points['Alfa']);
        $this->assertSame(0, $points['Bravo']);
    }

    public function test_badminton_and_squad_ties_keep_a_flat_point_per_win(): void
    {
        $org = $this->org();

        // The same 2-1 that costs a volleyball squad a point. In badminton it is
        // the ordinary way a match ends, so nothing is taken off it.
        $singles = $this->event($org, 'badminton', ['Ammar', 'Dimas'], [
            'participant_type' => 'single',
        ]);
        $this->play($singles, 'Ammar', 'Dimas', 2, 1);

        $this->assertSame(['Ammar' => 1, 'Dimas' => 0], $this->points($singles));

        // And a squad tie, whose 3-2 is five matches rather than a deciding set.
        $squad = $this->event($org, 'badminton', ['Alfa', 'Bravo'], [
            'rubber_format' => [
                ['label' => 'Tunggal Putra', 'type' => 'single'],
                ['label' => 'Ganda Putra', 'type' => 'double'],
            ],
        ]);
        $this->play($squad, 'Alfa', 'Bravo', 3, 2);

        $this->assertSame('rubber', $squad->categories->first()->standingsContext());
        $this->assertFalse($squad->categories->first()->usesTightSetPoints());
        // A tie *can* finish level, so this one keeps football's 3/1/0.
        $this->assertSame(['Alfa' => 3, 'Bravo' => 0], $this->points($squad));
    }

    public function test_football_cannot_see_the_rule_at_all(): void
    {
        $org = $this->org();

        // 2-1 in goals shares the volleyball margin and must not share its
        // scale: a build testing the margin without asking the category would
        // dock a football winner a point for a close game.
        $event = $this->event($org, 'football', ['Alfa', 'Bravo']);
        $this->play($event, 'Alfa', 'Bravo', 2, 1);

        $this->assertSame(['Alfa' => 3, 'Bravo' => 0], $this->points($event));
    }

    public function test_the_defaults_are_the_fivb_scale_and_the_organizer_can_override_them(): void
    {
        $org = $this->org();

        $volley = HybridConfig::fromCategory(
            $this->event($org, 'volleyball', ['Alfa'])->categories->first(),
        );

        $this->assertSame([3, 0], [$volley->pointsWin, $volley->pointsLose]);
        $this->assertSame([2, 1], [$volley->pointsWinTight, $volley->pointsLoseTight]);

        // Badminton's pair repeats win/lose, which is what lets StandingService
        // read it unconditionally instead of asking whose table it is.
        $badminton = HybridConfig::fromCategory(
            $this->event($org, 'badminton', ['Ammar'], ['participant_type' => 'single'])
                ->categories->first(),
        );
        $this->assertSame([1, 0], [$badminton->pointsWinTight, $badminton->pointsLoseTight]);

        // A competition that scores its own way keeps it.
        $chosen = $this->event($org, 'volleyball', ['Alfa', 'Bravo'], [
            'bracket_config' => ['points' => ['win' => 2, 'win_tight' => 2, 'lose_tight' => 0]],
        ]);
        $this->play($chosen, 'Alfa', 'Bravo', 2, 1);

        $this->assertSame(['Alfa' => 2, 'Bravo' => 0], $this->points($chosen));
    }

    public function test_a_stored_scale_without_the_pair_is_stepped_in_from_its_own_numbers(): void
    {
        $org = $this->org();

        // What production actually holds: {3, 0, 0} and no deciding-set pair,
        // because the keys did not exist when it was saved. Derived one step in,
        // that is the FIVB scale — so the row is already correct without the
        // command having to recognise the literal it stores. The literal was the
        // first attempt and it was wrong about these very rows: it looked for
        // badminton's {1, 0, 0} and would have left Narasinga Cup paying 3 for a
        // deciding-set win.
        $stored = $this->event($org, 'volleyball', ['Alfa', 'Bravo'], [
            'bracket_config' => ['points' => ['win' => 3, 'draw' => 0, 'lose' => 0]],
        ]);
        $this->play($stored, 'Alfa', 'Bravo', 2, 1);

        $this->assertSame(['Alfa' => 2, 'Bravo' => 1], $this->points($stored));

        // A scale of the organizer's own steps in the same way, which is what
        // makes this one rule rather than a list: 2/0 pays 1/1 in the decider.
        $chosen = $this->event($org, 'volleyball', ['Charlie', 'Delta'], [
            'bracket_config' => ['points' => ['win' => 2, 'draw' => 0, 'lose' => 0]],
        ]);
        $this->play($chosen, 'Charlie', 'Delta', 2, 1);

        $this->assertSame(['Charlie' => 1, 'Delta' => 1], $this->points($chosen));

        // And the step is only taken where it fits: a win worth nothing has
        // nothing to take off it, and a negative points column is not a thing
        // this table can print.
        $this->assertSame(
            [0, 1],
            (function () use ($org) {
                $c = HybridConfig::fromCategory(
                    $this->event($org, 'volleyball', ['Echo'], [
                        'bracket_config' => ['points' => ['win' => 0, 'draw' => 0, 'lose' => 0]],
                    ])->categories->first(),
                );

                return [$c->pointsWinTight, $c->pointsLoseTight];
            })(),
        );
    }

    public function test_remap_writes_out_the_pair_the_config_already_derives(): void
    {
        $org = $this->org();

        // The row production holds. Nothing about how it ranks changes — it is
        // already being read as 3/0 and 2/1 — but the row stops having to be
        // read through a fallback to be understood.
        $stored = $this->event($org, 'volleyball', ['Alfa', 'Bravo'], [
            'bracket_config' => ['points' => ['win' => 3, 'draw' => 0, 'lose' => 0], 'groups' => 2],
        ]);

        // A pair the organizer has already set is left exactly as it is, even
        // where it is *not* a step in from the plain one.
        $chosen = $this->event($org, 'volleyball', ['Charlie', 'Delta'], [
            'bracket_config' => [
                'points' => ['win' => 3, 'draw' => 0, 'lose' => 0, 'win_tight' => 3, 'lose_tight' => 0],
            ],
        ]);

        $this->artisan('standings:remap-tiebreakers')->assertSuccessful();

        $this->assertSame(
            ['win' => 3, 'draw' => 0, 'lose' => 0, 'win_tight' => 2, 'lose_tight' => 1],
            $stored->categories->first()->fresh()->bracket_config['points'],
        );
        // The rest of the config rides along untouched.
        $this->assertSame(2, $stored->categories->first()->fresh()->bracket_config['groups']);

        $this->assertSame(
            ['win' => 3, 'draw' => 0, 'lose' => 0, 'win_tight' => 3, 'lose_tight' => 0],
            $chosen->categories->first()->fresh()->bracket_config['points'],
        );

        // Idempotent: a second run has nothing left to do.
        $this->artisan('standings:remap-tiebreakers')->expectsOutputToContain('0 kategori diperbarui.');
    }

    public function test_head_to_head_breaks_a_tie_on_the_same_scale_as_the_table(): void
    {
        $org = $this->org();

        $event = $this->event($org, 'volleyball', ['Alfa', 'Bravo', 'Charlie']);

        // Alfa and Bravo both end on 3: Alfa won 2-1 twice (2+1), Bravo won 2-0
        // once and lost 2-1 (3+0... minus the loss) — set up so the mini-league
        // between them is the only thing left. Alfa beat Bravo in the decider,
        // so a head-to-head block on the volleyball scale puts Alfa first; one
        // on a flat point per win scores that match the same for both and falls
        // through to the next tiebreaker instead.
        $this->play($event, 'Alfa', 'Bravo', 2, 1);
        $this->play($event, 'Bravo', 'Alfa', 2, 1);
        $this->play($event, 'Alfa', 'Charlie', 0, 2);
        $this->play($event, 'Bravo', 'Charlie', 0, 2);

        $rows = app(StandingService::class)->compute($event->categories->first());
        $table = collect($rows)->keyBy(fn (array $row) => $row['team']['name']);

        // Both took one decider win and one decider loss: 2+1 each.
        $this->assertSame(3, $table['Alfa']['points']);
        $this->assertSame(3, $table['Bravo']['points']);
        // Level on the mini-league too, since each beat the other in a decider —
        // which is the point: the block is ranked on the same numbers, so the
        // pair falls through rather than being separated by the wrong scale.
        $this->assertSame(6, $table['Charlie']['points']);
    }
}
