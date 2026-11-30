"use client";

import { BadgeCheck, ShieldAlert } from "lucide-react";

import { initials } from "@/lib/name";
import { PERSONA_LABEL, usePersona } from "@/components/dashboard/sidebar-nav";
import { useAuthStore } from "@/stores/auth-store";

/**
 * Who this account is, at the top of /account.
 *
 * The page used to open on the change-password form — a page titled "Akun
 * Saya" that never showed the account. This is the answer to the question the
 * title asks, and everything below it is a thing you can change about it.
 *
 * Deliberately the same tinted plate and brand-filled avatar as `SidebarUser`,
 * which is what people click to get here: the small block in the corner opens
 * into the same object, larger. A differently-styled identity card would read
 * as a different account.
 *
 * It is a plate rather than a `Card` for the same reason — three identical
 * rounded cards stacked down a page is the shape that makes an interface look
 * generated, and this one is not a section of settings, it is the subject they
 * all act on.
 */
export function AccountIdentity() {
  const user = useAuthStore((s) => s.user);
  const impersonating = useAuthStore((s) => s.impersonating);
  const persona = usePersona();

  // Nothing to draw until me() resolves (AuthGate flips `ready` on the token,
  // a tick earlier). A skeleton here would only flash.
  if (!user) return null;

  const name = user.full_name || user.email;

  return (
    <div className="mb-6 rounded-xl border border-border bg-[var(--tint)] p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-4">
        <span
          aria-hidden="true"
          className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-[var(--brand-600)] text-lg font-semibold text-white sm:h-16 sm:w-16 sm:text-xl"
        >
          {initials(name)}
        </span>

        <div className="min-w-0 flex-1">
          <h2
            className="truncate text-xl font-bold tracking-tight sm:text-2xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {user.full_name || "Belum ada nama"}
          </h2>
          {/* The address and whether it is confirmed, on one line: they are one
              fact, and the badge below a form field is where this used to live
              — far from the identity it describes. */}
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 truncate text-sm text-[var(--text-2)]">{user.email}</span>
            {user.is_verified ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--success)]">
                <BadgeCheck className="h-3.5 w-3.5" />
                Terverifikasi
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--warning)]">
                <ShieldAlert className="h-3.5 w-3.5" />
                Belum verifikasi
              </span>
            )}
          </div>
        </div>

        {/* Same answer the header badge gives, from the same `usePersona()` —
            useful here because this page belongs to no mode, so the sidebar
            beside it is whichever hat was last worn. */}
        <span className="shrink-0 rounded-full bg-[var(--surface)] px-3 py-1 text-xs font-semibold text-[var(--text-2)]">
          {PERSONA_LABEL[persona]}
        </span>
      </div>

      {impersonating && (
        <p className="mt-4 border-t border-[var(--border-strong)] pt-3 text-xs text-[var(--text-2)]">
          Kamu sedang melihat akun ini sebagai admin. Perubahan yang kamu simpan di sini akan
          tercatat atas nama mereka.
        </p>
      )}
    </div>
  );
}
