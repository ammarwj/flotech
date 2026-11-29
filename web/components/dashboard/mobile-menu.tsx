"use client";

import { useState } from "react";
import Link from "next/link";
import { LogOut, UserRound } from "lucide-react";

import { Button } from "@/components/ui/button";
import { MobileNavList, PERSONA_LABEL, usePersona } from "@/components/dashboard/sidebar-nav";
import { MobileMenuButton, MobileSheet, useSheetClose } from "@/components/shared/mobile-sheet";
import { ThemeToggleButton } from "@/components/shared/theme-toggle-button";
import { useLogout } from "@/lib/hooks/use-logout";
import { useAuthStore } from "@/stores/auth-store";

/**
 * The dashboard's mobile chrome. Below `md` the header only has room for the
 * logo and this button, so every control that lives in the desktop header —
 * theme, account, sign out — moves in here.
 *
 * It carries the full menu for the same reason. MobileTabBar shows only the five
 * items flagged `mobile`, so without the grouped list here most of the admin
 * pages are simply unreachable below `md`.
 *
 * The mode switcher is deliberately NOT here any more: it lives on /account,
 * which this panel links to. On a phone the panel is a tap away from every
 * page, so an inline switcher was as easy to brush past as the header one was
 * — and switching rewrites `default_mode`, not just the route.
 */
export function MobileMenu() {
  const [open, setOpen] = useState(false);

  return (
    <>
      {/* md:hidden sits on the wrapper, not the button: `.theme-toggle` sets
          `display: grid` unlayered in globals.css, and unlayered CSS beats every
          layered Tailwind utility — on the button itself it stayed visible on
          desktop. */}
      <div className="md:hidden">
        <MobileMenuButton onClick={() => setOpen(true)} expanded={open} />
      </div>
      {/* Mounted only while open, so each open starts from a clean panel. */}
      {open ? <Panel onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function Panel({ onClose }: { onClose: () => void }) {
  const user = useAuthStore((s) => s.user);
  const persona = usePersona();
  const { logout, pending } = useLogout();

  return (
    <MobileSheet
      label="Menu"
      closeAbove={768}
      onClose={onClose}
      header={
        <>
          <div className="truncate text-sm font-semibold">{user?.full_name}</div>
          <div className="truncate text-xs text-muted-foreground">{user?.email}</div>
          {/* PersonaBadge is `md:inline-flex`, so on a phone this panel is the
              only place the current hat is named. */}
          <div className="mt-1.5 text-xs font-semibold text-[var(--brand-600)]">
            {PERSONA_LABEL[persona]}
          </div>
        </>
      }
      footer={
        <Button variant="outline" className="w-full" onClick={logout} disabled={pending}>
          <LogOut className="h-4 w-4" />
          {pending ? "Keluar…" : "Keluar"}
        </Button>
      }
    >
      <Body />
    </MobileSheet>
  );
}

/** Inside the sheet, so it can dismiss it *with* the exit animation. */
function Body() {
  const close = useSheetClose();

  return (
    <>
      {/* -mx-2 so the rows' own px-3 lines their labels up with the headings
          above and below, while their hover/active fill still reaches wider. */}
      <div className="grid gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Menu
        </span>
        <div className="-mx-2">
          <MobileNavList onNavigate={close} />
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border pt-5">
        <span className="text-sm font-medium">Tema</span>
        <ThemeToggleButton />
      </div>

      {/* Account settings live outside every mode's nav, so this panel is the
          only route to them on a phone — MobileTabBar only renders nav items. */}
      <Button variant="outline" className="w-full justify-start" asChild onClick={close}>
        <Link href="/account">
          <UserRound className="h-4 w-4" />
          Akun Saya
        </Link>
      </Button>
    </>
  );
}
