"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * The label for a collapsed nav row, shown on hover/focus beside the icon.
 *
 * Portalled to `<body>` rather than rendered inline: the sidebar nav lives in
 * an `overflow-y-auto` column (see the dashboard layout), and a tooltip
 * positioned relative to its own row would get clipped the moment that row
 * isn't near the top of the scroll area — exactly the rows a long menu has
 * the most of. Positioning off the anchor's own `getBoundingClientRect()`
 * (same technique as `TeamCombobox`'s portalled list) sidesteps that
 * entirely.
 *
 * Only rendered while `collapsed` — the expanded sidebar already prints the
 * label next to the icon, so a second copy of it floating on hover there
 * would just be noise.
 */
export function NavRowTooltip({
  label,
  collapsed,
  children,
}: {
  label: string;
  collapsed?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(0);
  const [top, setTop] = useState(0);
  const anchorRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setLeft(r.right + 10);
    setTop(r.top + r.height / 2);
  }, [open]);

  if (!collapsed) return <>{children}</>;

  return (
    <div
      ref={anchorRef}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {open &&
        createPortal(
          <span
            role="tooltip"
            style={{ position: "fixed", left, top, transform: "translateY(-50%)" }}
            className="z-[60] rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground shadow-[var(--shadow-lg)]"
          >
            {label}
          </span>,
          document.body
        )}
    </div>
  );
}
