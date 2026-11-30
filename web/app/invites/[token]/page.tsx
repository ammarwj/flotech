"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { CheckCircle2, LogIn, Mail, UserX } from "lucide-react";
import { toast } from "sonner";

import { acceptInvite, claimInvite, getInvitePreview } from "@/lib/api/event-operators";
import { me } from "@/lib/api/auth";
import { parseApiError, type FieldErrors } from "@/lib/api/errors";
import {
  OPERATOR_CATEGORY_LABELS,
  grantedCategories,
} from "@/lib/event-operator-permissions";
import { useOptionalSession } from "@/components/auth/use-optional-session";
import { operatorLandingHref } from "@/lib/event-nav";
import { useLogout } from "@/lib/hooks/use-logout";
import { Logo } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthStore } from "@/stores/auth-store";

/**
 * The landing page for an event-operator invite link.
 *
 * Unauthenticated preview (via `getInvitePreview`, no auth header) so it can
 * render before anyone logs in and choose between a login/register CTA and
 * the explicit "Terima" button — there is never an auto-attach. See
 * `docs/event-operator-design.md` section 7.
 */
export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const { ready, isAuthenticated } = useOptionalSession();
  const user = useAuthStore((s) => s.user);
  const accessToken = useAuthStore((s) => s.accessToken);
  const setAuth = useAuthStore((s) => s.setAuth);
  const setAccessToken = useAuthStore((s) => s.setAccessToken);
  const { logout, pending: loggingOut } = useLogout();

  const previewQuery = useQuery({
    queryKey: ["invite-preview", token],
    queryFn: () => getInvitePreview(token),
    retry: false,
  });

  /**
   * Where a freshly-minted operator lands.
   *
   * `/organizer/events/{id}` has no page of its own, so a sub-page has to be
   * named — and it must not be `/edit`, which is org-only (its plan panel
   * reads an `org.admin` route while the page loads). Both paths through this
   * page used to name one separately, and the accept path named `/edit`,
   * dropping the one account it serves onto a 403 on arrival.
   *
   * Read off the invite rather than the signed-in user: `user.operating`
   * carries only `event_id`, while the categories that decide which tab opens
   * are right here in the preview. `operatorLandingHref()` is the same
   * answerer the operator picker uses, so the two cannot disagree. The picker
   * is the fallback for the real case where the granted categories open
   * nothing on this event — tickets and fixtures are both competition-only.
   */
  const landingFor = (eventId: string) => {
    const invite = previewQuery.data?.invite;
    if (!invite) return "/organizer/operating";

    return (
      operatorLandingHref({ ...invite, event: { id: eventId, sport: null } }) ??
      "/organizer/operating"
    );
  };

  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [claimErrors, setClaimErrors] = useState<FieldErrors>({});

  const claim = useMutation({
    mutationFn: () =>
      claimInvite(token, { password, password_confirmation: confirmation }),
    onSuccess: async ({ access_token, event_id }) => {
      // The response already carries a session, so there is no login round
      // trip: stash it, pull the profile it belongs to, and go. `me()` is what
      // fills in `operating` — without it the organizer shell would read this
      // brand-new operator as an account with no events and bounce them to
      // /onboarding.
      setAccessToken(access_token);
      setAuth(access_token, await me());
      toast.success("Selamat datang");
      router.replace(landingFor(event_id));
    },
    onError: (err) => {
      const parsed = parseApiError(err, "Gagal menyiapkan akun.");
      setClaimErrors(parsed.fieldErrors);
      if (Object.keys(parsed.fieldErrors).length === 0) toast.error(parsed.message);
    },
  });

  const onClaim = (e: React.FormEvent) => {
    e.preventDefault();
    setClaimErrors({});
    claim.mutate();
  };

  const accept = useMutation({
    mutationFn: () => acceptInvite(token),
    onSuccess: async ({ event_id }) => {
      toast.success("Undangan diterima");
      // Accepting just created the `event_operators` row the shell's redirect
      // decision reads (`operating` on the auth user) — the token/user this
      // page already holds is a snapshot from before that, so without a
      // refetch the organizer layout still sees an empty account and bounces
      // to /onboarding. Re-pull `/me` and restash it before navigating.
      if (accessToken) {
        const freshUser = await me();
        setAuth(accessToken, freshUser);
      }
      router.push(landingFor(event_id));
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal menerima undangan.").message),
  });

  // Signing in with the invited address IS the proof the accept button used to
  // ask for — `EventOperatorService::accept()` checks nothing else. So once
  // both facts are on hand, take it; `mutate` is a no-op while one is already
  // in flight because `isPending` guards it.
  const preview = previewQuery.data;
  const matchesInvite =
    !!user && !!preview && user.email.toLowerCase() === preview.invite.email.toLowerCase();

  // Not after a claim. Claiming already accepted the invite and then signed
  // the browser in, which is exactly the state this effect waits for — so it
  // fired on an invite that was `accepted` a tick earlier, and `accept()`
  // refuses those. The request succeeded, the toast said it had expired, and
  // both appeared on screen at once.
  const claimed = claim.isSuccess || claim.isPending;

  useEffect(() => {
    if (isAuthenticated && matchesInvite && preview?.usable && accept.isIdle && !claimed) {
      accept.mutate();
    }
  }, [isAuthenticated, matchesInvite, preview?.usable, accept, claimed]);

  if (previewQuery.isLoading || !ready) {
    return (
      <Shell>
        <Skeleton className="h-40 w-full" />
      </Shell>
    );
  }

  if (previewQuery.isError) {
    const status = previewQuery.error instanceof AxiosError ? previewQuery.error.response?.status : null;
    return (
      <Shell>
        <div className="grid place-items-center gap-3 py-6 text-center">
          <UserX className="h-10 w-10 text-muted-foreground" />
          <h1 className="text-lg font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Undangan tidak ditemukan
          </h1>
          <p className="text-sm text-muted-foreground">
            {status === 404
              ? "Tautan ini tidak valid, atau undangannya sudah dihapus."
              : "Terjadi kesalahan saat memuat undangan ini."}
          </p>
        </div>
      </Shell>
    );
  }

  // Narrows `preview` for everything below. The loading and error branches
  // above already cover how it can be absent, so this is the type system
  // catching up rather than a fourth state.
  if (!preview) return null;

  const { invite, event, organization } = preview;

  if (!preview.usable) {
    const reason =
      invite.status === "revoked"
        ? "Undangan ini sudah dibatalkan oleh organizer."
        : invite.status === "accepted"
          ? "Undangan ini sudah diterima sebelumnya."
          : "Undangan ini sudah kedaluwarsa.";

    return (
      <Shell>
        <div className="grid place-items-center gap-3 py-6 text-center">
          <UserX className="h-10 w-10 text-muted-foreground" />
          <h1 className="text-lg font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Undangan tidak bisa dipakai
          </h1>
          <p className="text-sm text-muted-foreground">{reason}</p>
        </div>
      </Shell>
    );
  }

  const categories = grantedCategories(invite);
  const next = `/invites/${token}`;

  return (
    <Shell>
      <div className="grid gap-4 text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[var(--tint)] text-[var(--brand-600)]">
          <Mail className="h-7 w-7" />
        </div>
        <div>
          <h1 className="text-lg font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Undangan Operator Event
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {organization.name} mengundangmu membantu mengelola
          </p>
          <p className="text-base font-semibold">{event.name}</p>
        </div>

        <div className="flex flex-wrap justify-center gap-1.5">
          {categories.map((c) => (
            <Badge key={c} variant="outline">
              {OPERATOR_CATEGORY_LABELS[c]}
            </Badge>
          ))}
        </div>

        <p className="text-xs text-muted-foreground">Dikirim ke {invite.email}</p>
      </div>

      <div className="mt-6 grid gap-3">
        {/* The whole flow for a brand-new operator: one password, and they are
            in. It used to be sign in with a shared default, change it, then
            press "Terima" — three steps, none of which asked anything the
            others had not. Holding this link already proves the inbox. */}
        {!isAuthenticated && preview.needs_password && (
          <form onSubmit={onClaim} className="grid gap-4 text-left">
            <div className="grid gap-1.5">
              <Label htmlFor="password">Buat password</Label>
              <PasswordInput
                id="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={!!claimErrors.password}
              />
              {claimErrors.password ? (
                <FieldError message={claimErrors.password} />
              ) : (
                <p className="text-xs text-muted-foreground">
                  Minimal 8 karakter, mengandung huruf dan angka.
                </p>
              )}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="password_confirmation">Ulangi password</Label>
              <PasswordInput
                id="password_confirmation"
                autoComplete="new-password"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                aria-invalid={!!claimErrors.password_confirmation}
              />
              <FieldError message={claimErrors.password_confirmation} />
            </div>

            <Button type="submit" size="lg" disabled={claim.isPending}>
              {claim.isPending ? "Menyiapkan…" : "Simpan & mulai kelola"}
            </Button>
          </form>
        )}

        {/* The address already belongs to someone with a password of their
            own, so the password form above would be an account takeover. They
            sign in as usual; the effect below accepts on arrival. */}
        {!isAuthenticated && !preview.needs_password && (
          <Button asChild size="lg">
            <Link href={`/login?next=${encodeURIComponent(next)}`}>
              <LogIn className="h-4 w-4" />
              Masuk untuk menerima
            </Link>
          </Button>
        )}

        {isAuthenticated && user && user.email.toLowerCase() !== invite.email.toLowerCase() && (
          <div className="grid gap-3 rounded-lg border border-border bg-[var(--bg-soft)] p-4 text-sm">
            <p>
              Undangan ini untuk <strong>{invite.email}</strong>, kamu login sebagai{" "}
              <strong>{user.email}</strong>. Logout dan masuk dengan akun yang benar.
            </p>
            <Button variant="outline" onClick={() => void logout()} disabled={loggingOut}>
              {loggingOut ? "Keluar…" : "Logout"}
            </Button>
          </div>
        )}

        {/* Signed in as the invited address: accepted automatically by the
            effect above, so this is a progress line, not a button. Pressing
            "Terima" only re-stated what signing in with this address had
            already established. */}
        {isAuthenticated && user && user.email.toLowerCase() === invite.email.toLowerCase() && (
          <p className="inline-flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <CheckCircle2 className="h-4 w-4 text-[var(--success)]" />
            Menyiapkan akses…
          </p>
        )}
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen grid place-items-center bg-[var(--bg-alt)] px-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <Logo className="logo justify-center" />
        </div>
        <div className="rounded-xl border border-border bg-card p-8 shadow-sm">{children}</div>
      </div>
    </div>
  );
}
