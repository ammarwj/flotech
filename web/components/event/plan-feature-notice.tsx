"use client";

import Link from "next/link";
import { Lock } from "lucide-react";

import { Button } from "@/components/ui/button";
import { PlanUpgradeAction } from "@/components/subscription/plan-upgrade-action";
import type { SportEvent } from "@/types/api";

/**
 * A feature this event's plan does not include.
 *
 * Deliberately says "paket event ini", not "paketmu": the organizer may well
 * have the feature on another event running right now.
 *
 * It used to say the plan was locked to the event and point at the catalogue
 * for "the next event". That stopped being true when upgrades landed, and the
 * catalogue link is how an organizer ended up buying a second plan instead of
 * raising the one they had. With `upgrade` given, the action is the upgrade of
 * an existing event (PlanUpgradeAction); without it, a plain link remains for
 * callers that hold no events.
 */
export function PlanFeatureNotice({
  feature,
  upgrade,
}: {
  feature: string;
  upgrade?: {
    orgId: string | null;
    events: SportEvent[] | null | undefined;
    featureKey: string;
  };
}) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-5 text-sm sm:flex-row sm:items-center">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--bg-soft)] text-muted-foreground">
        <Lock className="h-4 w-4" />
      </span>
      <p className="flex-1 text-muted-foreground">
        <span className="font-semibold text-foreground">{feature}</span> tidak termasuk dalam paket
        event ini. Naikkan paket eventnya dan cukup bayar selisihnya.
      </p>
      {upgrade ? (
        <div>
          <PlanUpgradeAction
            orgId={upgrade.orgId}
            events={upgrade.events}
            featureKey={upgrade.featureKey}
            size="sm"
          />
        </div>
      ) : (
        <Button asChild size="sm" variant="outline">
          <Link href="/organizer/plans">Lihat paket</Link>
        </Button>
      )}
    </div>
  );
}
