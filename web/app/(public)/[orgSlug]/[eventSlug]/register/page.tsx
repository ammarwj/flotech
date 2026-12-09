"use client";

import { type ComponentProps, Suspense, useId, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AxiosError } from "axios";
import {
  ChevronLeft,
  CheckCircle2,
  AlertCircle,
  Loader2,
  LogIn,
  ImagePlus,
} from "lucide-react";

import { nameInput } from "@/lib/name";
import { phoneInput } from "@/lib/phone";
import { useOptionalSession } from "@/components/auth/use-optional-session";
import {
  getPublicEvent,
  registerTeam,
  submitTeamProof,
  uploadImage,
  type RegisterTeamPayload,
} from "@/lib/api/events";
import {
  hasIncompleteOfficial,
  hasIncompletePlayer,
  missingFor,
  coreLabel,
  schemaOf,
  type CustomFieldAnswers,
  type DocumentRow,
} from "@/lib/registration-form";
import { CustomFieldEditor } from "@/components/team/custom-field-editor";
import { DocumentUploadFields } from "@/components/team/document-upload-field";
import { ManualTransferPanel } from "@/components/payment/manual-transfer-panel";
import { ChannelPicker } from "@/components/payment/channel-picker";
import { DiscountCodeField } from "@/components/payment/discount-code-field";
import { compressToWebp } from "@/lib/image";
import { rupiah } from "@/lib/labels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from "@/components/ui/dialog";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { RosterEditor, emptyPlayer, fixedRoster, type PlayerRow } from "@/components/team/roster-editor";
import { OfficialEditor, type OfficialRow } from "@/components/team/official-editor";
import { participantLabel } from "@/lib/scoring";
import type { DiscountPreview } from "@/types/api";

function RegisterTeamPage() {
  const params = useParams<{ orgSlug: string; eventSlug: string }>();
  const searchParams = useSearchParams();

  // Public route, so nothing has restored the session: without this the request
  // goes out unauthenticated even for a signed-in visitor, the team is stored
  // with no manager, and it never shows up under "Pendaftaran Saya".
  const { ready: sessionReady, isAuthenticated } = useOptionalSession();

  // The sport drives the position suggestions in the roster editor.
  const { data: event } = useQuery({
    queryKey: ["public-event", params.orgSlug, params.eventSlug],
    queryFn: () => getPublicEvent(params.orgSlug, params.eventSlug),
  });

  // Returned from Midtrans after a successful payment (finish redirect URL).
  const paidStatus = searchParams.get("transaction_status");
  const paidReturn =
    !!searchParams.get("order_id") &&
    (paidStatus === "settlement" || paidStatus === "capture" || searchParams.get("status") === "success");

  const [team, setTeam] = useState({ name: "", logo_url: "", contact_name: "", contact_phone: "" });
  // Which competition category the team is entering. Preselect from ?category=slug
  // (used by the "Daftar" buttons on the event page), else the first category.
  const categories = event?.categories ?? [];
  const querySlug = searchParams.get("category");
  const [categoryId, setCategoryId] = useState<string>("");
  const resolvedCategoryId =
    categoryId ||
    categories.find((c) => c.slug === querySlug)?.id ||
    categories[0]?.id ||
    "";
  const selectedCategory = categories.find((c) => c.id === resolvedCategoryId) ?? null;
  // Tunggal/ganda entries have no team name or crest — they *are* their players,
  // and the backend derives the name from the roster.
  const rosterSize = selectedCategory?.roster_size ?? null;
  const isFixed = typeof rosterSize === "number";

  const [players, setPlayers] = useState<PlayerRow[]>([emptyPlayer()]);
  // Starts empty, unlike the roster: a bench is genuinely optional, so an empty
  // list shouldn't look like a field someone forgot to fill.
  const [officials, setOfficials] = useState<OfficialRow[]>([]);
  // What this event asks for beyond the fixed fields. Empty lists render
  // nothing at all — an event that defines no documents shows no upload UI.
  const schema = schemaOf(event);
  const [teamFields, setTeamFields] = useState<CustomFieldAnswers>({});
  const [docs, setDocs] = useState<DocumentRow[]>([]);
  const [uploading, setUploading] = useState(false);
  const teamMissing = missingFor(schema.team_fields, schema.team_documents, teamFields, docs);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [channel, setChannel] = useState<string | null>(null);
  // Open only between pressing "Kirim Pendaftaran" and settling the payment.
  const [pickingChannel, setPickingChannel] = useState(false);
  // Server-resolved, never computed here: the channel picker's fee is built
  // from `applied.amount`, so a discount worked out in the browser would quote
  // a fee on a price nobody is charged.
  const [applied, setApplied] = useState<DiscountPreview | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const fee = selectedCategory?.registration_fee ?? 0;
  const payable = applied ? applied.amount : fee;
  // Reads `payable`, not `fee`: a full discount leaves nothing to pay and so
  // nothing to pick.
  const requiresChannel = Boolean(event?.requires_payment_channel) && payable > 0;

  // Local blob for instant preview (dev R2 returns a non-renderable mock:// URL).
  const logoShown = logoPreview ?? (team.logo_url && /^https?:\/\//.test(team.logo_url) ? team.logo_url : null);

  const handleLogo = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Logo harus berupa gambar.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError("Ukuran logo maksimal 2 MB.");
      return;
    }
    setLogoUploading(true);
    setError(null);
    try {
      const webp = await compressToWebp(file, { maxDim: 512, quality: 0.85 });
      setLogoPreview(URL.createObjectURL(webp));
      const url = await uploadImage(webp, "teams");
      setTeam((t) => ({ ...t, logo_url: url }));
    } catch {
      setError("Gagal mengunggah logo.");
      setLogoPreview(null);
    } finally {
      setLogoUploading(false);
    }
  };

  const clearLogo = () => {
    setLogoPreview(null);
    setTeam((t) => ({ ...t, logo_url: "" }));
    if (logoInputRef.current) logoInputRef.current.value = "";
  };

  const mutation = useMutation({
    mutationFn: () => {
      const roster = isFixed ? fixedRoster(players, rosterSize) : players;
      const payload: RegisterTeamPayload = {
        category_id: resolvedCategoryId,
        ...team,
        // A placeholder the backend overwrites with the players' names.
        name: isFixed ? roster.map((p) => p.full_name.trim()).join(" / ") : team.name,
        logo_url: isFixed ? "" : team.logo_url,
        custom_fields: teamFields,
        players: roster
          .filter((p) => p.full_name.trim())
          .map((p) => ({
            full_name: p.full_name,
            jersey_number: p.jersey_number,
            position: p.position,
            photo_url: p.photo_url,
            custom_fields: p.custom_fields ?? {},
            documents: p.documents ?? [],
          })),
        officials: officials
          .filter((o) => o.full_name.trim())
          .map((o) => ({
            full_name: o.full_name,
            role: o.role || null,
            photo_url: o.photo_url,
            custom_fields: o.custom_fields ?? {},
            documents: o.documents ?? [],
          })),
        documents: docs,
        payment_channel: requiresChannel ? channel! : undefined,
        // The code the preview accepted, never the raw text: the amount the
        // picker quoted a fee on came from that preview.
        discount_code: applied?.code,
      };
      return registerTeam(params.orgSlug, params.eventSlug, payload);
    },
    onSuccess: (res) => {
      // Paid registration fee → hand off to Midtrans before showing success.
      if (!res.mock && res.redirect_url) {
        // assign() rather than `location.href = …`: identical redirect, but a
        // method call instead of a write the React compiler rejects.
        window.location.assign(res.redirect_url);
      }
    },
    onError: (err) =>
      setError(err instanceof AxiosError ? (err.response?.data?.message ?? "Gagal mendaftar") : "Gagal mendaftar"),
    // Close either way: the error banner lives on the form behind this dialog,
    // and on success the page is either redirecting to Midtrans or swapping
    // itself for the result card.
    onSettled: () => setPickingChannel(false),
  });

  const proof = useMutation({
    mutationFn: ({ teamId, url }: { teamId: string; url: string }) => submitTeamProof(teamId, url),
    onError: (err) =>
      setError(
        err instanceof AxiosError
          ? (err.response?.data?.message ?? "Gagal mengirim bukti")
          : "Gagal mengirim bukti"
      ),
  });

  // Paid registration: the order was created and we're handing off to Midtrans.
  // Show a "redirecting" state instead of a misleading success card.
  const redirectingToPay = mutation.isSuccess && !mutation.data?.mock && !!mutation.data?.redirect_url;

  // Manual transfer (the gateway is off): there is nowhere to redirect, and the
  // fee is not paid yet — the success card below would be a lie.
  const awaitingManualTransfer = mutation.isSuccess && mutation.data?.payment_method === "manual";

  if (awaitingManualTransfer && mutation.data) {
    const registered = mutation.data.team;
    return (
      <div className="container" style={{ paddingBlock: 80, maxWidth: 560 }}>
        <h1 className="mb-2 text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
          Selesaikan pembayaran
        </h1>
        <p className="mb-6 text-muted-foreground">
          Tim <b className="text-foreground">{registered.name}</b> sudah tercatat. Pendaftaran
          dikirim ke penyelenggara setelah biaya pendaftaran diverifikasi.
        </p>
        <ManualTransferPanel
          bankAccount={mutation.data.bank_account}
          amount={registered.payment_amount}
          deadlineAt={registered.payment_deadline_at}
          awaitingVerification={proof.isSuccess}
          rejectedReason={registered.rejected_reason}
          pending={proof.isPending}
          onSubmit={(url) => proof.mutate({ teamId: registered.id, url })}
        />
        <Button asChild size="lg" variant="outline" className="w-full">
          <Link href="/participant">Ke Pendaftaran Saya</Link>
        </Button>
      </div>
    );
  }

  if (redirectingToPay) {
    return (
      <div className="container" style={{ paddingBlock: 80, maxWidth: 560 }}>
        <Card className="p-8 text-center sm:p-10">
          <div className="mx-auto mb-5 grid h-14 w-14 place-items-center text-[var(--primary)]">
            <Loader2 className="h-8 w-8 animate-spin" />
          </div>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Mengalihkan ke pembayaran…
          </h1>
          <p className="mt-2 text-muted-foreground">
            Mohon tunggu, kamu sedang diarahkan ke halaman pembayaran. Jangan tutup halaman ini.
          </p>
        </Card>
      </div>
    );
  }

  if (paidReturn || mutation.isSuccess) {
    return (
      <div className="container" style={{ paddingBlock: 80, maxWidth: 560 }}>
        <Card className="p-8 text-center sm:p-10">
          <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-full bg-[color-mix(in_srgb,var(--success)_14%,transparent)] text-[var(--success)]">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            {paidReturn ? "Pembayaran berhasil 🎉" : "Pendaftaran terkirim 🎉"}
          </h1>
          <p className="mt-2 text-muted-foreground">
            {paidReturn ? (
              <>
                Pembayaran biaya pendaftaran diterima. Pendaftaran tim sedang menunggu persetujuan penyelenggara.
                Lengkapi roster &amp; dokumen kapan saja di <b className="text-foreground">Pendaftaran Saya</b>.
              </>
            ) : (
              <>
                Tim <b className="text-foreground">{team.name}</b> berhasil didaftarkan dan menunggu persetujuan
                penyelenggara. Lengkapi roster &amp; dokumen kapan saja di <b className="text-foreground">Pendaftaran Saya</b>.
              </>
            )}
          </p>
          <div className="mt-6 grid gap-2 sm:grid-cols-2">
            <Button asChild size="lg">
              <Link href="/participant">Ke Pendaftaran Saya</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href={`/${params.orgSlug}/${params.eventSlug}`}>Ke halaman event</Link>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  // The form is closed, and this is its own route — hiding the buttons that
  // link here leaves the URL open, and someone who bookmarked it or kept the tab
  // would fill the whole thing in before the 422 told them. Below the success
  // cards above so a team that just registered still sees its receipt when the
  // window closes behind it.
  //
  // One flag covers both reasons it can be closed (the schedule, and a plan
  // without online registration) because the server already merged them —
  // see Event::registrationIsPubliclyOpen(). A visitor cannot act on the
  // difference: either way the organizer is the one to ask.
  if (event && !event.registration_is_open) {
    return (
      <div className="container" style={{ paddingBlock: 80, maxWidth: 520 }}>
        <Card className="p-8 text-center sm:p-10">
          <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-full bg-[var(--muted)] text-muted-foreground">
            <AlertCircle className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Pendaftaran online ditutup
          </h1>
          <p className="mt-2 text-muted-foreground">
            Event ini tidak menerima pendaftaran lewat halaman ini. Hubungi penyelenggara kalau
            timmu masih ingin ikut — mereka bisa mendaftarkan timmu langsung.
          </p>
          <div className="mt-6">
            <Button asChild size="lg" variant="outline">
              <Link href={`/${params.orgSlug}/${params.eventSlug}`}>Ke halaman event</Link>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  // Registration needs an account: the team is tied to whoever files it, and
  // that link is what puts it in their "Pendaftaran Saya" afterwards — where the roster
  // gets completed, documents uploaded and the fee paid. Sending them off with
  // `next` brings them straight back to this form.
  if (sessionReady && !isAuthenticated) {
    const next = encodeURIComponent(`/${params.orgSlug}/${params.eventSlug}/register`);

    return (
      <div className="container" style={{ paddingBlock: 80, maxWidth: 520 }}>
        <Card className="p-8 text-center sm:p-10">
          <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-full bg-[var(--tint)] text-[var(--brand-600)]">
            <LogIn className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            Masuk dulu untuk mendaftar
          </h1>
          <p className="mt-2 text-muted-foreground">
            Tim yang kamu daftarkan tersimpan di akunmu — dari sana kamu bisa melengkapi roster,
            mengunggah dokumen, dan memantau status persetujuan.
          </p>
          <div className="mt-6 grid gap-2 sm:grid-cols-2">
            <Button asChild size="lg">
              <Link href={`/login?next=${next}`}>Masuk</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href={`/register?next=${next}`}>Daftar akun</Link>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="container" style={{ paddingBlock: 48, maxWidth: 720 }}>
      <Link
        href={`/${params.orgSlug}/${params.eventSlug}`}
        className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronLeft className="h-4 w-4" />
        Kembali ke halaman event
      </Link>
      <h1 className="mb-1 mt-3 text-2xl font-bold sm:text-3xl" style={{ fontFamily: "var(--font-display)" }}>
        Daftar Tim
      </h1>
      <p className="mb-6 text-muted-foreground">Lengkapi data tim untuk mendaftar ke turnamen.</p>

      {error && (
        <div className="mb-5 flex items-center gap-2 rounded-md border border-[color-mix(in_srgb,var(--danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-4 py-3 text-sm text-[var(--danger)]">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          // Any paid registration stops here first. The step is at the end
          // rather than a field in the middle because it prices the whole
          // registration, and the fee only means anything once the form is
          // actually being submitted.
          //
          // It opens on BOTH rails, not just the gateway one: the discount
          // field has to be reachable when payment is a manual transfer too.
          // The channel picker inside it is still gateway-only. Same shape as
          // the plan checkout dialog.
          if (fee > 0) {
            setChannel(null);
            setPickingChannel(true);
            return;
          }
          mutation.mutate();
        }}
        className="grid gap-5"
      >
        <Card>
          <CardHeader>
            <CardTitle>Informasi Tim</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {!isFixed && (
            <div className="flex items-center gap-4 sm:col-span-2">
              <input
                ref={logoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleLogo(e.target.files?.[0])}
              />
              {logoShown ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={logoShown}
                  alt={coreLabel(schema, "team_logo")}
                  className="h-16 w-16 shrink-0 rounded-lg border border-border object-cover"
                />
              ) : (
                <div className="grid h-16 w-16 shrink-0 place-items-center rounded-lg border border-dashed border-border bg-[var(--bg-soft)] text-muted-foreground">
                  {logoUploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-6 w-6" />}
                </div>
              )}
              <div className="grid gap-1.5">
                <span className="text-sm font-semibold">
                  {coreLabel(schema, "team_logo")}{" "}
                  <span className="font-normal text-muted-foreground">(opsional)</span>
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={logoUploading}
                    onClick={() => logoInputRef.current?.click()}
                  >
                    {logoUploading ? "Mengunggah…" : logoShown ? "Ganti" : "Unggah logo"}
                  </Button>
                  {logoShown && (
                    <Button type="button" size="sm" variant="ghost" className="text-muted-foreground" onClick={clearLogo}>
                      Hapus
                    </Button>
                  )}
                </div>
                <span className="text-xs text-muted-foreground">PNG / JPG, maks 2 MB.</span>
              </div>
            </div>
            )}
            {categories.length > 0 && (
              <div className="grid gap-2 sm:col-span-2">
                <Label htmlFor="category" className="font-semibold">
                  Kategori<span className="text-[var(--danger)]"> *</span>
                </Label>
                {categories.length > 1 ? (
                  <Select
                    id="category"
                    value={resolvedCategoryId}
                    onChange={(e) => {
                      setCategoryId(e.target.value);
                      setChannel(null);
                    }}
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {participantLabel(c.participant_type)} —{" "}
                        {c.registration_fee > 0 ? rupiah(c.registration_fee) : "Gratis"}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <p className="text-sm text-foreground">{selectedCategory?.name}</p>
                )}
                {selectedCategory && (
                  <p className="text-xs text-muted-foreground">
                    Biaya registrasi:{" "}
                    {selectedCategory.registration_fee > 0
                      ? rupiah(selectedCategory.registration_fee)
                      : "Gratis"}
                  </p>
                )}
              </div>
            )}
            {!isFixed && (
              <Field label={coreLabel(schema, "team_name")} required sanitize={nameInput} value={team.name} onChange={(v) => setTeam({ ...team, name: v })} />
            )}
            <Field label={coreLabel(schema, "contact_name")} required value={team.contact_name} onChange={(v) => setTeam({ ...team, contact_name: v })} />
            <Field label={coreLabel(schema, "contact_phone")} required inputMode="tel" sanitize={phoneInput} value={team.contact_phone} onChange={(v) => setTeam({ ...team, contact_phone: v })} />
            <CustomFieldEditor
              fields={schema.team_fields}
              value={teamFields}
              onChange={setTeamFields}
              idPrefix="team"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {isFixed ? (
                rosterSize === 1 ? "Data Peserta" : "Data Pasangan"
              ) : schema.require_players ? (
                "Daftar Pemain"
              ) : (
                <>
                  Daftar Pemain{" "}
                  <span className="font-normal text-muted-foreground">(opsional)</span>
                </>
              )}
            </CardTitle>
            <CardDescription>
              {isFixed
                ? "Nama pendaftaran diambil dari sini — mis. “Dimas / Ammar”."
                : schema.require_players
                  ? "Wajib diisi minimal 1 pemain sebelum pendaftaran bisa dikirim."
                  : "Boleh dilewati dulu — roster bisa dilengkapi kapan saja lewat dashboard Pendaftaran Saya."}
              {/* "Optional" stays true when require_players is off — an empty
                  roster is still accepted. What changes is that a name once
                  typed brings obligations with it, and that is worth saying
                  before someone types one. */}
              {(schema.player_fields.length > 0 || schema.player_documents.length > 0) &&
                " Setiap pemain yang dimasukkan wajib dilengkapi data dan berkasnya."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RosterEditor
              players={isFixed ? fixedRoster(players, rosterSize) : players}
              onChange={setPlayers}
              sport={event?.sport_type}
              size={rosterSize}
              schema={schema}
              onBusyChange={setUploading}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {schema.require_officials ? (
                "Pelatih & Ofisial"
              ) : (
                <>
                  Pelatih &amp; Ofisial{" "}
                  <span className="font-normal text-muted-foreground">(opsional)</span>
                </>
              )}
            </CardTitle>
            <CardDescription>
              {schema.require_officials
                ? "Wajib diisi minimal 1 pelatih/ofisial sebelum pendaftaran bisa dikirim."
                : "Pelatih, manajer, dan ofisial tim. Bisa dilengkapi kapan saja lewat dashboard Pendaftaran Saya."}
              {(schema.team_official_fields.length > 0 || schema.team_official_documents.length > 0) &&
                " Setiap ofisial yang dimasukkan wajib dilengkapi data dan berkasnya."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <OfficialEditor
              officials={officials}
              onChange={setOfficials}
              sport={event?.sport_type}
              schema={schema}
              onBusyChange={setUploading}
            />
          </CardContent>
        </Card>

        {/* Only the documents this event actually asks for. An event that
            defines none renders no card at all — there is no generic "upload
            anything" box any more, and the API rejects untyped files too. */}
        {schema.team_documents.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Dokumen Tim</CardTitle>
              <CardDescription>
                Berkas yang diminta penyelenggara untuk tim ini. Bisa menyusul lewat dashboard Tim
                Saya, kecuali yang ditandai wajib.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DocumentUploadFields
                slots={schema.team_documents}
                value={docs}
                onChange={setDocs}
                onBusyChange={setUploading}
              />
            </CardContent>
          </Card>
        )}

        <label className="flex cursor-pointer items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            aria-label="Persetujuan ketentuan"
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand-600)]"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
          />
          <span className="leading-relaxed text-muted-foreground">
            Saya menyetujui{" "}
            <Link href="/ketentuan" target="_blank" className="font-medium text-[var(--primary)] underline">
              Ketentuan Layanan
            </Link>{" "}
            dan menyatakan tidak terlibat perjudian dalam bentuk apa pun.
          </span>
        </label>

        <div className="flex justify-end">
          <Button
            type="submit"
            size="lg"
            disabled={
              !sessionReady ||
              !resolvedCategoryId ||
              !agreed ||
              mutation.isPending ||
              uploading ||
              logoUploading ||
              teamMissing.length > 0 ||
              // A named-but-incomplete player/official is rejected wholesale by
              // the API, so stop it here rather than lose the form to a 422.
              hasIncompletePlayer(schema, players) ||
              hasIncompleteOfficial(schema, officials) ||
              (isFixed && !fixedRoster(players, rosterSize).every((p) => p.full_name.trim())) ||
              // A blank row the user never filled in doesn't count as "has a
              // player" — same reading hasIncompletePlayer() already uses.
              (!isFixed &&
                !!schema.require_players &&
                !players.some((p) => p.full_name.trim() !== "")) ||
              (!!schema.require_officials &&
                !officials.some((o) => o.full_name.trim() !== ""))
            }
          >
            {mutation.isPending ? "Mengirim…" : "Kirim Pendaftaran"}
          </Button>
        </div>
      </form>

      <Dialog
        open={pickingChannel}
        onOpenChange={(next) => !mutation.isPending && !next && setPickingChannel(false)}
      >
        <DialogContent>
          <DialogHeader
            title={requiresChannel ? "Pilih metode pembayaran" : "Konfirmasi pendaftaran"}
            description={`Biaya pendaftaran ${selectedCategory?.name ?? ""}.`.trim()}
          />
          <DialogBody>
            <div className="grid gap-4">
              {resolvedCategoryId && (
                <DiscountCodeField
                  orgSlug={params.orgSlug}
                  eventSlug={params.eventSlug}
                  category={{ categoryId: resolvedCategoryId }}
                  price={fee}
                  applied={applied}
                  disabled={mutation.isPending}
                  error={codeError}
                  onError={setCodeError}
                  onApply={(preview) => {
                    setApplied(preview);
                    // A discount moves the amount a percentage fee is taken
                    // from, so the channel already picked is quoting a stale
                    // one.
                    setChannel(null);
                  }}
                />
              )}

              {requiresChannel && (
                <ChannelPicker
                  amount={payable}
                  audience="registration"
                  eventId={event?.id}
                  value={channel}
                  onChange={setChannel}
                />
              )}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => setPickingChannel(false)}
              disabled={mutation.isPending}
            >
              Batal
            </Button>
            <Button
              disabled={(requiresChannel && !channel) || mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              {mutation.isPending
                ? "Mengirim…"
                : payable > 0
                  ? "Daftar & Bayar"
                  : "Kirim Pendaftaran"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  required,
  inputMode,
  sanitize,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  inputMode?: ComponentProps<typeof Input>["inputMode"];
  // Runs on every keystroke to drop characters this field doesn't accept (e.g.
  // letters in a phone number) before they ever land in state.
  sanitize?: (v: string) => string;
}) {
  // Without an id the label points at nothing: clicking it doesn't focus the
  // input and assistive tech reads the field unnamed.
  const id = useId();

  return (
    <div className="grid gap-2">
      <Label htmlFor={id} className="font-semibold">
        {label}
        {required && <span className="text-[var(--danger)]"> *</span>}
      </Label>
      <Input
        id={id}
        value={value}
        inputMode={inputMode}
        onChange={(e) => onChange(sanitize ? sanitize(e.target.value) : e.target.value)}
        required={required}
      />
    </div>
  );
}

export default function RegisterTeamPageWrapper() {
  return (
    <Suspense fallback={null}>
      <RegisterTeamPage />
    </Suspense>
  );
}
