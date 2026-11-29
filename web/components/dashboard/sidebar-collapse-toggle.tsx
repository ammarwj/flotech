"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { cn } from "@/lib/utils";
import { useSidebarCollapsed } from "@/lib/hooks/use-sidebar-collapsed";

/**
 * The one control that folds the desktop sidebar to an icon rail and back.
 * Bottom-left of the aside, under everything else — out of the way of the
 * nav itself, but still on-screen in both states so a collapsed rail never
 * strands the user with no way to expand it again.
 */
export function SidebarCollapseToggle({ collapsed }: { collapsed: boolean }) {
  const toggle = useSidebarCollapsed((s) => s.toggle);

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={collapsed ? "Perluas sidebar" : "Lipat sidebar"}
      title={collapsed ? "Perluas sidebar" : "Lipat sidebar"}
      className={cn(
        "flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
        collapsed ? "w-9 justify-center px-0" : "w-full"
      )}
    >
      {collapsed ? (
        <PanelLeftOpen className="h-[18px] w-[18px] shrink-0" />
      ) : (
        <>
          <PanelLeftClose className="h-[18px] w-[18px] shrink-0" />
          Lipat sidebar
        </>
      )}
    </button>
  );
}
