"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { ArrowLeftRight, KeyRound, ShieldAlert, UserRound } from "lucide-react";

import { changePassword, updateProfile } from "@/lib/api/auth";
import {
  passwordFields as fields,
  passwordSchema as schema,
  type PasswordFormValues as FormValues,
} from "@/lib/password";
import { parseApiError, type FieldErrors } from "@/lib/api/errors";
import { useAuthStore } from "@/stores/auth-store";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { PageHeader } from "@/components/shared/page-header";
import { SectionHeader } from "@/components/event/section-header";
import { ModeSwitcher } from "@/components/dashboard/mode-switcher";
import { AccountIdentity } from "@/components/dashboard/account-identity";
import { hasModeChoice } from "@/lib/hooks/use-dashboard-mode";

export default function AccountPage() {
  const user = useAuthStore((s) => s.user);
  // Under impersonation the token belongs to someone else, so this form would
  // change *their* password — and the admin doesn't know the current one anyway.
  const impersonating = useAuthStore((s) => s.impersonating);
  const hasBothHats = hasModeChoice(user ?? null);
  const setAuth = useAuthStore((s) => s.setAuth);
  const accessToken = useAuthStore((s) => s.accessToken);

  // `null` until something is typed, then the draft — so the stored user is
  // the source until the moment it stops being. `user` lands a tick after the
  // token (AuthGate), and an effect that copied it into state would both fight
  // that arrival and clobber half-typed input on every store write; this reads
  // through instead, which is also why ProfileCard needs no remount key.
  const [draft, setDraft] = useState<{
    full_name: string;
    phone: string;
  } | null>(null);
  const [profileErrors, setProfileErrors] = useState<FieldErrors>({});
  const [savingProfile, setSavingProfile] = useState(false);

  const profile = draft ?? {
    full_name: user?.full_name ?? "",
    phone: user?.phone ?? "",
  };
  const setProfile = (
    next: (p: { full_name: string; phone: string }) => typeof profile,
  ) => setDraft(next(profile));

  const profileChanged =
    profile.full_name !== (user?.full_name ?? "") ||
    profile.phone !== (user?.phone ?? "");

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileErrors({});
    setSavingProfile(true);
    try {
      const updated = await updateProfile(profile);
      // Restash: the header badge, the sidebar block and every `dashboardModeFor`
      // read come off this object, so a save that only hit the server would
      // leave the old name on screen until the next reload.
      if (accessToken) setAuth(accessToken, updated);
      // Hand the fields back to the store now that it holds what was saved;
      // keeping the draft would leave `profileChanged` true against values
      // that now match, re-arming the button over nothing to save.
      setDraft(null);
      toast.success("Profil diperbarui");
    } catch (err) {
      const parsed = parseApiError(err, "Gagal menyimpan profil");
      setProfileErrors(parsed.fieldErrors);
      if (Object.keys(parsed.fieldErrors).length === 0)
        toast.error(parsed.message);
    } finally {
      setSavingProfile(false);
    }
  };

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  const onSubmit = async (values: FormValues) => {
    try {
      const { message } = await changePassword(values);
      toast.success(message);
      reset();
    } catch (err) {
      const { message, fieldErrors } = parseApiError(
        err,
        "Gagal mengubah password",
      );
      let inline = false;

      for (const [field, msg] of Object.entries(fieldErrors)) {
        if (field in fields.shape) {
          setError(field as keyof FormValues, { message: msg });
          inline = true;
        }
      }

      if (!inline) toast.error(message);
    }
  };

  return (
    <>
      <PageHeader
        title="Akun Saya"
        description="Berlaku di semua mode — organizer maupun peserta."
      />

      <AccountIdentity />

      {/* Profil leads and takes the wide column; password and mode stack in the
          narrow one. The old layout had it the other way round, decided by
          which form was taller rather than which one people come here to use:
          a name is edited when it is wrong, a password maybe once a year.
          Two columns that each own their stack, rather than one grid the cards
          place themselves into with explicit row-starts — the mode card renders
          for about 3% of accounts, and its absence would leave a hole. */}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <Card className="h-fit">
          <SectionHeader
            icon={UserRound}
            title="Profil"
            description="Nama yang muncul di dashboard dan nomor yang bisa dihubungi."
          />
          <CardContent>
            <form onSubmit={saveProfile} className="grid gap-4">
              <div className="grid gap-1.5">
                <Label htmlFor="full_name">Nama</Label>
                <Input
                  id="full_name"
                  value={profile.full_name}
                  onChange={(e) =>
                    setProfile((p) => ({ ...p, full_name: e.target.value }))
                  }
                  aria-invalid={!!profileErrors.full_name}
                  autoComplete="name"
                />
                <FieldError message={profileErrors.full_name} />
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="phone">No. HP</Label>
                <Input
                  id="phone"
                  value={profile.phone}
                  onChange={(e) =>
                    setProfile((p) => ({ ...p, phone: e.target.value }))
                  }
                  aria-invalid={!!profileErrors.phone}
                  autoComplete="tel"
                  inputMode="tel"
                />
                <FieldError message={profileErrors.phone} />
              </div>

              {/* The address itself is up in the identity plate with its
                  verification state — one fact, shown once. What stays here is
                  the reason it has no field, said plainly: a disabled input
                  would look like something that might one day accept a
                  keystroke. */}
              <p className="text-xs text-muted-foreground">
                Email dipakai untuk masuk dan mencocokkan undangan, jadi tidak
                bisa diubah sendiri. Hubungi admin kalau perlu diganti.
              </p>

              <div className="flex items-center gap-3">
                <Button
                  type="submit"
                  disabled={savingProfile || !profileChanged}
                >
                  {savingProfile ? "Menyimpan…" : "Simpan profil"}
                </Button>
                {/* Says why the button is grey, instead of leaving it to be
                    worked out. Gone the moment anything is typed. */}
                {!profileChanged && !savingProfile && (
                  <span className="text-xs text-muted-foreground">
                    Belum ada perubahan
                  </span>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="grid gap-5">
          {/* The mode switcher's home, moved off the dashboard header: there it
              sat beside the logo on every page and was easy to hit by accident,
              which navigates away *and* rewrites `default_mode`, so one misclick
              also changed where the next login lands. It renders nothing for an
              account with one surface (super admin, crew), hence the card around
              it rather than inside it: an empty card is worse than no card. */}
          {hasBothHats && (
            <Card className="h-fit">
              <SectionHeader
                icon={ArrowLeftRight}
                title="Mode dashboard"
                description="Pilih area yang dibuka saat kamu masuk."
              />
              <CardContent>
                <ModeSwitcher fullWidth />
              </CardContent>
            </Card>
          )}

          <Card className="h-fit">
            <SectionHeader
              icon={KeyRound}
              title="Ubah password"
              description="Password saat ini diminta untuk memastikan ini benar-benar kamu."
            />
            <CardContent>
              {impersonating ? (
                <div className="flex items-start gap-3 rounded-lg border border-border bg-[var(--bg-soft)] p-4">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <p className="text-sm text-muted-foreground">
                    Kamu sedang login sebagai pengguna lain. Kembali ke akun
                    admin dulu untuk mengubah password sendiri — atau reset
                    password pengguna ini dari{" "}
                    <span className="font-medium text-foreground">
                      Manajemen User
                    </span>
                    .
                  </p>
                </div>
              ) : (
                <form
                  onSubmit={handleSubmit(onSubmit)}
                  className="grid max-w-md gap-4"
                >
                  {/* Hidden username field: without it password managers can't tell
                    which account the new password belongs to. */}
                  <input
                    type="text"
                    name="username"
                    autoComplete="username"
                    value={user?.email ?? ""}
                    readOnly
                    hidden
                  />

                  <div className="grid gap-2">
                    <Label htmlFor="current_password">Password saat ini</Label>
                    <PasswordInput
                      id="current_password"
                      autoComplete="current-password"
                      {...register("current_password")}
                    />
                    {errors.current_password && (
                      <p className="text-xs text-destructive">
                        {errors.current_password.message}
                      </p>
                    )}
                  </div>

                  <div className="grid gap-2">
                    <Label htmlFor="password">Password baru</Label>
                    <PasswordInput
                      id="password"
                      autoComplete="new-password"
                      {...register("password")}
                    />
                    {errors.password ? (
                      <p className="text-xs text-destructive">
                        {errors.password.message}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Minimal 8 karakter, mengandung huruf dan angka.
                      </p>
                    )}
                  </div>

                  <div className="grid gap-2">
                    <Label htmlFor="password_confirmation">
                      Konfirmasi password baru
                    </Label>
                    <PasswordInput
                      id="password_confirmation"
                      autoComplete="new-password"
                      {...register("password_confirmation")}
                    />
                    {errors.password_confirmation && (
                      <p className="text-xs text-destructive">
                        {errors.password_confirmation.message}
                      </p>
                    )}
                  </div>

                  <p className="text-xs text-muted-foreground">
                    Setelah diubah, sesi di perangkat lain akan dikeluarkan.
                    Perangkat ini tetap masuk.
                  </p>

                  <div>
                    <Button type="submit" disabled={isSubmitting}>
                      {isSubmitting ? "Menyimpan…" : "Simpan password baru"}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
