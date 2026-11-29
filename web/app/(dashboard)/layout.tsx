"use client";

import { useEffect } from "react";

import { AuthGate } from "@/components/auth/auth-gate";
import { ImpersonationBanner } from "@/components/auth/impersonation-banner";
import { SidebarNav, MobileTabBar } from "@/components/dashboard/sidebar-nav";
import { SidebarCollapseToggle } from "@/components/dashboard/sidebar-collapse-toggle";
import { SidebarUser } from "@/components/dashboard/sidebar-user";
import { PersonaBadge } from "@/components/dashboard/persona-badge";
import { UserMenu } from "@/components/dashboard/user-menu";
import { MobileMenu } from "@/components/dashboard/mobile-menu";
import { Logo } from "@/components/shared/logo";
import { ThemeToggleButton } from "@/components/shared/theme-toggle-button";
import { useSidebarCollapsed } from "@/lib/hooks/use-sidebar-collapsed";
import { cn } from "@/lib/utils";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const collapsed = useSidebarCollapsed((s) => s.collapsed);
  const hydrate = useSidebarCollapsed((s) => s.hydrate);
  useEffect(() => hydrate(), [hydrate]);

  return (
    <AuthGate>
      {/* `dash` is what globals.css hangs `--chrome-top` and `--sidebar-w`
          off: when the impersonation strip is present the two sticky
          children (sidebar, header) have to start under it instead of at 0
          (see the note in impersonation-banner), and `dash-collapsed` folds
          the sidebar to its icon rail width — one variable so the grid
          column and the aside's own content can't disagree about it. */}
      <div
        className={cn(
          "dash min-h-screen md:grid md:grid-cols-[var(--sidebar-w)_1fr] md:transition-[grid-template-columns] md:duration-200",
          collapsed && "dash-collapsed"
        )}
      >
      {/* Full width, above both columns — it speaks for the whole session, so
          the sidebar must not crop it. */}
      <ImpersonationBanner />

      {/* Sidebar (desktop) */}
      <aside className="sticky top-[var(--chrome-top)] hidden h-[calc(100vh-var(--chrome-top))] flex-col border-r border-border bg-[var(--bg-alt)] p-4 md:flex">
        <div className={cn("py-2", collapsed ? "flex justify-center" : "px-2")}>
          <Logo compact={collapsed} />
        </div>
        <div className="sidebar-scroll mt-6 flex-1 overflow-y-auto">
          <SidebarNav collapsed={collapsed} />
        </div>
        {/* Who is signed in, directly above the fold toggle: it moved out of
            the header, where a long email shared a row with the page title. */}
        <div className="mt-4 border-t border-border pt-3">
          <SidebarUser collapsed={collapsed} />
        </div>
        {/* Bottom-left, always reachable regardless of fold state — the one
            control that gets you back out of the icon rail. Centred only
            when collapsed: the button itself shrinks to an icon-sized
            square then (`w-9` in SidebarCollapseToggle), and without this
            wrapper centering it it's left-aligned in the full-width row
            like every other state of this div. */}
        <div className={cn("mt-1", collapsed && "flex justify-center")}>
          <SidebarCollapseToggle collapsed={collapsed} />
        </div>
      </aside>

      {/* Content — min-w-0 so a wide child (bracket, table) scrolls inside its
          own box instead of stretching the grid column and the page with it. */}
      <div className="flex min-h-screen min-w-0 flex-col">
        <header className="sticky top-[var(--chrome-top)] z-30 flex h-16 items-center justify-between gap-4 border-b border-border bg-[color-mix(in_srgb,var(--surface)_85%,transparent)] px-5 backdrop-blur-md md:px-6">
          <div className="md:hidden">
            <Logo />
          </div>
          {/* The mode switcher used to sit here, beside the logo on every
              page. It was easy to hit by accident, and switching also rewrites
              `default_mode`, so a stray click changed where the next login
              lands too. It lives on /account now — a deliberate place for a
              setting only ~3% of accounts ever change. What stays in its place
              is the half that was worth keeping: a label saying which hat is
              on, which the switcher only answered as a side effect. */}
          <PersonaBadge />
          <div className="ml-auto flex items-center gap-3">
            <div className="hidden items-center gap-3 md:flex">
              <ThemeToggleButton />
              <UserMenu />
            </div>
            <MobileMenu />
          </div>
        </header>
        {/* clip, not hidden: `overflow: hidden` on either axis makes this a
            scroll container, and a scroll container becomes the scrollport for
            sticky descendants — the event form's sticky footer and its lg:sticky
            aside would quietly stop sticking. `clip` cuts without that. A net
            under the real fixes, not a substitute for them. */}
        <main className="flex-1 overflow-x-clip px-5 py-6 pb-24 md:px-8 md:py-8 md:pb-8">
          {children}
        </main>
      </div>

        {/* Bottom tab bar (mobile) */}
        <MobileTabBar />
      </div>
    </AuthGate>
  );
}
