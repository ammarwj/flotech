"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { cn } from "@/lib/utils";
import { useSidebarCollapsed } from "@/lib/hooks/use-sidebar-collapsed";
import { NavRowTooltip } from "@/components/dashboard/nav-row-tooltip";

/**
 * The one control that folds the desktop sidebar to an icon rail and back.
 * Bottom-left of the aside, under everything else — out of the way of the
 * nav itself, but still on-screen in both states so a collapsed rail never
 * strands the user with no way to expand it again.
 *
 * Collapsed, the label is `sr-only` and comes back on hover/focus through
 * `NavRowTooltip` — same contract as every other collapsed row in
 * `sidebar-nav.tsx`, so this button doesn't read as a different kind of
 * control just because it lives outside that list.
 */
export function SidebarCollapseToggle({ collapsed }: { collapsed: boolean }) {
  const toggle = useSidebarCollapsed((s) => s.toggle);
  const label = collapsed ? "Tampilkan" : "Sembunyikan";

  return (
    <NavRowTooltip label={label} collapsed={collapsed}>
      <button
        type="button"
        onClick={toggle}
        aria-label={label}
        className={cn(
          "flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
          collapsed ? "w-9 justify-center px-0" : "w-full"
        )}
      >
        {collapsed ? (
          <PanelLeftOpen className="h-[18px] w-[18px] shrink-0" />
        ) : (
          <PanelLeftClose className="h-[18px] w-[18px] shrink-0" />
        )}
        <span className={collapsed ? "sr-only" : undefined}>{label}</span>
      </button>
    </NavRowTooltip>
  );
}
