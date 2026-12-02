import type { SportDef, SportEvent } from "@/types/api";

/**
 * What shape of event this is — the single reader of `sports.scoring` on the
 * client.
 *
 * Its own file rather than another export from `lib/scoring.ts`, and the line
 * between them is the point: that file answers "how is a match read" — per set,
 * per rubber, against a clock — while this one answers what kind of thing the
 * event is at all. `lib/race.ts` keeps the fun-run-specific helpers and
 * delegates its own question here, so the two cannot part.
 *
 * Three kinds, and the third is why this file exists:
 *
 * - `competition` (`goal`/`set`) — fixtures, standings, bracket, team entries,
 *   and spectator tickets.
 * - `race` (`none`) — a fun run. Entrants are runners in `race_categories`, with
 *   a QR of their own scanned at `/race-scan`; it sells no spectator ticket,
 *   because a road has no gate to close.
 * - `general` (`ticket`) — an Acara Umum. No fixture and no entrant: the
 *   spectator tickets are the whole event.
 *
 * **Every gate here is a positive list.** `hasFixtures()` used to be spelled
 * `scoring !== "none"`, which read `"ticket"` as a competition event the moment
 * that value existed — Jadwal, Klasemen and Pendaftaran all switching on over an
 * event that can never have one, with nothing failing to say so. A negation is
 * safe only while nobody adds a value, which is not a property code can keep.
 */
export type EventKind = "competition" | "race" | "general";

/** Every kind — what a nav row means when it is open to all of them. */
export const ALL_EVENT_KINDS: EventKind[] = ["competition", "race", "general"];

/**
 * The kind a catalog entry describes, or `null` while nothing is known.
 *
 * Null rather than a default, and that is the same three-state reasoning
 * `planLimit()` documents: the catalog arrives a moment after a form mounts, and
 * a caller has to be able to tell "no sport yet" from a real answer so it can
 * decide which way to fail. Callers that must not flicker fail *open* (see
 * `hasFixtures()` in lib/race.ts); callers that must not offer a dead end fail
 * closed. An unknown slug lands here too — `competition` would be a guess, and
 * it is the guess that switches the most on.
 */
export function eventKindOfSport(
  sport: Pick<SportDef, "scoring"> | null | undefined,
): EventKind | null {
  switch (sport?.scoring) {
    case "goal":
    case "set":
      return "competition";
    case "none":
      return "race";
    case "ticket":
      return "general";
    default:
      return null;
  }
}

/**
 * The same question asked of a saved event.
 *
 * Note it reads `event.sport`, which is NOT a relation: the server derives it
 * from the catalog in `Event::sportDefinition()` and every resource publishes
 * it, so there is nothing to eager-load and no `plan.features`-style trap where
 * a forgotten `->with()` silently answers wrong.
 */
export function eventKind(
  event: Pick<SportEvent, "sport"> | null | undefined,
): EventKind | null {
  return eventKindOfSport(event?.sport);
}

/**
 * Whether this event may sell spectator tickets — the client mirror of
 * `Catalog::sellsTickets()`.
 *
 * Deliberately **not** `kind !== "race"`, and deliberately not the same question
 * as "does it hold fixtures". Those two were one gate until `general` existed,
 * agreeing for every sport because none could answer them differently: a fun run
 * schedules nothing *and* sells no ticket. An Acara Umum schedules nothing and
 * sells nothing *but* tickets, so one gate would have hidden the ticket pages
 * from the only event whose whole purpose is the ticket gate.
 *
 * `undefined` answers **false**: a Tiket tab that appears a render late reads as
 * a menu that lost a page, but one offered over an unloaded event may be a dead
 * end, and `EventKindGuard` would then bounce whoever clicked it.
 */
export function sellsTickets(
  event: Pick<SportEvent, "sport"> | null | undefined,
): boolean {
  const kind = eventKind(event);
  return kind === "competition" || kind === "general";
}
