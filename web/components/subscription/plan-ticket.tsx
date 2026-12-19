import type { ReactNode } from "react";

import { getPlanColor } from "@/lib/plan";
import { cn } from "@/lib/utils";

/**
 * One live plan purchase, drawn as a torn ticket stub: the plan on the stub,
 * the event it belongs to on the body, money on the right.
 *
 * The ticket is the one deliberate flourish on /organizer/billing, and it is
 * reserved for entitlements that are alive (a bill to settle, a credit to
 * spend, a plan an event runs on). Cancelled and superseded rows are a plain
 * list below it, so the shape itself says "this one still matters".
 *
 * The holes are circles in the page colour (`--bg`) sitting on the
 * perforation, clipped in half by the card's `overflow-hidden`. That keeps them
 * right in dark mode without a second set of colours.
 */
export function PlanTicket({
  planName,
  planSlug,
  tone = "plan",
  title,
  meta,
  amount,
  amountNote,
  actions,
}: {
  planName: string;
  planSlug?: string | null;
  /** `due` tints the stub as an outstanding bill instead of the plan colour. */
  tone?: "plan" | "due";
  title: ReactNode;
  meta?: ReactNode;
  amount: ReactNode;
  amountNote?: ReactNode;
  actions?: ReactNode;
}) {
  const accent = tone === "due" ? "var(--warning)" : getPlanColor(planSlug ?? "");

  return (
    <article className="relative flex flex-col overflow-hidden rounded-xl border border-border bg-card sm:flex-row">
      {/* Stub. A strip across the top on a phone, a column on the left from sm. */}
      <div
        className="flex items-center gap-2 px-4 py-2.5 sm:w-36 sm:shrink-0 sm:flex-col sm:items-start sm:justify-center sm:gap-1 sm:px-5 sm:py-4"
        style={{ background: `color-mix(in srgb, ${accent} 12%, transparent)` }}
      >
        <span
          className="text-lg font-bold leading-tight sm:text-xl"
          style={{ fontFamily: "var(--font-display)", color: accent }}
        >
          {planName}
        </span>
        {tone === "due" && <span className="text-xs text-muted-foreground">Belum lunas</span>}
      </div>

      {/* Perforation: dashed line plus a half-hole at each end. */}
      <div
        aria-hidden
        className="relative border-t-2 border-dashed border-[color-mix(in_srgb,var(--text-2)_22%,transparent)] sm:border-l-2 sm:border-t-0"
      >
        <span className="absolute -left-[12px] -top-[12px] h-[22px] w-[22px] rounded-full border border-border bg-[var(--bg)] sm:-left-[12px] sm:-top-[12px]" />
        <span className="absolute -right-[12px] -top-[12px] h-[22px] w-[22px] rounded-full border border-border bg-[var(--bg)] sm:-bottom-[12px] sm:-left-[12px] sm:right-auto sm:top-auto" />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 sm:px-5">
        {/* Title and money share the top row at every width: the amount is the
            second thing anyone reads here, and under the buttons on a phone it
            was the last. */}
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="break-words font-semibold leading-snug">{title}</div>
            {meta && <div className="mt-1 text-sm text-muted-foreground">{meta}</div>}
          </div>
          <div className="shrink-0 text-right">
            <div
              className="text-base font-bold tabular-nums sm:text-lg"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {amount}
            </div>
            {amountNote && (
              <div className="mt-0.5 text-xs text-muted-foreground">{amountNote}</div>
            )}
          </div>
        </div>
        {actions && <div className={cn("flex flex-wrap gap-2")}>{actions}</div>}
      </div>
    </article>
  );
}
