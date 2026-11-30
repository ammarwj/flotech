import {
  BarChart3,
  Banknote,
  CalendarClock,
  ClipboardList,
  Globe,
  IdCard,
  Images,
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

import { canAccessCategory, isOrgMember, type OperatorCategory } from "@/lib/event-operator-permissions";
import { hasFixtures, isRaceEvent } from "@/lib/race";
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
 * Which kind of event a destination belongs to.
 *
 * Mirrors the `requires` prop of the `RaceRouteGuard` the page already mounts,
 * so the menu and the guard cannot disagree about where a tab leads: a tab that
 * the strip offers and the guard then bounces is a dead end with extra steps.
 */
type Rail = "competition" | "race" | "both";

export type EventNavItem = {
  /** Path segment under `/organizer/events/{id}`; `""` is the event itself. */
  segment: string;
  label: string;
  icon: LucideIcon;
  gate: Gate;
  rail: Rail;
  /**
   * Only for a cabang that books players.
   *
   * A third axis rather than a narrower `rail`, because it asks a different
   * question: the rail is about the shape of the event (fixtures vs runners),
   * this is about the sport's stat columns. Jaminan is the one destination that
   * needs it — basketball and volleyball field teams, so the rail keeps them,
   * yet neither has a card column and the page there can only ever answer "not
   * enabled" (DepositService::forEvent() refuses it for exactly this reason).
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
  { segment: "edit", label: "Pengaturan", icon: Settings, gate: "org", rail: "both" },

  // --- Every day the event is live -------------------------------------------
  {
    segment: "schedule",
    label: "Jadwal & Klasemen",
    icon: CalendarClock,
    gate: "scheduling",
    rail: "competition",
  },
  {
    segment: "registrations",
    label: "Pendaftaran",
    icon: ClipboardList,
    gate: "registration",
    rail: "competition",
  },
  { segment: "race", label: "Pendaftaran", icon: Flag, gate: "org", rail: "race" },
  { segment: "tickets", label: "Tiket", icon: Ticket, gate: "ticketing", rail: "competition" },
  { segment: "scan", label: "Scan Tiket", icon: QrCode, gate: "ticketing", rail: "competition" },
  {
    segment: "race-scan",
    label: "Pengambilan Race Pack",
    icon: QrCode,
    gate: "registration",
    rail: "race",
  },
  { segment: "payments", label: "Pembayaran", icon: ReceiptText, gate: "org", rail: "both" },

  // --- Checked every few days -------------------------------------------------
  {
    segment: "personnel",
    label: "Petugas",
    icon: Users,
    gate: "documents",
    rail: "competition",
  },
  { segment: "media", label: "Galeri & Sponsor", icon: Images, gate: "documents", rail: "both" },
  {
    segment: "deposits",
    label: "Jaminan",
    icon: Banknote,
    gate: "org",
    rail: "competition",
    cards: true,
  },
  { segment: "stats", label: "Statistik", icon: BarChart3, gate: "org", rail: "both" },
  { segment: "race-refunds", label: "Refund", icon: Undo2, gate: "org", rail: "race" },

  // --- Set up once, rarely revisited ------------------------------------------
  {
    segment: "discount-codes",
    label: "Kode Diskon",
    icon: TicketPercent,
    gate: "registration",
    rail: "both",
  },
  {
    segment: "registration-form",
    label: "Formulir",
    icon: ClipboardList,
    gate: "org",
    rail: "both",
  },
  { segment: "operators", label: "Operator", icon: IdCard, gate: "org", rail: "both" },
  { segment: "domain", label: "Domain", icon: Globe, gate: "org", rail: "both" },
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
 * - **Rail.** A fun run has no fixtures and a tournament has no race pack, and
 *   the page behind each of those rows mounts a `RaceRouteGuard` that bounces
 *   the wrong one anyway.
 *
 * **An absent `event` yields nothing**, and the asymmetry with `hasFixtures()`
 * next door is deliberate. `null` permissions mean "org member, unrestricted",
 * which is also what an unloaded event looks like — so reading the two as one
 * fails *open*: an operator's strip would render all seventeen pills, then
 * narrow to the two they hold once the event lands. Every pill in that gap is
 * clickable, and thirteen of them 403, which is the one thing this menu exists
 * to prevent. The rail axis may safely keep everything while loading (a
 * mismatch there is only a tab the `RaceRouteGuard` bounces), but permissions
 * cannot, so the answer while nothing is known is an empty strip — `EventMenu`
 * renders nothing for it, which is also what it shows an operator whose
 * categories open nothing.
 */
export function eventNavFor(
  event?: (Pick<SportEvent, "sport"> & { viewer_permissions?: EventOperatorPermissions | null }) | null,
): EventNavItem[] {
  if (!event) return [];

  const perm = event.viewer_permissions ?? null;
  const race = isRaceEvent(event);
  const fixtures = hasFixtures(event);

  return EVENT_NAV.filter((item) => {
    if (item.gate === "org" ? !isOrgMember(perm) : !canAccessCategory(perm, item.gate)) return false;

    // Fails *open* while the event is loading, the same call the rail axis
    // makes next door and for the same reason: `tracksDiscipline(undefined)` is
    // false, so asking it before `sport` lands would hide Jaminan and then pop
    // it in. The page behind it renders its own "belum diaktifkan" state for a
    // cabang without cards, so a tab kept one render too long is harmless —
    // whereas a tab that appears late reads as a menu that lost a page.
    if (item.cards && event.sport && !tracksDiscipline(event.sport)) return false;

    // Read off the two helpers rather than one negated flag: they disagree on
    // purpose while the event is still loading, and that is what keeps the
    // strip from flickering.
    if (item.rail === "competition") return fixtures;
    if (item.rail === "race") return race;
    return true;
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
 * Filters on the rail as well as the gate, and that needs the event's `sport`
 * (which `GET my-operator-events` now carries for exactly this). Gates alone
 * are not enough: `EVENT_NAV` lists `registrations` before `race-scan`, so a
 * `registration` operator on a fun run would land on the team list — a page
 * whose `RaceRouteGuard` bounces them to an empty state whose only button
 * leads to an `org.admin` page. The guard catches the mismatch; its way out is
 * a dead end for this viewer, so the redirect has to be right in the first
 * place.
 *
 * `null` means these permissions open nothing on this event: possible, since
 * tickets and fixtures are both competition-only, and better said plainly than
 * redirected into a page that will bounce.
 */
export function operatorLandingHref(
  assignment: EventOperatorPermissions & { event: { id: string; sport: SportDef | null } },
): string | null {
  const race = isRaceEvent(assignment.event);
  const fixtures = hasFixtures(assignment.event);

  const first = EVENT_NAV.find((item) => {
    if (item.gate === "org" || !canAccessCategory(assignment, item.gate)) return false;
    if (item.rail === "competition") return fixtures;
    if (item.rail === "race") return race;
    return true;
  });

  return first ? `/organizer/events/${assignment.event.id}/${first.segment}` : null;
}
