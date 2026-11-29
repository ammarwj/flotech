"use client";

import { IdCard, LayoutDashboard, ShieldCheck, ClipboardList, Trophy, type LucideIcon } from "lucide-react";

import { PERSONA_LABEL, usePersona, type DashboardPersona } from "@/components/dashboard/sidebar-nav";
import { useAuthStore } from "@/stores/auth-store";

const ICON: Record<DashboardPersona, LucideIcon> = {
  super_admin: ShieldCheck,
  organizer: LayoutDashboard,
  operator: IdCard,
  participant: Trophy,
  officiating: ClipboardList,
};

/**
 * Names the hat this session is currently wearing, in the dashboard header.
 *
 * The mode switcher used to sit in this spot and answered the same question as
 * a side effect of offering the choice; moving it to /account left the header
 * saying nothing at all about who you are — which matters most for the two
 * accounts that cannot tell from the menu alone, an event operator (whose
 * sidebar is one row) and an admin who is impersonating someone.
 *
 * Reads `usePersona()`, the same answer the sidebar builds its menu from, so
 * the label can never name a role the menu isn't showing.
 *
 * Deliberately not a link or a button. The thing it names is changed on
 * /account now, and making the label clickable would rebuild the stray-click
 * target that move was meant to remove.
 */
export function PersonaBadge() {
  const user = useAuthStore((s) => s.user);
  const persona = usePersona();
  const Icon = ICON[persona];

  // Until me() resolves, `usePersona()` falls back to the stored mode, which
  // reads "Organizer" for every account. A badge that renames itself a tick
  // later is worse than one that arrives a tick late.
  if (!user) return null;

  return (
    <span className="hidden items-center gap-1.5 rounded-full border border-border bg-[var(--surface)] py-1 pl-2.5 pr-3 text-xs font-semibold text-muted-foreground md:inline-flex">
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {PERSONA_LABEL[persona]}
    </span>
  );
}
