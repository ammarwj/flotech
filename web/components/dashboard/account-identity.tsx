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
      <div className="flex items-center gap-4">
        <span
          aria-hidden="true"
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[var(--brand-600)] text-base font-semibold text-white sm:h-16 sm:w-16 sm:text-xl"
        >
          {initials(name)}
        </span>

        <div className="min-w-0 flex-1">
          {/* `break-words`, not `truncate`: this is the one line on the page
              that names the person, and an ellipsis in the middle of their own
              name reads as data that failed to load. A long name wraps to two
              lines instead — there is room for it, now that the badge is not
              competing for the same row on a phone. */}
          <h2
            className="text-lg font-bold leading-tight tracking-tight break-words sm:text-2xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {user.full_name || "Belum ada nama"}
          </h2>
          {/* Its own line, and it may wrap: at 375px the address alone fills
              the column, so sharing a row with the verification state left
              both truncated to nothing useful. */}
          <p className="mt-0.5 text-sm break-all text-[var(--text-2)]">{user.email}</p>
        </div>
      </div>

      {/* Below the row on a phone, where there is width for both; inline from
          `sm` up. The two read as one strip either way — what the account is,
          and what it is signed in as. */}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 sm:mt-4">
        {user.is_verified ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--success)]">
            <BadgeCheck className="h-3.5 w-3.5 shrink-0" />
            Email terverifikasi
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--warning)]">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            Email belum diverifikasi
          </span>
        )}
        {/* Same answer the header badge gives, from the same `usePersona()` —
            useful here because this page belongs to no mode, so the sidebar
            beside it is whichever hat was last worn. */}
        <span className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-xs font-semibold text-[var(--text-2)]">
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
