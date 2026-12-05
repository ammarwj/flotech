import { expect, signIn, test } from "../fixtures/test";
import { API_URL } from "../playwright.config";

/**
 * End-to-end for the HybridConfigCard/LeagueConfigCard/SwissConfigCard
 * tiebreaker-seeding fix (web/lib/hybrid.ts needsTiebreakerSeed()).
 *
 * The bug this closes: a league category that never saved a `tiebreakers`
 * order shows the catalog default in the form (six items, catalog order),
 * but the row stays `tiebreakers: undefined` — so `StandingService::rank()`
 * on the API re-derives the order from `Catalog::tiebreakerKeys()`
 * independently. Both currently agree for a plain football league, but
 * there is no structural reason they must: the form's fallback and the
 * server's fallback are two separate reads of one catalog, and a change to
 * either (a Swiss-style format default, a future per-sport override) can
 * make them diverge silently. Saving the shown order into `bracket_config`
 * is what makes "what the form displays" and "what the server ranks on"
 * provably the same row, not two readers that happen to compute the same
 * thing today.
 *
 * Driven through the real UI (not just the unit-level hybrid.test.ts),
 * because the thing under test is specifically that the `useEffect` in
 * each config card actually fires a write during a real form session —
 * something a pure function test cannot observe.
 */
test.describe("Seed tiebreaker order ke bracket_config (kategori liga)", () => {
  test("kategori liga yang belum pernah menyimpan tiebreakers menyeednya saat form dibuka dan disimpan", async ({
    page,
    api,
    organizer,
    request,
  }) => {
    const event = await api.liveEvent(organizer.account.token, organizer.org.id, {
      tournament_format: "league",
    });
    const categoryId = event.categories[0].id;

    // Precondition: a brand-new category has no bracket_config at all, so
    // `tiebreakers` is certainly absent — the exact state needsTiebreakerSeed()
    // requires before it will write anything.
    const before = await request.get(
      `${API_URL}/organizations/${organizer.org.id}/events/${event.id}`,
      { headers: { Authorization: `Bearer ${organizer.account.token}` } },
    );
    const beforeBody = await before.json();
    const beforeCategory = beforeBody.data.categories.find((c: { id: string }) => c.id === categoryId);
    expect(beforeCategory.bracket_config).toBeNull();

    await signIn(page, organizer.account.email);
    await page.goto(`/organizer/events/${event.id}/edit`);

    // The tiebreaker list rendered from the catalog fallback (hybridConfig()
    // filling it in purely for display) — this is the exact order the seed
    // effect is supposed to write back. Six rows for the "goal" context (all
    // keys with no `applies_to`, plus the ones scoped to "goal").
    const tiebreakerSection = page.getByText("Tie breaker").locator("..");
    await expect(tiebreakerSection.locator("li")).toHaveCount(6);
    const shownOrder = await tiebreakerSection.locator("li span.flex-1").allTextContents();
    expect(shownOrder).toEqual([
      "Head to Head",
      "Selisih Gol",
      "Gol Memasukkan",
      "Fair Play",
      "Adu Penalti",
      "Undian",
    ]);

    // Save without touching anything else — the point is that merely opening
    // and saving the form (no reordering) is what seeds the row, because the
    // effect runs on mount, before any user interaction.
    await page.getByRole("button", { name: "Simpan perubahan" }).click();
    await expect(page.getByText("Perubahan tersimpan")).toBeVisible();

    const after = await request.get(
      `${API_URL}/organizations/${organizer.org.id}/events/${event.id}`,
      { headers: { Authorization: `Bearer ${organizer.account.token}` } },
    );
    const afterBody = await after.json();
    const afterCategory = afterBody.data.categories.find((c: { id: string }) => c.id === categoryId);

    // This is the actual invariant under test: the row now stores the same
    // order the form displayed, not null and not some other order the server
    // derived independently.
    expect(afterCategory.bracket_config.tiebreakers).toEqual([
      "head_to_head",
      "goal_difference",
      "goals_scored",
      "fair_play",
      "penalty_shootout",
      "drawing_lots",
    ]);
  });
});
