<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\GameMatch;
use App\Models\Organization;
use App\Models\Plan;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesPlannedEvents;
use Tests\TestCase;

/**
 * Tautan siaran satu laga — field kedua yang numpang di pintu tulis jadwal,
 * dengan aturan yang sama persis dengan `notes` (lihat MatchNotesTest).
 *
 * Yang **beda** dari catatan, dan yang karena itu diuji di sini alih-alih
 * disalin dari sana: nilai ini dirender sebagai `href` di halaman yang dibaca
 * orang asing. Jadi skemanya bagian dari kontrak, bukan kosmetik — `url` milik
 * Laravel meloloskan `javascript:`, yang mengeksekusi saat diklik.
 *
 * Tiap-tiapnya diuji dengan **membandingkan**, bukan satu assert tunggal: build
 * yang menolak semua tautan dan build yang menerima semuanya masing-masing
 * lolos separuh test yang ditulis sebelah-menyebelah.
 */
class MatchStreamLinkTest extends TestCase
{
    use CreatesPlannedEvents, RefreshDatabase;

    private const LINK = 'https://youtube.com/live/abc123';

    private function org(User $owner): Organization
    {
        $plan = Plan::create(['name' => 'Test', 'slug' => 'test-'.uniqid(), 'price' => 0]);

        return Organization::create([
            'name' => 'Org', 'slug' => 'org-'.uniqid(), 'owner_id' => $owner->id, 'plan_id' => $plan->id,
        ]);
    }

    private function leagueEvent(Organization $org): Event
    {
        $event = $org->events()->create([
            'plan_id' => $this->planId(),
            'name' => 'League Cup',
            'slug' => 'league-cup-'.uniqid(),
            'sport_type' => 'mini_soccer',
            'status' => 'open',
            'start_date' => '2026-08-01',
            'end_date' => '2026-08-30',
        ]);

        $category = $event->categories()->create([
            'name' => 'Umum',
            'slug' => 'umum',
            'tournament_format' => 'league',
            'registration_fee' => 0,
            'sort_order' => 0,
        ]);

        foreach (range(1, 2) as $i) {
            $event->teams()->create([
                'category_id' => $category->id,
                'name' => 'Team '.$i,
                'status' => 'approved',
                'contact_name' => 'PIC',
                'contact_phone' => '0800',
            ]);
        }

        return $event->load('categories');
    }

    private function fixture(Event $event): GameMatch
    {
        [$home, $away] = $event->teams()->orderBy('name')->pluck('id')->all();

        return $event->matches()->create([
            'category_id' => $event->categories->first()->id,
            'round' => 1,
            'order' => 1,
            'home_team_id' => $home,
            'away_team_id' => $away,
            'status' => 'scheduled',
            'scheduled_at' => '2026-08-05T08:00:00Z',
            'venue' => 'Lapangan A',
        ]);
    }

    private function scheduleUrl(Organization $org, GameMatch $match): string
    {
        return "/api/v1/organizations/{$org->id}/matches/{$match->id}/schedule";
    }

    // ---- tests ----

    public function test_a_stream_link_is_stored_and_published_to_the_public_schedule(): void
    {
        $user = User::factory()->create();
        $org = $this->org($user);
        $event = $this->leagueEvent($org);
        $match = $this->fixture($event);

        $this->actingAs($user, 'api')
            ->patchJson($this->scheduleUrl($org, $match), [
                'scheduled_at' => '2026-08-05T08:00:00Z',
                'venue' => 'Lapangan A',
                'stream_url' => self::LINK,
            ])
            ->assertOk()
            ->assertJsonPath('data.stream_url', self::LINK);

        $this->assertSame(self::LINK, $match->fresh()->stream_url);

        // Publishing it once is what makes it reach visitors: the public
        // schedule reads the same resource, exactly as the note does.
        $category = $event->categories->first();
        $this->getJson("/api/v1/public/events/{$org->slug}/{$event->slug}/categories/{$category->slug}/matches")
            ->assertOk()
            ->assertJsonPath('data.0.stream_url', self::LINK);
    }

    /**
     * The one rule that is this field's own: it is rendered as an `href`, and
     * `javascript:` runs when a visitor clicks it.
     *
     * Compared against a real link in the same test — a build with no scheme
     * check passes "the YouTube link is stored", and a build that refuses
     * everything passes "the javascript: link is refused". Only the pair tells
     * them apart.
     */
    public function test_a_javascript_link_is_refused_while_an_https_one_is_accepted(): void
    {
        $user = User::factory()->create();
        $org = $this->org($user);
        $event = $this->leagueEvent($org);
        $match = $this->fixture($event);

        $payload = ['scheduled_at' => '2026-08-05T08:00:00Z', 'venue' => 'Lapangan A'];

        $this->actingAs($user, 'api')
            ->patchJson($this->scheduleUrl($org, $match), [...$payload, 'stream_url' => self::LINK])
            ->assertOk();
        $this->assertSame(self::LINK, $match->fresh()->stream_url);

        foreach ([
            'javascript:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            // No scheme at all: `href="youtube.com/live/x"` resolves against
            // our own origin and 404s on a page the visitor was sent to watch.
            'youtube.com/live/abc123',
        ] as $bad) {
            $this->actingAs($user, 'api')
                ->patchJson($this->scheduleUrl($org, $match), [...$payload, 'stream_url' => $bad])
                ->assertStatus(422)
                ->assertJsonValidationErrors('stream_url');
        }

        // And the refusals left the good link where it was — a 422 that has
        // already overwritten the row looks identical from the outside.
        $this->assertSame(self::LINK, $match->fresh()->stream_url);
    }

    /**
     * Full-replace, the same semantics `venue` and `notes` already carry: an
     * omitted key clears the link. That is how a stream that has ended comes
     * off the public card.
     */
    public function test_an_omitted_key_clears_the_link(): void
    {
        $user = User::factory()->create();
        $org = $this->org($user);
        $event = $this->leagueEvent($org);
        $match = $this->fixture($event);

        $payload = ['scheduled_at' => '2026-08-05T08:00:00Z', 'venue' => 'Lapangan A'];

        $this->actingAs($user, 'api')
            ->patchJson($this->scheduleUrl($org, $match), [...$payload, 'stream_url' => self::LINK])
            ->assertOk();
        $this->assertSame(self::LINK, $match->fresh()->stream_url);

        $this->actingAs($user, 'api')
            ->patchJson($this->scheduleUrl($org, $match), $payload)
            ->assertOk()
            ->assertJsonPath('data.stream_url', null);
        $this->assertNull($match->fresh()->stream_url);
    }

    /**
     * The proof there is a single write door. `MatchResultService::payloadFrom()`
     * writes its payload as-is and never mentions the link, so saving a score
     * has to leave it alone. Asserting "the score saved" alone stays green while
     * every result entry wipes the stream link off the card mid-tournament —
     * exactly when it is being watched.
     */
    public function test_saving_a_result_leaves_the_stream_link_intact(): void
    {
        $user = User::factory()->create();
        $org = $this->org($user);
        $event = $this->leagueEvent($org);
        $match = $this->fixture($event);

        $this->actingAs($user, 'api')
            ->patchJson($this->scheduleUrl($org, $match), [
                'scheduled_at' => '2026-08-05T08:00:00Z',
                'venue' => 'Lapangan A',
                'stream_url' => self::LINK,
            ])
            ->assertOk();

        $this->actingAs($user, 'api')
            ->patchJson("/api/v1/organizations/{$org->id}/matches/{$match->id}", [
                'status' => 'finished',
                'home_score' => 3,
                'away_score' => 1,
            ])
            ->assertOk()
            ->assertJsonPath('data.home_score', 3)
            ->assertJsonPath('data.stream_url', self::LINK);

        $fresh = $match->fresh();
        $this->assertSame(self::LINK, $fresh->stream_url);
        $this->assertSame(3, $fresh->home_score);
    }

    /**
     * Per fixture, not per event: a tournament runs four courts at once and each
     * has its own channel.
     *
     * Compared across two fixtures of one event, because that is the only thing
     * that separates this from an event-level link — asserting one fixture's
     * value would pass identically against a build where every match of the
     * event shares one.
     */
    public function test_two_fixtures_of_one_event_carry_their_own_links(): void
    {
        $user = User::factory()->create();
        $org = $this->org($user);
        $event = $this->leagueEvent($org);

        $first = $this->fixture($event);
        $second = $this->fixture($event);

        $payload = ['scheduled_at' => '2026-08-05T08:00:00Z'];

        $this->actingAs($user, 'api')
            ->patchJson($this->scheduleUrl($org, $first), [...$payload, 'stream_url' => 'https://youtube.com/live/lapangan-1'])
            ->assertOk();

        $this->actingAs($user, 'api')
            ->patchJson($this->scheduleUrl($org, $second), [...$payload, 'stream_url' => 'https://tiktok.com/@panitia/live'])
            ->assertOk();

        $this->assertSame('https://youtube.com/live/lapangan-1', $first->fresh()->stream_url);
        $this->assertSame('https://tiktok.com/@panitia/live', $second->fresh()->stream_url);
    }

    /**
     * Plain `tenant`, not `org.admin`: the operator running the courts is the
     * person holding the phone that streams them. Compared against an outsider,
     * because asserting the owner succeeds would pass identically under
     * `org.admin`.
     */
    public function test_an_operator_may_set_the_link_but_an_outsider_may_not(): void
    {
        $owner = User::factory()->create();
        $org = $this->org($owner);
        $event = $this->leagueEvent($org);
        $match = $this->fixture($event);

        $operator = User::factory()->create();
        $org->members()->create(['user_id' => $operator->id, 'role' => 'operator']);

        $this->actingAs($operator, 'api')
            ->patchJson($this->scheduleUrl($org, $match), [
                'scheduled_at' => '2026-08-05T08:00:00Z',
                'stream_url' => self::LINK,
            ])
            ->assertOk();
        $this->assertSame(self::LINK, $match->fresh()->stream_url);

        $outsider = User::factory()->create();
        $this->actingAs($outsider, 'api')
            ->patchJson($this->scheduleUrl($org, $match), [
                'scheduled_at' => '2026-08-05T08:00:00Z',
                'stream_url' => 'https://youtube.com/live/orang-luar',
            ])
            ->assertForbidden();
        $this->assertSame(self::LINK, $match->fresh()->stream_url);
    }
}
