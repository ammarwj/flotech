"use client";

import { usePathname } from "next/navigation";

import { activeEventNav, eventNavFor } from "@/lib/event-nav";
import { PillTabs, type PillTabItem } from "@/components/event/pill-tabs";
import type { EventOperatorPermissions, SportEvent } from "@/types/api";

/**
 * The menu of everything an event holds, rendered on every page under it.
 *
 * It replaces a hub: there used to be no shared nav at all, so reaching the
 * scanner from the schedule meant going back to the event, finding the right
 * outline button in a row of six, and for ten of the eighteen pages there was
 * no button anywhere — only a card on `/organizer/events`, which renders empty
 * for an event operator. Hence the one keyboard-reachable strip, with a `href`
 * per pill so every destination can be bookmarked and middle-clicked.
 *
 * Filtering is the other half, and it is what makes a strip of fifteen usable:
 * `eventNavFor()` drops what this viewer cannot open, so an operator holding
 * `ticketing` sees two pills rather than fifteen with thirteen that 403.
 *
 * Renders nothing until the event arrives: permissions are unknowable before
 * then, and a strip built on "unknown" would offer an operator every pill and
 * then drop thirteen of them (see `eventNavFor()`).
 */
export function EventMenu({
  event,
  eventId,
}: {
  event?: (Pick<SportEvent, "sport"> & { viewer_permissions?: EventOperatorPermissions | null }) | null;
  eventId: string;
}) {
  const pathname = usePathname();
  const items = eventNavFor(event);

  // Either the event has not loaded yet, or this operator's categories open
  // nothing on it. Saying nothing beats an empty bordered strip, which reads as
  // a control that failed to load — the call `Proof()` makes when every counter
  // is off.
  if (items.length === 0) return null;

  const tabs: PillTabItem[] = items.map(({ segment, label, icon }) => ({
    key: segment,
    label,
    icon,
    href: `/organizer/events/${eventId}/${segment}`,
  }));

  return (
    <div className="mb-6">
      {/* One scrolling row at every width, not wrapped: fifteen destinations
          wrap to three rows of chrome above every page, which pushes the page's
          own heading off a laptop screen. The active pill is scrolled into
          view, so the current place is never the one hidden. */}
      <PillTabs
        items={tabs}
        activeKey={activeEventNav(pathname, eventId)}
        tone="tint"
        label="Menu event"
        wrap={false}
      />
    </div>
  );
}
