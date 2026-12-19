"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronRight } from "lucide-react";

import { getPlanOrders } from "@/lib/api/organizations";
import { canUpgrade, getPlanColor, planAllows } from "@/lib/plan";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { PlanUpgradeDialog } from "@/components/subscription/plan-upgrade-dialog";
import type { EventPlanOrder, SportEvent } from "@/types/api";

/** "12–14 Des 2026", "12 Des 2026", or null while the event has no dates. */
function eventDates(event: SportEvent): string | null {
  if (!event.start_date) return null;
  const fmt = (iso: string, withYear: boolean) =>
    new Date(iso).toLocaleDateString("id-ID", {
      day: "numeric",
      month: "short",
      ...(withYear ? { year: "numeric" } : {}),
    });
  if (!event.end_date || event.end_date === event.start_date) return fmt(event.start_date, true);
  return `${fmt(event.start_date, false)} – ${fmt(event.end_date, true)}`;
}

/**
 * The way up from "this feature is not in your plan".
 *
 * These notices used to link to /organizer/plans, which *buys a new credit*.
 * An organizer whose running event lacked certificates clicked "Upgrade paket",
 * landed on the catalogue, and raised an 800.000 Professional bill for a second
 * event they never meant to make, when what they wanted was Pro → Professional
 * on the event they already had for the difference. So this offers the upgrade
 * of an existing event first, and only falls back to buying a plan when no
 * event can be raised (no events yet, or all already on the top plan).
 *
 * Candidates are events whose plan lacks `featureKey` and whose order can still
 * be upgraded. One candidate opens the upgrade dialog straight away; several ask
 * which event first, because the plan belongs to the event, not the org.
 *
 * Reads the same `["plan-orders", orgId]` key as the billing page and
 * EventPlanPanel, and the upgrade dialog invalidates it.
 */
export function PlanUpgradeAction({
  orgId,
  events,
  featureKey,
  size,
}: {
  orgId: string | null;
  /** The events that could carry the feature: every org event, or just the one on screen. */
  events: SportEvent[] | null | undefined;
  featureKey: string;
  size?: "sm" | "default";
}) {
  const [picking, setPicking] = useState(false);
  const [order, setOrder] = useState<EventPlanOrder | null>(null);

  const ordersQuery = useQuery({
    queryKey: ["plan-orders", orgId],
    queryFn: () => getPlanOrders(orgId!),
    enabled: !!orgId,
  });

  const candidates = (events ?? [])
    .filter((e) => e.plan && !planAllows(e, featureKey))
    .map((e) => ({ event: e, order: ordersQuery.data?.find((o) => o.event_id === e.id) ?? null }))
    .filter((c): c is { event: SportEvent; order: EventPlanOrder } => canUpgrade(c.order));

  // While the orders load, say nothing rather than flash the buy-a-plan link
  // and then swap it for the upgrade button.
  if (ordersQuery.isLoading) {
    return (
      <Button size={size} disabled>
        <ArrowUpRight className="h-4 w-4" />
        Upgrade paket
      </Button>
    );
  }

  if (!orgId || candidates.length === 0) {
    return (
      <Button asChild size={size}>
        <Link href="/organizer/plans">
          <ArrowUpRight className="h-4 w-4" />
          Lihat paket
        </Link>
      </Button>
    );
  }

  const start = () => {
    if (candidates.length === 1) {
      setOrder(candidates[0].order);
      return;
    }
    setPicking(true);
  };

  return (
    <>
      <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-center">
        <Button size={size} onClick={start}>
          <ArrowUpRight className="h-4 w-4" />
          {candidates.length === 1 ? `Upgrade paket ${candidates[0].event.plan?.name ?? ""}`.trim() : "Upgrade paket event"}
        </Button>
        <Button asChild size={size} variant="ghost">
          <Link href="/organizer/plans">Beli paket untuk event baru</Link>
        </Button>
      </div>

      {candidates.length === 1 && (
        <p className="mt-2 max-w-sm text-xs text-muted-foreground">
          Untuk {candidates[0].event.name}. Cukup bayar selisihnya.
        </p>
      )}

      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent placement="sheet">
          <DialogHeader
            title="Event mana yang mau dinaikkan paketnya?"
            description="Paket berlaku per event. Kamu cukup membayar selisih dari paket yang sekarang."
          />
          <DialogBody className="gap-2">
            {candidates.map((c) => {
              const when = eventDates(c.event);
              return (
                <button
                  key={c.event.id}
                  type="button"
                  className="group flex w-full min-w-0 items-center gap-3 rounded-lg border border-border px-4 py-3 text-left transition-colors hover:border-[var(--brand-600)] hover:bg-[var(--tint)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-600)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)]"
                  onClick={() => {
                    setPicking(false);
                    setOrder(c.order);
                  }}
                >
                  <span className="min-w-0 flex-1">
                    {/* Wraps instead of truncating: these names run long and
                        often differ only at the end ("… (SD/MI & SMP/MTS)"),
                        so a cut name can make two events look identical. */}
                    <span className="block break-words text-sm font-semibold leading-snug">
                      {c.event.name}
                    </span>
                    {when && (
                      <span className="mt-1 block text-xs text-muted-foreground">{when}</span>
                    )}
                  </span>
                  {c.event.plan && (
                    <span
                      className="shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                      style={{
                        color: getPlanColor(c.event.plan.slug),
                        background: `color-mix(in srgb, ${getPlanColor(c.event.plan.slug)} 12%, transparent)`,
                      }}
                    >
                      {c.event.plan.name}
                    </span>
                  )}
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                </button>
              );
            })}
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setPicking(false)}>
              Batal
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {order && orgId && (
        <PlanUpgradeDialog
          orgId={orgId}
          order={order}
          open
          highlightFeature={featureKey}
          onOpenChange={(next) => !next && setOrder(null)}
        />
      )}
    </>
  );
}
