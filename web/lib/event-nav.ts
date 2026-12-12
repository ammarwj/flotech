import {
  BarChart3,
  Banknote,
  CalendarClock,
  ClipboardList,
  Globe,
  IdCard,
  Images,
  Megaphone,
  QrCode,
  ReceiptText,
  Settings,
  Ticket,
  TicketPercent,
  Users,
  Undo2,
  Flag,
  type LucideIcon,
} from "lucide-react";

import { ALL_EVENT_KINDS, eventKind, type EventKind } from "@/lib/event-kind";
import { canAccessCategory, isOrgMember, type OperatorCategory } from "@/lib/event-operator-permissions";
import { tracksDiscipline } from "@/lib/scoring";
import type { EventOperatorPermissions, SportDef, SportEvent } from "@/types/api";

/**
 * Which permission opens a destination.
 *
 * A category name means the route sits behind `event.perm.<category>` in
 * api.php, so an operator holding it may open the page. `"org"` means no
 * category reaches it at all — the route stays on plain `tenant` or
 * `org.admin`, and an event operator holds no `organization_members` row, so
 * `tenant` refuses them before `event.access` is ever consulted.
 */
type Gate = OperatorCategory | "org";

/**
 * A destination open to every kind of event — spelled once so a row that means
 * "all of them" cannot quietly mean "the two that existed when it was written".
 *
 * This replaced a `rail: "both"`, and the rename is the fix rather than cosmetic.
 * The old axis had three values (`competition | race | both`) and `competition`
 * carried two meanings that agreed only by accident: "needs fixtures" (Jadwal,
 * Klasemen, Jaminan) and "needs a ticket gate" (Tiket, Scan Tiket). An Acara
 * Umum splits them — it needs the second and must never see the first — so
 * `"both"` would have had to become "all three", and every row already marked it
 * would have been silently reclassified into a kind of event it was never
 * checked against.
 *
 * Now each row lists the kinds that own it (`kinds: EventKind[]`), which is also
 * the shape `EventKindGuard` takes, so the menu and the guard cannot disagree
 * about where a tab leads: a tab the strip offers and the guard then bounces is
 * a dead end with extra steps.
 *
 * **The four lists are exported for exactly that reason, and a page's guard must
 * pass one of them rather than retyping its members.** They were private once
 * and every `EventKindGuard` spelled its own array, which is two readers of one
 * rule — the shape of bug this codebase keeps naming. It happened: Scan Tiket's
 * row said `TICKETED` while its guard said `["competition"]`, so an Acara Umum
 * was offered the pill and then bounced onto a refusal whose own copy told the
 * organizer the QR is scanned there. Seven paid tickets, no gate, and nothing
 * failing anywhere to say so.
 */
export const ANY_EVENT = ALL_EVENT_KINDS;

/** Fixtures: a schedule, a table, a bracket, team entries. */
export const COMPETITION: EventKind[] = ["competition"];

/** A fun run: runners, race pack, refunds. No fixture and no spectator ticket. */
export const RACE: EventKind[] = ["race"];

/**
 * The ticket gate, which two kinds of event have: a tournament selling seats to
 * a venue, and an Acara Umum whose tickets are the whole event. Spelled as its
 * own list rather than reusing `COMPETITION`, because that is precisely the
 * conflation this axis was rebuilt to undo.
 */
export const TICKETED: EventKind[] = ["competition", "general"];

/**
 * The two rails where somebody *registers* — teams and players on one, runners
 * on the other. An Acara Umum is out: nobody enters it, they buy a seat.
 *
 * The rows that carry it (Formulir, Kode Diskon) each say *why* in their own
 * words, and those reasons differ — a form collecting answers no write path
 * reads is not the same objection as a price list that can never apply. One
 * list, two reasons: the membership is what must not drift.
 */
export const WITH_ENTRANTS: EventKind[] = ["competition", "race"];

export type EventNavItem = {
  /** Path segment under `/organizer/events/{id}`; `""` is the event itself. */
  segment: string;
  label: string;
  icon: LucideIcon;
  gate: Gate;
  /** Which kinds of event own this destination — see `ANY_EVENT` above. */
  kinds: EventKind[];
  /**
   * Only for a cabang that books players.
   *
   * A second axis rather than a narrower `kinds`, because it asks a different
   * question: `kinds` is about the shape of the event (fixtures vs runners vs
   * tickets alone), this is about the sport's stat columns. Jaminan is the one
   * destination that needs it — basketball and volleyball field teams, so
   * `kinds` keeps them, yet neither has a card column and the page there can
   * only ever answer "not enabled" (DepositService::forEvent() refuses it for
   * exactly this reason).
   */
  cards?: true;
};

/**
 * Every destination under an event, in menu order — the single catalogue the
 * event menu renders from.
 *
 * Before this, each sub-page's `PageHeader` hardcoded its own cross-links and
 * the gate for each one lived as a comment beside it (see the old block in
 * `edit/page.tsx`). Ten of the eighteen pages were reachable from nowhere but a
 * card on `/organizer/events`, which renders empty for an event operator — so
 * an operator holding `ticketing` had no clickable route to the scanner at all
 * and had to type the URL. One table means a destination's gate can never be
 * guessed differently on two pages, and adding a page is one row here rather
 * than a link hunt across seventeen headers.
 *
 * Order is how often a tab gets opened, not the database — with one
 * exception: Pengaturan leads, because it is where the event's own name and
 * status live and every other tab is scoped to it. Behind it the order is
 * frequency: what runs every day the event is live, then what gets checked
 * every few days, then setup that is visited once and rarely again. The first
 * version of this list ordered the whole thing by data shape instead — the
 * event, then who's coming, then the gate — and that buried Jadwal (opened
 * constantly once matches start) in the middle.
 *
 * Four destinations are deliberately absent, and each is a child of a row that
 * is present rather than a sibling of it — they keep the `backHref` they have
 * today: `registrations/{team}` has no page, `tickets/buyers` is reached from
 * Tiket, and the two export surfaces hang off their own lists. Promoting a
 * child to the strip would offer two routes to one place and make "where am I"
 * ambiguous in a strip whose job is to answer exactly that.
 */
export const EVENT_NAV: EventNavItem[] = [
  { segment: "edit", label: "Pengaturan", icon: Settings, gate: "org", kinds: ANY_EVENT },

  // --- Every day the event is live -------------------------------------------
  {
    segment: "schedule",
    label: "Jadwal & Klasemen",
    icon: CalendarClock,
    gate: "scheduling",
    kinds: COMPETITION,
  },
  {
    segment: "registrations",
    label: "Pendaftaran",
    icon: ClipboardList,
    gate: "registration",
    kinds: COMPETITION,
  },
  { segment: "race", label: "Pendaftaran", icon: Flag, gate: "org", kinds: RACE },
  // The two rows that made `rail: "competition"` mean two things. An Acara Umum
  // reaches both and nothing above them.
  { segment: "tickets", label: "Tiket", icon: Ticket, gate: "ticketing", kinds: TICKETED },
  { segment: "scan", label: "Scan Tiket", icon: QrCode, gate: "ticketing", kinds: TICKETED },
  {
    segment: "race-scan",
    label: "Pengambilan Race Pack",
    icon: QrCode,
    gate: "registration",
    kinds: RACE,
  },
  { segment: "payments", label: "Pembayaran", icon: ReceiptText, gate: "org", kinds: ANY_EVENT },
  // Every kind has somebody to write to: a tournament has buyers and teams, a
  // fun run has runners, an Acara Umum has buyers. `gate: "org"` is the menu
  // half of the route's `org.admin` — mail over the organization's name cannot
  // be recalled, so a gate operator is not offered the page either.
  //
  // Deliberately NOT also gated on the plan here. An unloaded event answers
  // false to `isBroadcastEnabled()`, so gating would hide the row and pop it in
  // a render later — a menu that lost a page, the failure `cards` documents
  // above. The page says it instead, with the panel that explains what to buy.
  {
    segment: "broadcast",
    label: "Broadcast Email",
    icon: Megaphone,
    gate: "org",
    kinds: ANY_EVENT,
  },

  // --- Checked every few days -------------------------------------------------
  {
    segment: "personnel",
    label: "Petugas",
    icon: Users,
    gate: "documents",
    kinds: COMPETITION,
  },
  { segment: "media", label: "Galeri & Sponsor", icon: Images, gate: "documents", kinds: ANY_EVENT },
  {
    segment: "deposits",
    label: "Jaminan",
    icon: Banknote,
    gate: "org",
    kinds: COMPETITION,
    cards: true,
  },
  { segment: "stats", label: "Statistik", icon: BarChart3, gate: "org", kinds: ANY_EVENT },
  { segment: "race-refunds", label: "Refund", icon: Undo2, gate: "org", kinds: RACE },

  // --- Set up once, rarely revisited ------------------------------------------
  {
    segment: "discount-codes",
    label: "Kode Diskon",
    icon: TicketPercent,
    gate: "registration",
    // Both rails that charge a *participant* — registration fees and fun run
    // entries — and deliberately NOT an Acara Umum. `event_discount_codes` does
    // not cover spectator tickets at all (a basket holds N of them, so "off the
    // total" and "off each ticket" are two questions `quantity` has never had to
    // answer), so the page there would be a price list that can never apply to
    // the only thing the event sells.
    kinds: WITH_ENTRANTS,
  },
  {
    segment: "registration-form",
    label: "Formulir",
    icon: ClipboardList,
    gate: "org",
    // Teams, players, officials, runners. An Acara Umum has none of them —
    // nobody registers, they buy a ticket — so the editor would collect answers
    // no write path ever reads.
    kinds: WITH_ENTRANTS,
  },
  { segment: "operators", label: "Operator", icon: IdCard, gate: "org", kinds: ANY_EVENT },
  { segment: "domain", label: "Domain", icon: Globe, gate: "org", kinds: ANY_EVENT },
];

/**
 * The destinations this viewer may actually open, for this event.
 *
 * Two independent filters, and both have to hold:
 *
 * - **Permission.** `viewer_permissions` is `null` for an org member, which
 *   `canAccessCategory()`/`isOrgMember()` already read as unrestricted, so an
 *   owner keeps every row. For an event operator only the granted categories
 *   survive. A row this drops would 403 if it were offered.
 * - **Kind.** A fun run has no fixtures, a tournament has no race pack, and an
 *   Acara Umum has neither — the page behind each of those rows mounts an
 *   `EventKindGuard` that bounces the wrong one anyway.
 *
 * **An absent `event` yields nothing**, and the asymmetry with the kind filter
 * below is deliberate. `null` permissions mean "org member, unrestricted", which
 * is also what an unloaded event looks like — so reading the two as one fails
 * *open*: an operator's strip would render every pill, then narrow to the two
 * they hold once the event lands. Every pill in that gap is clickable, and most
 * of them 403, which is the one thing this menu exists to prevent. The kind axis
 * may safely keep everything while loading (a mismatch there is only a tab the
 * `EventKindGuard` bounces), but permissions cannot, so the answer while nothing
 * is known is an empty strip — `EventMenu` renders nothing for it, which is also
 * what it shows an operator whose categories open nothing.
 */
export function eventNavFor(
  event?: (Pick<SportEvent, "sport"> & { viewer_permissions?: EventOperatorPermissions | null }) | null,
): EventNavItem[] {
  if (!event) return [];

  const perm = event.viewer_permissions ?? null;
  const kind = eventKind(event);

  return EVENT_NAV.filter((item) => {
    if (item.gate === "org" ? !isOrgMember(perm) : !canAccessCategory(perm, item.gate)) return false;

    // Fails *open* while the event is loading, the same call the kind axis makes
    // below and for the same reason: `tracksDiscipline(undefined)` is false, so
    // asking it before `sport` lands would hide Jaminan and then pop it in. The
    // page behind it renders its own "belum diaktifkan" state for a cabang
    // without cards, so a tab kept one render too long is harmless — whereas a
    // tab that appears late reads as a menu that lost a page.
    if (item.cards && event.sport && !tracksDiscipline(event.sport)) return false;

    // `null` keeps the row, which is the loading case failing open. Spelled on
    // the resolved kind rather than on two booleans that disagree on purpose,
    // because a row now names the kinds that own it and a membership test cannot
    // be read two ways.
    return kind === null || item.kinds.includes(kind);
  });
}

/**
 * Which row the current path is on, or `""` when none is — the strip's
 * `activeKey`.
 *
 * Matched longest-segment-first so a child route lights its parent: standing on
 * `tickets/buyers` keeps Tiket lit, which is where the back link goes too.
 * Without the ordering, `tickets` would also claim `tickets/buyers` — same
 * answer here, but it would break the moment two segments share a prefix.
 */
export function activeEventNav(pathname: string, eventId: string): string {
  const base = `/organizer/events/${eventId}`;
  const rest = pathname.startsWith(base) ? pathname.slice(base.length).replace(/^\//, "") : "";

  const match = [...EVENT_NAV]
    .sort((a, b) => b.segment.length - a.segment.length)
    .find(({ segment }) => rest === segment || rest.startsWith(segment + "/"));

  return match?.segment ?? "";
}

/**
 * Where an operator lands when they open one of their events.
 *
 * `/edit` cannot be that destination, which is what this exists to fix: it is
 * `org`-gated — its `EventPlanPanel` reads `plan-orders`, an `org.admin` route,
 * *while the page loads* — so an operator sent there met a failure before
 * touching anything.
 *
 * Filters on the kind as well as the gate, and that needs the event's `sport`
 * (which `GET my-operator-events` now carries for exactly this). Gates alone
 * are not enough: `EVENT_NAV` lists `registrations` before `race-scan`, so a
 * `registration` operator on a fun run would land on the team list — a page
 * whose `EventKindGuard` bounces them to an empty state whose only button
 * leads to an `org.admin` page. The guard catches the mismatch; its way out is
 * a dead end for this viewer, so the redirect has to be right in the first
 * place.
 *
 * **Fails closed on an unknown kind**, the opposite of `eventNavFor()` above and
 * for the opposite reason: this one does not render a menu, it picks a
 * destination to send somebody to. A kept-too-long pill costs a render; a
 * redirect into a page the guard then bounces costs the whole arrival.
 *
 * `null` means these permissions open nothing on this event: possible, since
 * fixtures are competition-only and a `registration` operator reaches nothing at
 * all on an Acara Umum — better said plainly than redirected into a page that
 * will bounce.
 */
export function operatorLandingHref(
  assignment: EventOperatorPermissions & { event: { id: string; sport: SportDef | null } },
): string | null {
  const kind = eventKind(assignment.event);

  const first = EVENT_NAV.find((item) => {
    if (item.gate === "org" || !canAccessCategory(assignment, item.gate)) return false;
    return kind !== null && item.kinds.includes(kind);
  });

  return first ? `/organizer/events/${assignment.event.id}/${first.segment}` : null;
}
