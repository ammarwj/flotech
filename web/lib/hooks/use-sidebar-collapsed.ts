"use client";

import { create } from "zustand";

const STORAGE_KEY = "flo:sidebar-collapsed";

function readStored(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeStored(collapsed: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // Private mode / quota. The toggle still works, it just forgets.
  }
}

/**
 * Whether the desktop sidebar is folded to an icon rail. Persisted the same
 * way `useNavGroups` (in sidebar-nav.tsx) persists folded nav groups — module
 * level zustand rather than layout-local `useState`, hydrated from an effect
 * so the server-rendered (always expanded) shell never mismatches the client
 * on first paint.
 */
export const useSidebarCollapsed = create<{
  collapsed: boolean;
  hydrated: boolean;
  hydrate: () => void;
  toggle: () => void;
}>((set, get) => ({
  collapsed: false,
  hydrated: false,
  hydrate: () => {
    if (get().hydrated) return;
    set({ collapsed: readStored(), hydrated: true });
  },
  toggle: () =>
    set((s) => {
      const collapsed = !s.collapsed;
      writeStored(collapsed);
      return { collapsed };
    }),
}));
