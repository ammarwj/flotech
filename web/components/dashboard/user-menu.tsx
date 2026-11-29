"use client";

import { LogOut } from "lucide-react";

import { useLogout } from "@/lib/hooks/use-logout";
import { Button } from "@/components/ui/button";

/**
 * Sign out, in the dashboard header.
 *
 * It used to carry the signed-in name and email and a link to /account too;
 * both now live at the foot of the sidebar (`SidebarUser`), where a long email
 * no longer shares a row with the page's own title. Leaving a second copy here
 * would be the same identity printed twice on one screen.
 *
 * Only rendered from `md` up — below that the header has no room and these
 * controls live in `MobileMenu` instead, which shares `useLogout` with this.
 */
export function UserMenu() {
  const { logout, pending } = useLogout();

  return (
    <Button variant="outline" size="sm" onClick={logout} disabled={pending}>
      <LogOut className="h-4 w-4" />
      {pending ? "Keluar…" : "Keluar"}
    </Button>
  );
}
