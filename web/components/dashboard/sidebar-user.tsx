"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { NavRowTooltip } from "@/components/dashboard/nav-row-tooltip";

/** Initials for the avatar: "Ammar Wijaya" → "AW", one word → one letter. */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/**
 * Who is signed in, at the foot of the desktop sidebar, linking to /account.
 *
 * It used to live in the header, where a long email competed with the page's
 * own title for the same row. Down here it reads as what it is — the session,
 * not the page — and it sits next to the one setting that now lives on
 * /account, the mode switcher.
 *
 * Collapsed, it becomes the avatar alone and the name comes back on
 * hover/focus through `NavRowTooltip`: the same contract every other collapsed
 * row in this sidebar follows, so it can't read as a different kind of control
 * just because it is a link to a page rather than a nav item.
 */
export function SidebarUser({ collapsed }: { collapsed: boolean }) {
  const user = useAuthStore((s) => s.user);
  const pathname = usePathname();

  // Nothing to show until AuthGate's me() resolves. A placeholder row would
  // only flash, and this is the foot of the sidebar — nothing below it moves.
  if (!user) return null;

  const name = user.full_name || user.email;

  // `aria-current` still tracks the route — a screen reader does need to know
  // when this link is the page you are on. What does NOT track it is the
  // styling: this block names who is signed in, and that is true on every
  // page, so dimming it everywhere except /account made the session look like
  // a nav row that happens to be unselected. It reads better held at its lit
  // weight throughout, with hover and the brand-filled avatar doing the work
  // the active state used to.
  const onAccount = pathname === "/account";

  return (
    <NavRowTooltip label={name} collapsed={collapsed}>
      <Link
        href="/account"
        aria-current={onAccount ? "page" : undefined}
        aria-label={`Akun — ${name}`}
        className={cn(
          "flex items-center gap-2.5 rounded-lg py-2 transition-colors",
          collapsed ? "justify-center px-0" : "px-2",
          // Hover deepens the tint by a tenth rather than a third: at 30%
          // brand the light theme jumped to #A8C3F1, a different colour
          // rather than the same one pressed.
          "bg-[var(--tint)] hover:bg-[color-mix(in_srgb,var(--tint)_90%,var(--brand-600))]"
        )}
      >
        <span
          aria-hidden="true"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--brand-600)] text-xs font-semibold text-white"
        >
          {initials(name)}
        </span>
        {/* min-w-0 on the column, not just the lines: without it the flex item
            refuses to shrink below its longest unbroken string — an email — and
            pushes the sidebar wider than its track. */}
        <span className={cn("grid min-w-0 flex-1", collapsed && "sr-only")}>
          {/* `foreground`, not brand-700: `--tint` is a near-black in dark
              mode (#142036), where the brand ink lands at 1.7:1 — invisible.
              The tinted plate already says this row is the account. */}
          <span className="truncate text-sm font-semibold text-foreground">
            {user.full_name || "Akun"}
          </span>
          {/* `text-2`, not `muted`: the muted grey lands at 4.30:1 on the
              light tint, just under the 4.5 floor for text this size. */}
          <span className="truncate text-xs text-[var(--text-2)]">{user.email}</span>
        </span>
      </Link>
    </NavRowTooltip>
  );
}
