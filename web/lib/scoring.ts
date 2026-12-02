import type {
  BanReason,
  DisciplineRules,
  EventCategory,
  Match,
  MatchRubber,
  ParticipantType,
  SportDef,
  SportStatDef,
  StatColumn,
  SportEvent,
  Standing,
  StandingsContext,
} from "@/types/api";

/**
 * Whether an event is scored per set (match score = sets won). The sport says
 * so itself now — see the `scoring` column behind the catalog — so there's no
 * list of sports to keep in sync here.
 */
export function isSetBased(event: Pick<SportEvent, "sport"> | null | undefined): boolean {
  return event?.sport?.scoring === "set";
}

const PARTICIPANT_LABELS: Record<ParticipantType, string> = {
  single: "Tunggal",
  double: "Ganda",
  team: "Tim",
};

export function participantLabel(type: ParticipantType | null | undefined): string {
  return PARTICIPANT_LABELS[type ?? "team"];
}

/** The entrant shapes a sport can be run in, squad-only when it says nothing. */
export function participantModes(
  sport: Pick<SportDef, "participant_modes"> | null | undefined
): ParticipantType[] {
  return sport?.participant_modes?.length ? sport.participant_modes : ["team"];
}

/**
 * The racket family — badminton, tenis, tenis meja, padel — recognised by the
 * one thing that sets it apart: a category can be entered by a single player.
 *
 * Keyed on the entrant shapes rather than a list of slugs, so a racket sport an
 * admin adds later behaves the same without touching this file. The same test
 * appears in `standingsContextOf` below. Volleyball is also scored per set but
 * is squad-only, so it is *not* one of these.
 */
function isRacketSport(
  sport: Pick<SportDef, "participant_modes"> | null | undefined
): boolean {
  return participantModes(sport).includes("single");
}

/**
 * Whether a roster of this sport carries shirt numbers and positions.
 *
 * A racket sport is played by people, not squads: nobody wears a number in
 * badminton, and "Tunggal"/"Ganda" is the kategori, not a place on the field. So
 * the entry form drops both and keeps the two things such a roster actually has
 * — name and photo.
 */
export function usesSquadFields(
  sport: Pick<SportDef, "participant_modes"> | null | undefined
): boolean {
  return !isRacketSport(sport);
}

/**
 * Whether the public pages show player statistics for this sport.
 *
 * Racket sports don't: a squad tie's stats have no input path at all (the score
 * is filled in per partai, and `player_match_stats` knows nothing about one), so
 * the tab is permanently empty — and showing it for tunggal/ganda alone would
 * give the same sport two shapes of public page. Shares `isRacketSport` with
 * `usesSquadFields` by coincidence of the same test, not the same reason: these
 * two can drift apart without the other having to follow.
 */
export function showsPlayerStats(
  sport: Pick<SportDef, "participant_modes"> | null | undefined
): boolean {
  return !isRacketSport(sport);
}

/**
 * The card columns of a sport, found by what they mean rather than what they
 * are called. An admin may rename `yellow_cards` from /admin/sports; the role
 * is the part that is load-bearing.
 */
export function disciplineStatDefs(
  sport: Pick<SportDef, "stats"> | null | undefined
): { yellow: SportStatDef | null; red: SportStatDef | null } {
  const stats = sport?.stats ?? [];

  return {
    yellow: stats.find((s) => s.role === "yellow") ?? null,
    red: stats.find((s) => s.role === "red") ?? null,
  };
}

/**
 * The lowest number this column may be typed as — 0 for almost everything,
 * negative for the few that run both ways (basketball's efisiensi and index).
 *
 * Mirrors `Catalog::statFloor()` and reads the same `allows_negative` flag the
 * server publishes, rather than a list of stat keys: an admin renames keys from
 * /admin/sports, and a hardcoded `efficiency` would quietly lose its minus sign.
 * A flat floor of 0 in the editor refuses a real −4; a flat negative one accepts
 * −3 rebounds in the column beside it.
 *
 * Returned as the `min` the input carries, so the form offers exactly what the
 * write door accepts — the one-answerer rule every other gate here follows.
 */
export function statFloor(column: Pick<StatColumn, "allows_negative">): number {
  return column.allows_negative ? -999 : 0;
}

/**
 * What one side's recorded stats add up to on the scoreboard, and how many
 * assists that leaves room for.
 *
 * Mirrors `App\Support\GoalTally`, and exists for the reason that class does:
 * an own goal is the one stat whose value counts for the **other** team, so a
 * 2-1 in which one came off a defender's shin is one goal by the home squad and
 * one own goal by the away squad. Two readers have to cross those over — the
 * write door's assist ceiling and the chips in this editor — and a second copy
 * of the arithmetic drifts into a form that reports "2/3 gol" over a payload the
 * API is perfectly happy with.
 *
 * One number does both halves, which is why it is one argument: the own goals
 * the **opponent** recorded are added to this side's scoreline and taken off
 * its assist ceiling, because they are exactly the goals credited here that no
 * player of this side scored. A side's *own* own-goals never touch its own
 * numbers at all — they are the opponent's `opponentOwnGoals`.
 */
export function goalTally({
  scored,
  opponentOwnGoals,
  score,
}: {
  /** Goals this side's own players recorded. */
  scored: number;
  /** Own goals the opposition recorded, i.e. gifted to this side. */
  opponentOwnGoals: number;
  /** The ratified scoreline, or null while the match is unfinished. */
  score: number | null;
}): { credited: number; assistCeiling: number } {
  return {
    credited: scored + opponentOwnGoals,
    // Unfinished match: the scoreline is not yet the truth, so the recorded
    // scorers are — exactly as before own goals existed.
    assistCeiling: score === null ? scored : Math.max(0, score - opponentOwnGoals),
  };
}

/**
 * The only shape `tracksDiscipline` needs. Kept this narrow so the admin sports
 * page — whose rows spell the key `stat_key`, not `key` — can ask the same
 * question as the organizer pages instead of writing its own copy of the rule.
 */
type CardBearing = { stats: readonly { role: SportStatDef["role"] }[] };

/**
 * Whether this sport books players at all, and so whether card accumulation and
 * playing bans mean anything for it.
 *
 * Deliberately *not* `showsPlayerStats`, even though both are about stats.
 * Volleyball and basketball field squads and keep a leaderboard, yet neither has
 * a card column — a test borrowed from there would switch this feature on for
 * two sports where it can never fire, and hand the organizer an endpoint that is
 * empty forever. Asking the stats directly also means a sport an admin gives
 * cards to tomorrow gets the feature without a deploy.
 */
export function tracksDiscipline(sport: CardBearing | null | undefined): boolean {
  return (sport?.stats ?? []).some((s) => s.role === "yellow" || s.role === "red");
}

/**
 * Whether this sport is played against a running clock, and so whether "Babak 2
 * · 67:14" means anything for it.
 *
 * Read from `scoring` rather than a list of slugs, the mirror of
 * `MatchClockRules::enabled`: a running-score sport an admin adds tomorrow gets
 * the clock without a deploy, and a set sport never lights up by mistake — its
 * scoreboard already shows sets, and "Babak 1" above them is simply wrong.
 *
 * A squad tie is refused a layer further in (each partai has its own clock, so a
 * single number over the tie points at nothing) — that is the category's shape,
 * not the sport's, and `Match.clock` arrives null for it.
 */
export function tracksClock(sport: Pick<SportDef, "scoring"> | null | undefined): boolean {
  return sport?.scoring === "goal";
}

/**
 * Whether this sport names a starting lineup at all — inti dan cadangan.
 *
 * Deliberately `tracksClock` itself rather than a second reading of `scoring`:
 * a sport played against a running clock is a sport that puts eleven names down
 * before kick-off, and the server answers both with one expression too
 * (`SquadRules::enabled`). Two gates would drift, and the drift would only show
 * up the day an admin adds a sport.
 *
 * A set sport is left out on purpose. Volleyball fields a squad and has six on
 * court, but rotation and the libero are not "inti vs cadangan", and any number
 * put here would lie about them — that is a `squad_config` of its own plus a
 * loosening of this gate, never a second rule beside it.
 */
export const namesSquad = tracksClock;

/**
 * Why a player is sitting out, in words the organizer uses — "kartu merah",
 * "2 kartu kuning (dikeluarkan)", "akumulasi 3 kartu kuning". The card's name
 * comes from the sport's own label, and the numbers from the rules in force for
 * this category.
 */
export function banReasonLabel(
  reason: BanReason,
  sport: Pick<SportDef, "stats"> | null | undefined,
  rules:
    | Pick<DisciplineRules, "yellow_threshold" | "yellows_per_expulsion">
    | null
    | undefined
): string {
  const { yellow, red } = disciplineStatDefs(sport);

  if (reason === "red_card") {
    return (red?.label ?? "Kartu merah").toLowerCase();
  }

  const label = (yellow?.label ?? "Kartu kuning").toLowerCase();

  // Two cautions in one match, not a tally that built up over the tournament —
  // spelling out "dikeluarkan" is what keeps the two apart on the card.
  if (reason === "second_yellow") {
    return `${rules?.yellows_per_expulsion ?? 2} ${label} (dikeluarkan)`;
  }

  const threshold = rules?.yellow_threshold;

  return threshold ? `akumulasi ${threshold} ${label}` : `akumulasi ${label}`;
}

/**
 * The standings shape of a category. Prefer the server's answer — it needs the
 * sport, which lives on the event — and fall back to deriving it, which the
 * event form has to do for a category that isn't saved yet.
 */
export function standingsContextOf(
  category:
    | Partial<
        Pick<
          EventCategory,
          "standings_context" | "uses_rubbers" | "participant_type" | "rubber_format"
        >
      >
    | null
    | undefined,
  sport?: Pick<SportDef, "scoring" | "participant_modes"> | null
): StandingsContext {
  if (category?.standings_context) return category.standings_context;

  const rubbers =
    category?.uses_rubbers ??
    ((category?.participant_type ?? "team") === "team" &&
      participantModes(sport).includes("single") &&
      !!category?.rubber_format?.length);

  if (rubbers) return "rubber";
  return sport?.scoring === "set" ? "set" : "goal";
}

/**
 * Whether a win in this category pays less when the match went to the deciding
 * set — volleyball's 3/2/1/0 instead of a flat point per win.
 *
 * Mirrors `EventCategory::usesTightSetPoints()`, and prefers the server's own
 * answer for the same reason `standingsContextOf` does: deriving it needs the
 * sport's entrant shapes, and only the event form — editing a category that
 * isn't saved yet — has to do that itself.
 *
 * Keyed on the entrant shapes rather than the slug `volleyball`, so a set-scored
 * squad sport an admin adds tomorrow gets the scale without a deploy. Racket
 * singles and doubles are out because 2-1 is the ordinary way a badminton match
 * ends; a squad tie is out because its 3-2 is five matches, not a deciding set.
 */
export function tightSetPointsOf(
  category:
    | Partial<
        Pick<
          EventCategory,
          | "tight_set_points"
          | "standings_context"
          | "uses_rubbers"
          | "participant_type"
          | "rubber_format"
        >
      >
    | null
    | undefined,
  sport?: Pick<SportDef, "scoring" | "participant_modes"> | null
): boolean {
  if (category?.tight_set_points !== undefined) return category.tight_set_points;

  return (
    standingsContextOf(category, sport) === "set" && !participantModes(sport).includes("single")
  );
}

/** One statistic column of a standings table. */
export type StandingColumn = {
  key: string;
  /** Header text — abbreviated, so the table fits a phone. */
  short: string;
  /** How the legend under the table spells it out. */
  legend: string;
  cell: (s: Standing) => string;
};

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
/** "12-8" — the pair badminton reads as one number. */
const pair = (forCount: number, against: number) => `${forCount}-${against}`;

/**
 * "T" (tanding), not "M" (main) — WON is also "M" (menang), and two columns
 * sharing one letter in the same header row makes the legend the only way to
 * tell which number is which.
 */
const PLAYED: StandingColumn = { key: "played", short: "T", legend: "tanding", cell: (s) => String(s.played) };
const WON: StandingColumn = { key: "won", short: "M", legend: "menang", cell: (s) => String(s.won) };
const DRAWN: StandingColumn = { key: "drawn", short: "S", legend: "seri", cell: (s) => String(s.drawn) };
const LOST: StandingColumn = { key: "lost", short: "K", legend: "kalah", cell: (s) => String(s.lost) };
/** Sits right after LOST, not at the far right: it is the number people scan for. */
const POINTS: StandingColumn = { key: "points", short: "Poin", legend: "poin", cell: (s) => String(s.points) };
/**
 * Last column, past even buchholz: it is the rarest thing in the table and the
 * only one whose meaning lives in prose rather than in the number, so it sits
 * where it cannot push Poin and the goal columns off a phone screen. The
 * reasons behind it print under the table — see StandingsTable.
 */
const ADJUSTMENT: StandingColumn = {
  key: "adjustment",
  short: "Adj",
  legend: "penyesuaian poin manual",
  cell: (s) => signed(s.adjustment),
};

/**
 * The columns after "Tim", in order — Poin included.
 *
 * Every branch on sport lives here rather than in the table, because the words
 * follow the numbers: `goals_for` is gol in football, game menang in badminton
 * tunggal, and partai menang in a squad tie. A hardcoded "GM" reads as a bug in
 * two of those three.
 *
 * Football keeps its familiar one-number-per-column layout; the set-based
 * shapes pair for/against into a single cell ("12-8"), which is how a badminton
 * table is actually printed.
 *
 * Buchholz is the one column that follows the *engine* rather than the sport: a
 * Swiss category needs it in every shape, and no other format has any use for
 * it. That is why it arrives as an option instead of a fourth context — three
 * shapes times two engines is six branches of the same words.
 *
 * Adjustment follows neither the sport nor the engine but the *data*: any
 * format can carry a house rule, and a column of "+0" down a table nobody ever
 * adjusted is noise. So the caller passes hasAdjustments(standings) — one
 * answerer, shared by the organizer's table and the public one.
 */
export function standingsColumns(
  context: StandingsContext,
  opts: { buchholz?: boolean; adjustment?: boolean } = {}
): StandingColumn[] {
  // Appended last in all three branches below, through this one array so the
  // "only when some row has one" rule is not written out three times.
  const adj: StandingColumn[] = opts.adjustment ? [ADJUSTMENT] : [];

  // Last, after the columns the table already ranks on: it is a tiebreaker, and
  // nobody scans for it the way they scan for Poin.
  const extra: StandingColumn[] = opts.buchholz
    ? [{ key: "buchholz", short: "BH", legend: "buchholz (poin lawan)", cell: (s) => String(s.buchholz) }]
    : [];

  if (context === "rubber") {
    return [
      PLAYED,
      WON,
      // A tie *can* finish level — 1-1 over two partai — so seri stays.
      DRAWN,
      LOST,
      POINTS,
      { key: "rubbers", short: "Partai", legend: "partai menang-kalah", cell: (s) => pair(s.goals_for, s.goals_against) },
      { key: "games", short: "Game", legend: "game menang-kalah", cell: (s) => pair(s.sets_for, s.sets_against) },
      { key: "score", short: "Skor", legend: "poin menang-kalah", cell: (s) => pair(s.points_for, s.points_against) },
      ...extra,
      ...adj,
    ];
  }

  if (context === "set") {
    return [
      PLAYED,
      WON,
      // No seri column: a match decided on games cannot end level.
      LOST,
      POINTS,
      { key: "games", short: "Game", legend: "game menang-kalah", cell: (s) => pair(s.goals_for, s.goals_against) },
      { key: "score", short: "Skor", legend: "poin menang-kalah", cell: (s) => pair(s.points_for, s.points_against) },
      { key: "game_diff", short: "±G", legend: "selisih game", cell: (s) => signed(s.goal_diff) },
      { key: "score_diff", short: "±S", legend: "selisih poin", cell: (s) => signed(s.points_diff) },
      ...extra,
      ...adj,
    ];
  }

  return [
    PLAYED,
    WON,
    DRAWN,
    LOST,
    POINTS,
    { key: "goals_for", short: "GM", legend: "gol masuk", cell: (s) => String(s.goals_for) },
    { key: "goals_against", short: "GK", legend: "gol kemasukan", cell: (s) => String(s.goals_against) },
    { key: "goal_diff", short: "SG", legend: "selisih gol", cell: (s) => signed(s.goal_diff) },
    ...extra,
    ...adj,
  ];
}

/**
 * The legend under a standings table, spelling out the headers above it —
 * except Poin, whose header is already the whole word.
 */
export function standingsLegend(
  context: StandingsContext,
  opts: { buchholz?: boolean; adjustment?: boolean } = {}
): string {
  return `${standingsColumns(context, opts)
    .filter((c) => c.key !== "points")
    .map((c) => `${c.short}: ${c.legend}`)
    .join(" · ")}.`;
}

/**
 * The legend under a player leaderboard — "PTS: Poin · AST: Assist · …".
 *
 * Built from the payload's own columns rather than a map written here, for the
 * reason the whole stat catalogue exists: an admin renames a column from
 * /admin/sports, and a list in this file would keep spelling out the old name
 * under the new header. It is also what makes a sport added tomorrow legible
 * without a deploy.
 *
 * A column whose header already *is* the word is skipped — "Poin: Poin" spends
 * a line saying nothing, the same call `standingsLegend()` makes about Poin.
 * The comparison is case-insensitive because the headers are uppercased by CSS
 * while the labels are not.
 */
export function leaderboardLegend(
  columns: Pick<StatColumn, "short" | "label">[]
): string {
  const parts = columns
    .filter((c) => c.short.toLowerCase() !== c.label.toLowerCase())
    .map((c) => `${c.short}: ${c.label}`);

  return parts.length > 0 ? `${parts.join(" · ")}.` : "";
}

/**
 * Whether this table carries any manual adjustment at all.
 *
 * The one answerer, the way knockoutReadiness() and swissReadiness() are: the
 * organizer's table, the public table and both legends each need it, and a
 * second copy would drift into a column of "+0" on one surface and a missing
 * column on another.
 */
export function hasAdjustments(standings: Standing[]): boolean {
  return standings.some((s) => s.adjustment !== 0);
}

/** "Dimas / Ammar", falling back to a placeholder while the lineup is unset. */
export function rubberLineup(names: string[] | null | undefined): string {
  return names?.length ? names.join(" / ") : "—";
}

/** "21-16, 22-20" — the set detail of one partai. */
export function setsText(sets: { home: number; away: number }[] | null | undefined): string {
  return (sets ?? []).map((s) => `${s.home}-${s.away}`).join(", ");
}

/** Display text for a match result: a main score plus optional set detail. */
export function matchScoreText(m: Match): { main: string; detail?: string } {
  if (m.home_score === null || m.away_score === null) {
    return { main: "vs" };
  }

  const main = `${m.home_score} – ${m.away_score}`;

  // A tie's detail is its partai, not `sets` — which is null by design here.
  if (m.rubbers?.length) {
    const played = m.rubbers.filter((r: MatchRubber) => r.home_score !== null);
    return played.length
      ? { main, detail: played.map((r) => `${r.home_score}-${r.away_score}`).join(", ") }
      : { main };
  }

  if (m.sets && m.sets.length > 0) {
    return { main, detail: setsText(m.sets) };
  }
  return { main };
}

/**
 * What the big number on a scoreboard is counting, or null when it needs no
 * saying.
 *
 * A football scoreline is self-evident — nobody reads "2 – 1" and wonders. A
 * badminton tie's "3 – 0" is not: it is partai won, not points, and a set
 * sport's is sets won. On a screen across the hall, where the set detail
 * underneath is too small to read, that caption is the only thing separating a
 * 3-0 thrashing from a 3-0 tie that went to five games.
 *
 * Here rather than in the page for the reason every other label in this file is
 * here: the same question gets asked again the next time a surface renders a
 * scoreline, and two copies of it will disagree.
 */
export function scoreUnitLabel(
  sport: SportDef | null | undefined,
  match: Match,
): string | null {
  if (match.rubbers?.length) return "Partai dimenangkan";
  if (sport?.scoring === "set") return "Set dimenangkan";

  return null;
}
