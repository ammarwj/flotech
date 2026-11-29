"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";

import { getEvent } from "@/lib/api/events";
import { useActiveOrg } from "@/lib/hooks/use-active-org";
import { EventMenu } from "@/components/event/event-menu";
import { EventStatusBadge } from "@/components/shared/status-badge";

/**
 * Wraps every page under one event, so the menu is mounted once rather than
 * rebuilt by eighteen `PageHeader`s each with its own idea of which
 * destinations exist.
 *
 * The event is fetched here under the **same** query key the pages use
 * (`["event", orgId, eventId]`, `enabled: !!orgId`), so this is a cache hit for
 * the sixteen that already fetch it — no second request — and it gives the menu
 * a permission set on the two that do not (`payments`, `stats`).
 *
 * The name renders as context rather than a heading: `PageHeader` below it
 * already emits the `h1`, and two of those would leave a screen reader with no
 * way to tell the event from the section of it being looked at. It is also why
 * the back link lives here — one per page, above the menu, instead of each page
 * carrying its own copy pointing at the same list.
 *
 * Deliberately renders `children` whatever the query does. A page that handles
 * its own loading and error states must keep doing so: gating children on this
 * query would hide a working page behind a spinner it does not own, and the two
 * pages that never fetch the event would never render at all.
 */
export default function EventLayout({ children }: { children: React.ReactNode }) {
  const params = useParams<{ id: string }>();
  const eventId = params.id;
  const { orgId, hasNoOrg } = useActiveOrg();

  const eventQuery = useQuery({
    queryKey: ["event", orgId, eventId],
    queryFn: () => getEvent(orgId!, eventId),
    enabled: !!orgId,
  });

  const event = eventQuery.data;

  // This is now the only way out of fourteen pages, so it has to lead
  // somewhere the viewer can actually open. `/organizer/events` lists by
  // `organization_id` and is `tenant`-gated, so for an account with no org
  // seat it is a permanent dead end — the very reason the sidebar sends those
  // accounts to the operator picker instead. Same predicate as
  // `OPERATOR_ONLY_NAV`.
  const backHref = hasNoOrg ? "/organizer/operating" : "/organizer/events";

  return (
    <>
      <div className="mb-4">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronLeft className="h-4 w-4" />
          {hasNoOrg ? "Event yang kamu kelola" : "Daftar event"}
        </Link>
        {event && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-base font-semibold break-words">{event.name}</span>
            <EventStatusBadge status={event.status} />
          </div>
        )}
      </div>

      <EventMenu event={event} eventId={eventId} />
      {children}
    </>
  );
}
