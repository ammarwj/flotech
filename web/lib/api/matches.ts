import { apiClient } from "./client";
import { downloadBlob, fileNameFromDisposition, unpackBlobError } from "@/lib/download";
import type {
  ApiEnvelope,
  CategoryPodium,
  Discipline,
  DrawMethod,
  KnockoutPlan,
  Leaderboard,
  Match,
  MatchClockAction,
  MatchRubber,
  MatchStatsData,
  MatchStatus,
  PublicMatchStats,
  PublicScoreboard,
  Standing,
  SwissState,
  Team,
} from "@/types/api";

// ---- Organizer (tenant-scoped) ----

export async function getMatches(
  orgId: string,
  eventId: string,
  categoryId: string
): Promise<Match[]> {
  const { data } = await apiClient.get<ApiEnvelope<Match[]>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/matches`
  );
  return data.data;
}

export interface CreateMatchPayload {
  home_team_id: string;
  away_team_id: string;
  /**
   * Files the fixture under the group stage so it counts in that group's table.
   * Hybrid only, and both teams must already be drawn into that group. Omitted
   * = a loose fixture that reaches no group table.
   */
  group_name?: string | null;
  /**
   * `playoff` makes it a decider: an extra tie played only to separate two teams
   * the table could not, which adds nothing to the standings but their order.
   * Hybrid has to name the group it settles. Omitted = an ordinary fixture.
   */
  stage?: "playoff" | null;
  /** ISO kickoff time; null when undecided. */
  scheduled_at?: string | null;
  venue?: string | null;
}

/** Add a single fixture by hand (organizers with their own schedule). */
export async function createMatch(
  orgId: string,
  eventId: string,
  categoryId: string,
  payload: CreateMatchPayload
): Promise<Match> {
  const { data } = await apiClient.post<ApiEnvelope<Match>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/matches`,
    payload
  );
  return data.data;
}

/** Delete a fixture (manual or generated). */
export async function deleteMatch(orgId: string, matchId: string): Promise<null> {
  const { data } = await apiClient.delete<ApiEnvelope<null>>(
    `/organizations/${orgId}/matches/${matchId}`
  );
  return data.data;
}

/** One first-round bracket slot. A null away side is a bye. */
export interface SeedPair {
  order: number;
  home_team_id: string | null;
  away_team_id: string | null;
  /** Kickoff chosen for this tie, as an offset-bearing ISO instant. */
  scheduled_at?: string | null;
  /** Court/pitch for this tie, free text ("Lapangan 2"). */
  venue?: string | null;
}

/**
 * Who plays whom in the opening round. Omitted (or "auto") keeps the automatic
 * seeding: group standings for hybrid, team name for single elimination.
 *
 * Under manual seeding a slot left empty stays empty — nothing is topped up —
 * but every eligible team must be placed somewhere or the backend refuses the
 * payload. A tie may also carry its own `scheduled_at`/`venue`, which the slot
 * allocator then leaves untouched.
 */
export interface SeedingPayload {
  seeding?: "auto" | "manual";
  pairs?: SeedPair[];
}

export interface ScheduleOptions {
  /** Date of the first matchday (YYYY-MM-DD); defaults to the event start. */
  start_date?: string | null;
  /** Daily kickoff window, "HH:mm". */
  daily_start?: string;
  daily_end?: string;
  /** Match duration and break between consecutive slots, in minutes. */
  match_minutes?: number;
  break_minutes?: number;
  /** Parallel venues/courts that can host matches in the same slot. */
  venues?: number;
  /** Cap on matches scheduled per day. */
  max_per_day?: number | null;
  /** Spread rounds across the event date range instead of packing days. */
  spread?: boolean;
}

export async function generateSchedule(
  orgId: string,
  eventId: string,
  categoryId: string,
  options?: ScheduleOptions & SeedingPayload
): Promise<Match[]> {
  const { data } = await apiClient.post<ApiEnvelope<Match[]>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/schedule`,
    options ?? {}
  );
  return data.data;
}

export interface DrawPayload {
  method: DrawMethod;
  /** Manual draw: team id => group name. */
  assignments?: Record<string, string>;
  /** Pot draw: team id => pot number. */
  pots?: Record<string, number>;
}

/** Draw the approved teams of a hybrid event into groups. */
export async function drawGroups(
  orgId: string,
  eventId: string,
  categoryId: string,
  payload: DrawPayload
): Promise<Team[]> {
  const { data } = await apiClient.post<ApiEnvelope<Team[]>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/draw`,
    payload
  );
  return data.data;
}

/** The planned knockout bracket ("Juara Grup A" v "Runner-up Grup D"). */
export async function getKnockoutPlan(
  orgId: string,
  eventId: string,
  categoryId: string
): Promise<KnockoutPlan> {
  const { data } = await apiClient.get<ApiEnvelope<KnockoutPlan>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/knockout-plan`
  );
  return data.data;
}

/**
 * One planned first-round tie, in *slots* rather than teams: "A1" v "B2". A null
 * away side is a bye, exactly as in {@link SeedPair}.
 */
export interface PlannedTie {
  order: number;
  home: string | null;
  away: string | null;
  /** Kickoff booked for this tie, as an offset-bearing ISO instant. */
  scheduled_at?: string | null;
  venue?: string | null;
}

/**
 * Save the organizer's own first-round draw, decided before the groups finish.
 * Every qualifier slot must be placed somewhere or the backend refuses it — an
 * empty *side* is a bye, an unplaced *slot* is a team that never plays.
 */
export async function saveKnockoutPlan(
  orgId: string,
  eventId: string,
  categoryId: string,
  ties: PlannedTie[]
): Promise<KnockoutPlan> {
  const { data } = await apiClient.put<ApiEnvelope<KnockoutPlan>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/knockout-plan`,
    { ties }
  );
  return data.data;
}

/** Drop the saved draw, back to automatic seeding from the standings. */
export async function resetKnockoutPlan(
  orgId: string,
  eventId: string,
  categoryId: string
): Promise<KnockoutPlan> {
  const { data } = await apiClient.delete<ApiEnvelope<KnockoutPlan>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/knockout-plan`
  );
  return data.data;
}

/**
 * Redraw the plan at random: the qualifier slots paired anew, still keeping two
 * slots of the same group apart in the first round. Overwrites any saved draw
 * and returns the fresh plan (source "manual"). Safe before the groups finish —
 * it seeds slots, not results.
 */
export async function shuffleKnockoutPlan(
  orgId: string,
  eventId: string,
  categoryId: string
): Promise<KnockoutPlan> {
  const { data } = await apiClient.post<ApiEnvelope<KnockoutPlan>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/knockout-plan/shuffle`
  );
  return data.data;
}

/** Build the knockout bracket of a hybrid category from the group qualifiers. */
export async function generateKnockout(
  orgId: string,
  eventId: string,
  categoryId: string,
  seeding?: SeedingPayload
): Promise<Match[]> {
  const { data } = await apiClient.post<ApiEnvelope<Match[]>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/knockout`,
    seeding ?? {}
  );
  return data.data;
}

/**
 * Redraw the first round of a knockout bracket: same fixtures, same kickoffs
 * and courts, new positions — including who receives a bye.
 *
 * Single elimination only, and only before anything has been played; a hybrid
 * bracket follows the group standings and has nothing to randomise.
 */
export async function shuffleBracket(
  orgId: string,
  eventId: string,
  categoryId: string
): Promise<Match[]> {
  const { data } = await apiClient.post<ApiEnvelope<Match[]>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/bracket/shuffle`
  );
  return data.data;
}

/**
 * Whether another Swiss round can be built. The server's verdict, not a second
 * copy of the rules behind it — see swissReadiness() in lib/swiss.ts.
 */
export async function getSwissState(
  orgId: string,
  eventId: string,
  categoryId: string
): Promise<SwissState> {
  const { data } = await apiClient.get<ApiEnvelope<SwissState>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/swiss`
  );
  return data.data;
}

/**
 * Build the next Swiss round, paired from the standings as they stand now.
 *
 * `round` is the round the client believed it was owed. Sending it is what stops
 * a double-clicked button from building two rounds off one table, the second
 * paired from results nobody has played.
 */
export async function generateSwissRound(
  orgId: string,
  eventId: string,
  categoryId: string,
  options?: ScheduleOptions & { round?: number }
): Promise<Match[]> {
  const { data } = await apiClient.post<ApiEnvelope<Match[]>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/swiss/rounds`,
    options ?? {}
  );
  return data.data;
}

/**
 * Drop the last Swiss round — the last one only, and only while it is free of
 * results. Its bye row goes with it; that row is worth a win and three points.
 */
export async function deleteLastSwissRound(
  orgId: string,
  eventId: string,
  categoryId: string
): Promise<Match[]> {
  const { data } = await apiClient.delete<ApiEnvelope<Match[]>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/swiss/rounds/last`
  );
  return data.data;
}

/** Drop the knockout bracket, back to the plan. Group fixtures survive. */
export async function deleteKnockout(
  orgId: string,
  eventId: string,
  categoryId: string
): Promise<Match[]> {
  const { data } = await apiClient.delete<ApiEnvelope<Match[]>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/knockout`
  );
  return data.data;
}

export async function confirmResult(
  orgId: string,
  matchId: string,
  confirmed: boolean
): Promise<Match> {
  const { data } = await apiClient.patch<ApiEnvelope<Match>>(
    `/organizations/${orgId}/matches/${matchId}/confirm`,
    { confirmed }
  );
  return data.data;
}

/**
 * Move a fixture between scheduled / ongoing / cancelled.
 *
 * It cannot reach "finished" — a match is finished by saving its score through
 * updateMatchResult(), which is the only endpoint that validates a scoreline.
 * This one never touches scores, sets or penalties, so a running score survives
 * being marked ongoing. Withdrawing a confirmed knockout result also withdraws
 * the team it had sent into the next round.
 */
export async function updateMatchStatus(
  orgId: string,
  matchId: string,
  status: Exclude<MatchStatus, "finished">
): Promise<Match> {
  const { data } = await apiClient.patch<ApiEnvelope<Match>>(
    `/organizations/${orgId}/matches/${matchId}/status`,
    { status }
  );
  return data.data;
}

/**
 * Jam pertandingan, pintu organizer.
 *
 * Bukan `org.admin` di server: ini presentasi, bukan hasil resmi — sama seperti
 * {@link updateMatchStatus} di atasnya. Pintu keduanya ada di
 * `lib/api/officiating.ts`, dan keduanya memanggil service yang sama.
 */
export async function updateMatchClock(
  orgId: string,
  matchId: string,
  action: MatchClockAction
): Promise<Match> {
  const { data } = await apiClient.patch<ApiEnvelope<Match>>(
    `/organizations/${orgId}/matches/${matchId}/clock`,
    { action }
  );
  return data.data;
}

export async function getStandings(
  orgId: string,
  eventId: string,
  categoryId: string
): Promise<Standing[]> {
  const { data } = await apiClient.get<ApiEnvelope<Standing[]>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/standings`
  );
  return data.data;
}

/**
 * The scoreline door. Sending this always rebuilds the result, so anything left
 * out is cleared — that is why a status-only change goes through
 * {@link updateMatchStatus} instead.
 */
export interface MatchResultPayload {
  home_score?: number | null;
  away_score?: number | null;
  /** Shootout score; required when a knockout tie ends level. */
  home_penalty?: number | null;
  away_penalty?: number | null;
  /** For set-based sports; backend derives home/away score from this. */
  sets?: { home: number; away: number }[] | null;
  status: MatchStatus;
  scheduled_at?: string | null;
  venue?: string | null;
}

export async function updateMatchResult(
  orgId: string,
  matchId: string,
  payload: MatchResultPayload
): Promise<Match> {
  const { data } = await apiClient.patch<ApiEnvelope<Match>>(
    `/organizations/${orgId}/matches/${matchId}`,
    payload
  );
  return data.data;
}

export async function getLeaderboard(
  orgId: string,
  eventId: string,
  categoryId: string
): Promise<Leaderboard> {
  const { data } = await apiClient.get<ApiEnvelope<Leaderboard>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/leaderboard`
  );
  return data.data;
}

/**
 * Card tallies for a category, plus who they bar from which upcoming fixture.
 *
 * A category-wide read rather than a field on each match: the answer is an
 * aggregation over every fixture, so it cannot be assembled a row at a time.
 */
export async function getDiscipline(
  orgId: string,
  eventId: string,
  categoryId: string
): Promise<Discipline> {
  const { data } = await apiClient.get<ApiEnvelope<Discipline>>(
    `/organizations/${orgId}/events/${eventId}/categories/${categoryId}/discipline`
  );
  return data.data;
}

export interface MatchSchedulePayload {
  scheduled_at: string | null;
  venue?: string | null;
  /**
   * Catatan organizer. Hanya di sini — `MatchResultPayload`/`CreateMatchPayload`
   * sengaja tidak membawanya, supaya catatan punya satu pintu tulis saja (lihat
   * docblock `MatchController::updateSchedule`).
   */
  notes?: string | null;
  /**
   * Tautan siaran. Pintu yang sama dengan `notes` di atasnya, dan dengan alasan
   * yang sama — lihat docblock `MatchController::updateSchedule`.
   */
  stream_url?: string | null;
}

/** Update only kickoff time / venue / notes / stream link, leaving any result untouched. */
export async function updateMatchSchedule(
  orgId: string,
  matchId: string,
  payload: MatchSchedulePayload
): Promise<Match> {
  const { data } = await apiClient.patch<ApiEnvelope<Match>>(
    `/organizations/${orgId}/matches/${matchId}/schedule`,
    payload
  );
  return data.data;
}

export interface MatchTeamsPayload {
  home_team_id: string | null;
  /** null makes the slot a bye. */
  away_team_id: string | null;
}

/**
 * Replace the teams in a first-round bracket slot. Anything the previous
 * occupant reached in later rounds is reset — the response message says how
 * many fixtures that was.
 */
export async function updateMatchTeams(
  orgId: string,
  matchId: string,
  payload: MatchTeamsPayload
): Promise<Match> {
  const { data } = await apiClient.patch<ApiEnvelope<Match>>(
    `/organizations/${orgId}/matches/${matchId}/teams`,
    payload
  );
  return data.data;
}

/**
 * Move a tie to another slot of the same round: the two trade contents, each
 * keeping its own pairing.
 *
 * The twin of updateMatchTeams() and a different question — that one changes
 * who is in a slot, this one changes which branch a tie sits on. Answers with
 * the whole category, because a move rewrites two slots plus whatever their
 * occupants had reached.
 */
export async function moveMatchSlot(
  orgId: string,
  matchId: string,
  targetId: string
): Promise<Match[]> {
  const { data } = await apiClient.patch<ApiEnvelope<Match[]>>(
    `/organizations/${orgId}/matches/${matchId}/slot`,
    { target_id: targetId }
  );
  return data.data;
}

/**
 * Swap which side of a tie is at home.
 *
 * The third question about a slot, and it takes no payload because there is
 * nothing to choose — a tie has exactly two sides. In a later round the server
 * swaps the slot's *feeders* rather than its columns, since home and away are
 * read off feeder parity there and columns written directly would be undone
 * the moment a feeder is confirmed. That is why this answers with the whole
 * category: a swap rewrites two other fixtures.
 */
export async function swapMatchSides(orgId: string, matchId: string): Promise<Match[]> {
  const { data } = await apiClient.patch<ApiEnvelope<Match[]>>(
    `/organizations/${orgId}/matches/${matchId}/sides`
  );
  return data.data;
}

export async function getMatchStats(orgId: string, matchId: string): Promise<MatchStatsData> {
  const { data } = await apiClient.get<ApiEnvelope<MatchStatsData>>(
    `/organizations/${orgId}/matches/${matchId}/stats`
  );
  return data.data;
}

export interface MatchStatEntry {
  player_id: string;
  stat_key: string;
  value: number;
}

/**
 * One bench card. Its own shape, not `MatchStatEntry` with a renamed id: the two
 * ids come from separate tables, and `stat_key` here is refused by the server
 * unless it is one of the sport's cards.
 */
export interface OfficialStatEntry {
  team_official_id: string;
  stat_key: string;
  value: number;
}

/**
 * Full replace. `officials` omitted leaves the bench's cards alone — which is
 * what a caller with no bench block to post means — while an empty array clears
 * them, the same reading `officials` has on a registration update.
 */
export async function saveMatchStats(
  orgId: string,
  matchId: string,
  stats: MatchStatEntry[],
  officials?: OfficialStatEntry[]
): Promise<null> {
  const { data } = await apiClient.put<ApiEnvelope<null>>(
    `/organizations/${orgId}/matches/${matchId}/stats`,
    officials ? { stats, official_stats: officials } : { stats }
  );
  return data.data;
}

/**
 * The team sheet for the IP table — the organizer's twin of the staff route.
 *
 * Same controller, same gate: it refuses (422) until the referee has signed off
 * both sides. The panitia's door is not a way around that, and no copy of the
 * rule lives on this side.
 *
 * Through apiClient with `responseType: "blob"`, never a plain `<a href>`: the
 * access token lives in memory. `unpackBlobError` is what keeps the refusal
 * readable — a blob error body would otherwise reach `parseApiError()` as
 * nothing at all.
 */
export async function downloadLineupSheet(orgId: string, matchId: string): Promise<void> {
  try {
    const response = await apiClient.get<Blob>(
      `/organizations/${orgId}/matches/${matchId}/lineup-sheet`,
      { responseType: "blob" }
    );

    downloadBlob(
      response.data,
      fileNameFromDisposition(response.headers["content-disposition"], "susunan-pemain.pdf")
    );
  } catch (err) {
    throw await unpackBlobError(err);
  }
}

/**
 * Laporan pertandingan — the sheet filed once a fixture is over.
 *
 * A different gate from the team sheet above, and deliberately so: that one
 * waits for the referee, this one waits for the result. The server refuses
 * (422) until the match is finished with a scoreline, and — as everywhere else
 * — the rule has no copy on this side.
 *
 * Through apiClient with `responseType: "blob"` for the reason written above:
 * the access token lives in memory, so a plain `<a href>` would 401.
 */
export async function downloadMatchReport(orgId: string, matchId: string): Promise<void> {
  try {
    const response = await apiClient.get<Blob>(
      `/organizations/${orgId}/matches/${matchId}/report`,
      { responseType: "blob" }
    );

    downloadBlob(
      response.data,
      fileNameFromDisposition(response.headers["content-disposition"], "laporan-pertandingan.pdf")
    );
  } catch (err) {
    throw await unpackBlobError(err);
  }
}

// ---- Public ----

export async function getPublicMatches(
  orgSlug: string,
  eventSlug: string,
  categorySlug: string
): Promise<Match[]> {
  const { data } = await apiClient.get<ApiEnvelope<Match[]>>(
    `/public/events/${orgSlug}/${eventSlug}/categories/${categorySlug}/matches`
  );
  return data.data;
}

export async function getPublicStandings(
  orgSlug: string,
  eventSlug: string,
  categorySlug: string
): Promise<Standing[]> {
  const { data } = await apiClient.get<ApiEnvelope<Standing[]>>(
    `/public/events/${orgSlug}/${eventSlug}/categories/${categorySlug}/standings`
  );
  return data.data;
}

export async function getPublicLeaderboard(
  orgSlug: string,
  eventSlug: string,
  categorySlug: string
): Promise<Leaderboard> {
  const { data } = await apiClient.get<ApiEnvelope<Leaderboard>>(
    `/public/events/${orgSlug}/${eventSlug}/categories/${categorySlug}/leaderboard`
  );
  return data.data;
}

/**
 * Card tallies and playing bans, as the public schedule reads them.
 *
 * The same payload the organizer gets — a suspension is a fact about the
 * fixture, so the two views must not be able to disagree about it.
 */
export async function getPublicDiscipline(
  orgSlug: string,
  eventSlug: string,
  categorySlug: string
): Promise<Discipline> {
  const { data } = await apiClient.get<ApiEnvelope<Discipline>>(
    `/public/events/${orgSlug}/${eventSlug}/categories/${categorySlug}/discipline`
  );
  return data.data;
}

/**
 * Who finished first, second and third, for every category that has finished.
 *
 * One request for the whole event rather than one per category, which is the
 * shape of the question the Juara tab answers. Categories still being decided
 * are left out by the server, so an empty array means nothing has been won
 * yet — which is what hides the tab.
 */
export async function getPublicPodium(
  orgSlug: string,
  eventSlug: string
): Promise<CategoryPodium[]> {
  const { data } = await apiClient.get<ApiEnvelope<CategoryPodium[]>>(
    `/public/events/${orgSlug}/${eventSlug}/podium`
  );
  return data.data;
}

/** Player stats of one fixture, for the public match detail. */
export async function getPublicMatchStats(
  orgSlug: string,
  eventSlug: string,
  matchId: string
): Promise<PublicMatchStats> {
  const { data } = await apiClient.get<ApiEnvelope<PublicMatchStats>>(
    `/public/events/${orgSlug}/${eventSlug}/matches/${matchId}/stats`
  );
  return data.data;
}

/**
 * One fixture plus the names around it, for the scoreboard screen.
 *
 * A single match rather than getPublicMatches(): this is polled while a match
 * is being played, and re-sending the category's whole schedule every few
 * seconds to redraw one scoreline would carry the rosters a racket category
 * eager loads along with it. It is also what lets a scoreboard URL carry a
 * match id and nothing else.
 */
export async function getPublicScoreboard(
  orgSlug: string,
  eventSlug: string,
  matchId: string
): Promise<PublicScoreboard> {
  const { data } = await apiClient.get<ApiEnvelope<PublicScoreboard>>(
    `/public/events/${orgSlug}/${eventSlug}/matches/${matchId}`
  );
  return data.data;
}

// ---- Partai of a squad tie ----

export interface RubberSyncRow {
  /** Load-bearing: without it the backend recreates every partai and the
   *  scores recorded against them are lost. */
  id?: string;
  label: string;
  type: "single" | "double";
}

export interface RubberScorePayload {
  home_player_ids?: string[];
  away_player_ids?: string[];
  sets?: { home: number; away: number }[] | null;
}

/** Both writes return the rolled-up tie alongside its partai. */
export interface RubberSaveResult {
  match: Match;
  rubbers: MatchRubber[];
}

export async function getRubbers(orgId: string, matchId: string): Promise<MatchRubber[]> {
  const { data } = await apiClient.get<ApiEnvelope<MatchRubber[]>>(
    `/organizations/${orgId}/matches/${matchId}/rubbers`
  );
  return data.data;
}

/** Replace the tie's partai list — rows without an id are new, omitted ones are deleted. */
export async function syncRubbers(
  orgId: string,
  matchId: string,
  rubbers: RubberSyncRow[]
): Promise<RubberSaveResult> {
  const { data } = await apiClient.put<ApiEnvelope<RubberSaveResult>>(
    `/organizations/${orgId}/matches/${matchId}/rubbers`,
    { rubbers }
  );
  return data.data;
}

/**
 * Record one partai. The tie's own scoreline is rolled up from these — there is
 * no endpoint that takes "3-0" directly.
 */
export async function updateRubber(
  orgId: string,
  rubberId: string,
  payload: RubberScorePayload
): Promise<RubberSaveResult> {
  const { data } = await apiClient.patch<ApiEnvelope<RubberSaveResult>>(
    `/organizations/${orgId}/rubbers/${rubberId}`,
    payload
  );
  return data.data;
}
