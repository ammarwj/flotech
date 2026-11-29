"use client";

import { useEffect, useRef, type Ref } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

export type PillTabItem = {
  key: string;
  label: string;
  icon?: LucideIcon;
  /**
   * Makes this pill a link rather than a button, for a strip that navigates
   * between routes instead of switching state in place. Mixing the two in one
   * strip is allowed and meaningful: a destination that is a real page gets a
   * URL people can bookmark, share and middle-click, while a view that only
   * exists in this component's state stays a button.
   */
  href?: string;
};

/** Filled brand pill (page tabs) or soft tint (category filter). */
export type PillTone = "solid" | "tint";

const TONE: Record<PillTone, { strip: string; active: string; padding: string }> = {
  solid: {
    strip: "font-semibold",
    active: "bg-[var(--brand-600)] text-white",
    padding: "px-4",
  },
  tint: {
    strip: "font-medium",
    active: "bg-[var(--tint)] text-[var(--brand-700)]",
    padding: "px-3.5",
  },
};

/**
 * The pill strips used across the app — a tab bar, a category filter, and the
 * event menu, which are the same control with different colours.
 *
 * An item with `href` renders as a link, so a strip can navigate between routes
 * (see EventMenu) rather than switch state in place.
 *
 * Wraps from `sm` up by default, scrolls sideways below it. An event with a
 * dozen long category names ("TUNGGAL USIA DINI PUTRA"…) has nowhere to put
 * them on a desktop row, and hiding two thirds of them behind a sideways scroll
 * on the widest screen is the wrong trade; on a phone the same wrap would eat
 * several rows of a screen that has none to spare. Past a certain length the
 * trade flips, which is what `wrap={false}` is for — see the prop.
 *
 * Two details are load-bearing:
 *
 * - `overflow-x-auto` holds at every width. It used to flip to
 *   `sm:overflow-visible`, which let the pills spill straight out of the
 *   rounded border once they no longer fit — the bug this component replaces.
 *   While wrapping there is nothing to overflow anyway, so it costs nothing,
 *   and it is what makes `wrap={false}` a one-line change rather than a mode.
 * - `rounded-3xl`, not `rounded-full`. A browser scales a radius down to half
 *   the box, so a single row still renders as a perfect pill, while a wrapped
 *   block gets sane corners instead of giant lozenge ends.
 */
export function PillTabs({
  items,
  activeKey,
  onSelect,
  tone = "solid",
  label,
  wrap = true,
}: {
  items: PillTabItem[];
  activeKey: string;
  /** Optional once items carry `href`: a strip of links has nothing to select. */
  onSelect?: (key: string) => void;
  tone?: PillTone;
  /**
   * Whether the strip may become a block of rows from `sm` up. Default yes,
   * which is right for the strips this component was built for: a handful of
   * pills, all of them worth seeing at once on a desktop.
   *
   * `false` keeps it one scrolling row at every width — for a strip long enough
   * that wrapping costs more than scrolling does. The event menu is the case:
   * fifteen destinations wrap to three rows of chrome above every page, which
   * pushes the page's own heading off a laptop screen. One row that scrolls is
   * the same gesture a phone already uses, and the active pill is scrolled into
   * view, so nothing is hidden by surprise.
   */
  wrap?: boolean;
  /**
   * Names the strip for assistive tech. Worth setting when the strip navigates
   * a page's whole sub-section ("Menu event"), where "list of links" alone
   * leaves a screen-reader user guessing which list they just landed in.
   */
  label?: string;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLElement>(null);
  const t = TONE[tone];

  // Centre the selected pill while the strip is still a scrolling row. Without
  // it, landing on a category that sits eighth in the list shows a strip that
  // looks like it starts at "Semua" with nothing selected.
  useEffect(() => {
    const box = scrollerRef.current;
    const pill = activeRef.current;
    if (!box || !pill) return;

    // Assigning scrollLeft rather than scrollIntoView(): the latter also walks
    // up and scrolls the *page*, which on mount would yank the visitor past the
    // event header. Once the strip wraps there is nothing to scroll and this is
    // a no-op.
    box.scrollLeft = Math.max(0, pill.offsetLeft - (box.clientWidth - pill.offsetWidth) / 2);
  }, [activeKey]);

  return (
    <div
      ref={scrollerRef}
      // `aria-label` needs a role to land on: a bare div is `generic`, and a
      // label on a generic element is dropped by most screen readers, so
      // "Menu event" would never be announced. Only when labelled — an
      // unnamed `navigation` landmark is noise in the landmark list.
      role={label ? "navigation" : undefined}
      aria-label={label}
      className={cn(
        // relative: makes this the offsetParent the centring maths measures against.
        "pill-strip relative inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-3xl border border-border bg-[var(--surface)] p-1 text-sm",
        wrap && "sm:flex-wrap",
        t.strip
      )}
    >
      {items.map(({ key, label: itemLabel, icon: Icon, href }) => {
        const active = key === activeKey;
        const pill = cn(
          "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full py-1.5 transition-colors",
          t.padding,
          active ? t.active : "text-muted-foreground hover:text-foreground"
        );

        return href ? (
          <Link
            key={key}
            ref={active ? (activeRef as Ref<HTMLAnchorElement>) : undefined}
            href={href}
            aria-current={active ? "page" : undefined}
            className={pill}
          >
            {Icon && <Icon className="h-4 w-4" />}
            {itemLabel}
          </Link>
        ) : (
          <button
            key={key}
            ref={active ? (activeRef as Ref<HTMLButtonElement>) : undefined}
            type="button"
            onClick={() => onSelect?.(key)}
            aria-current={active ? "page" : undefined}
            className={pill}
          >
            {Icon && <Icon className="h-4 w-4" />}
            {itemLabel}
          </button>
        );
      })}
    </div>
  );
}
