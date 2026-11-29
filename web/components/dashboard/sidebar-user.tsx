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
  const active = pathname === "/account";

  return (
    <NavRowTooltip label={name} collapsed={collapsed}>
      <Link
        href="/account"
        aria-current={active ? "page" : undefined}
        aria-label={`Akun — ${name}`}
        className={cn(
          "flex items-center gap-2.5 rounded-lg py-2 transition-colors",
          collapsed ? "justify-center px-0" : "px-2",
          active ? "bg-[var(--tint)]" : "hover:bg-accent"
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-semibold",
            active
              ? "bg-[var(--brand-600)] text-white"
              : "bg-[var(--surface)] text-muted-foreground"
          )}
        >
          {initials(name)}
        </span>
        {/* min-w-0 on the column, not just the lines: without it the flex item
            refuses to shrink below its longest unbroken string — an email — and
            pushes the sidebar wider than its track. */}
        <span className={cn("grid min-w-0 flex-1", collapsed && "sr-only")}>
          <span
            className={cn(
              "truncate text-sm font-semibold",
              active && "text-[var(--brand-700)]"
            )}
          >
            {user.full_name || "Akun"}
          </span>
          <span className="truncate text-xs text-muted-foreground">{user.email}</span>
        </span>
      </Link>
    </NavRowTooltip>
  );
}
