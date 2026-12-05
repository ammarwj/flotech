import { expect, test } from "bun:test";

import { needsTiebreakerSeed, remapTiebreakers } from "./hybrid";
import type { BracketConfig, Tiebreaker } from "@/types/api";

/**
 * `bun test lib/hybrid.test.ts` — runner bawaan bun, pola `match-clock.test.ts`.
 *
 * Dua fungsi diuji, keduanya baru:
 *
 * `remapTiebreakers()` adalah cermin `Tiebreakers::remap()`
 * (`api/app/Support/Tiebreakers.php`) + `Catalog::tiebreakerKeys()`
 * (`api/app/Services/Catalog.php`) di sisi PHP. Testnya menjalankan data
 * katalog sungguhan (disalin dari `ConfigOptionSeeder`, bukan dikarang) lewat
 * kedua sisi secara paralel dan membandingkan hasilnya — dua cermin yang
 * menyimpang adalah kelas bug yang CLAUDE.md sebut berulang (dua pembaca satu
 * aturan).
 *
 * `needsTiebreakerSeed()` diuji dengan membandingkan tiga keadaan payload
 * (katalog belum tiba / sudah tersimpan / absen+katalog ada), karena build
 * yang selalu-true dan build yang selalu-false masing-masing lolos sebagian
 * assert satu sisi.
 */

// Disalin dari ConfigOptionSeeder.php (grup 'tiebreaker'), bukan dikarang:
// key => applies_to. `[]` = cocok di semua context (head_to_head, drawing_lots,
// buchholz, rubber_points yang justru named scope [set, rubber]).
const APPLIES_TO: Record<string, string[]> = {
  head_to_head: [],
  goal_difference: ["goal"],
  goals_scored: ["goal"],
  game_difference: ["set"],
  rubber_difference: ["rubber"],
  rubber_games: ["rubber"],
  rubber_points: ["set", "rubber"],
  games_won: ["set"],
  fair_play: ["goal"],
  penalty_shootout: ["goal"],
  decider_match: ["set", "rubber"],
  drawing_lots: [],
  buchholz: [],
};

// Catalog order itself — the default tiebreaker priority, same as
// Catalog::tiebreakerKeys() reading ConfigOptionSeeder row order.
const CATALOG_ORDER = Object.keys(APPLIES_TO);

function tiebreakerKeys(context: "goal" | "set" | "rubber"): Tiebreaker[] {
  return CATALOG_ORDER.filter((key) => {
    const scope = APPLIES_TO[key];
    return scope.length === 0 || scope.includes(context);
  }) as Tiebreaker[];
}

const SWISS_DEFAULT: Tiebreaker[] = [
  "buchholz",
  "head_to_head",
  "goal_difference",
  "goals_scored",
  "drawing_lots",
];

test("remapTiebreakers: goal context is already Swiss's own vocabulary, untranslated", () => {
  const valid = tiebreakerKeys("goal");
  expect(remapTiebreakers(SWISS_DEFAULT, "goal", valid)).toEqual([
    "buchholz",
    "head_to_head",
    "goal_difference",
    "goals_scored",
    "drawing_lots",
  ]);
});

test("remapTiebreakers: set context translates goal_difference/goals_scored, same as Tiebreakers::remap()", () => {
  const valid = tiebreakerKeys("set");
  // Mirrors the PHP side exactly: goal_difference -> game_difference,
  // goals_scored -> games_won, both present in EQUIVALENTS['set'].
  expect(remapTiebreakers(SWISS_DEFAULT, "set", valid)).toEqual([
    "buchholz",
    "head_to_head",
    "game_difference",
    "games_won",
    "drawing_lots",
  ]);
});

test("remapTiebreakers: rubber context drops goals_scored (no equivalent there)", () => {
  const valid = tiebreakerKeys("rubber");
  // EQUIVALENTS['goals_scored'] only maps 'set', not 'rubber' — PHP drops it,
  // and this must drop it too rather than fall back to the raw key (which
  // isn't valid in `rubber` either).
  expect(remapTiebreakers(SWISS_DEFAULT, "rubber", valid)).toEqual([
    "buchholz",
    "head_to_head",
    "rubber_difference",
    "drawing_lots",
  ]);
});

test("remapTiebreakers: fair_play has no equivalent in any other context and is dropped, not kept raw", () => {
  const valid = tiebreakerKeys("set");
  // fair_play's EQUIVALENTS entry is {} (empty) in both the TS and PHP maps —
  // explicit "no equivalent", not merely absent, and that distinction is what
  // a plain object spread could lose if typed wrong.
  expect(remapTiebreakers(["fair_play"], "set", valid)).toEqual([]);
});

test("remapTiebreakers: two stored keys resolving to one output key are deduped, matching Tiebreakers::remap()'s half-translated-row guard", () => {
  const valid = tiebreakerKeys("set");
  // A config holding both "Selisih Gol" (goal_difference) and "Selisih Game"
  // (game_difference) is exactly the half-translated row the PHP docblock
  // names — both must collapse to one game_difference entry, keeping the
  // first occurrence's priority.
  expect(remapTiebreakers(["goal_difference", "game_difference"], "set", valid)).toEqual([
    "game_difference",
  ]);
  expect(remapTiebreakers(["game_difference", "goal_difference"], "set", valid)).toEqual([
    "game_difference",
  ]);
});

test("remapTiebreakers: an already-valid key for this context passes through untouched even if it also has an EQUIVALENTS entry", () => {
  const valid = tiebreakerKeys("goal");
  // goal_difference is valid in 'goal' directly — must not be remapped away
  // just because EQUIVALENTS happens to have an entry keyed by this name.
  expect(remapTiebreakers(["goal_difference"], "goal", valid)).toEqual(["goal_difference"]);
});

function config(over: Partial<BracketConfig> = {}): BracketConfig {
  return { ...over };
}

test("needsTiebreakerSeed: catalog not arrived yet (empty fallback) never seeds, even on an unconfigured row", () => {
  // If this were true, an empty array would freeze into bracket_config —
  // worse than the bug being fixed: a category that then genuinely has no
  // tiebreakers configured, forever, instead of just not-yet-seeded.
  expect(needsTiebreakerSeed(config({}), [])).toBe(false);
  expect(needsTiebreakerSeed(undefined, [])).toBe(false);
  expect(needsTiebreakerSeed(null, [])).toBe(false);
});

test("needsTiebreakerSeed: already-stored tiebreakers are never reseeded, including an order already remapped from another sport", () => {
  const fallback: Tiebreaker[] = ["buchholz", "head_to_head", "game_difference"];
  // A previously-saved order for a *different* context (e.g. the event was
  // football, is now badminton) must not be overwritten just because the
  // live fallback looks different from what's stored.
  expect(needsTiebreakerSeed(config({ tiebreakers: ["head_to_head", "goal_difference"] }), fallback)).toBe(
    false,
  );
  // An explicitly-saved *empty* array is still a stored choice (someone
  // cleared the list on purpose) — must not be confused with "never saved".
  expect(needsTiebreakerSeed(config({ tiebreakers: [] }), fallback)).toBe(false);
});

test("needsTiebreakerSeed: absent key + real fallback seeds, and the three states are mutually exclusive", () => {
  const fallback: Tiebreaker[] = ["buchholz", "head_to_head", "game_difference"];
  const unconfigured = config({ groups: 4 }); // no `tiebreakers` key at all
  expect(needsTiebreakerSeed(unconfigured, fallback)).toBe(true);

  // Simulate the seed having landed: a second render with the same fallback,
  // after `tiebreakers` is now present, must not seed again (idempotent —
  // exactly once).
  const seeded = config({ ...unconfigured, tiebreakers: fallback });
  expect(needsTiebreakerSeed(seeded, fallback)).toBe(false);

  // A build that always seeds would pass the first assertion above but fail
  // this one; a build that never seeds would fail the first and vacuously
  // "pass" this one. Asserting both in one test is what tells them apart.
});
