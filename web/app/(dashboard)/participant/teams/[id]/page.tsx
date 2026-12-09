"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  ChevronLeft,
  CreditCard,
  FileText,
  Loader2,
  LogOut,
  Printer,
  Shield,
  UserCog,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import {
  getMyTeam,
  updateMyTeam,
  withdrawMyTeam,
  payRegistration,
  submitTeamProof,
  type UpdateMyTeamPayload,
} from "@/lib/api/events";
import { downloadMyTeamAlbum } from "@/lib/api/team-album";
import { parseApiError } from "@/lib/api/errors";
import { rupiah } from "@/lib/labels";
import { ParticipantDocumentButtons } from "@/components/payment/document-buttons";
import { nameInput } from "@/lib/name";
import { phoneInput } from "@/lib/phone";
import {
  coreLabel,
  hasIncompleteOfficial,
  hasIncompletePlayer,
  missingFor,
  schemaOf,
  type CustomFieldAnswers,
  type DocumentRow,
} from "@/lib/registration-form";
import { useConfirm } from "@/components/shared/confirm-provider";
import { ImageUploadField } from "@/components/shared/image-upload-field";
import { ChannelPicker } from "@/components/payment/channel-picker";
import { DiscountCodeField } from "@/components/payment/discount-code-field";
import { ManualTransferPanel } from "@/components/payment/manual-transfer-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { TeamStatusBadge } from "@/components/shared/status-badge";
import { RosterEditor, fixedRoster, type PlayerRow } from "@/components/team/roster-editor";
import { OfficialEditor, type OfficialRow } from "@/components/team/official-editor";
import { CustomFieldEditor } from "@/components/team/custom-field-editor";
import { DocumentUploadFields } from "@/components/team/document-upload-field";
import type { DiscountPreview } from "@/types/api";

const LOCKED = ["rejected", "disqualified", "withdrawn"];

export default function ManageTeamPage() {
  const confirm = useConfirm();
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();

  const query = useQuery({ queryKey: ["my-team", params.id], queryFn: () => getMyTeam(params.id) });
  const team = query.data;
  // Two independent gates, mirroring MyTeamController::update(): the row itself
  // must still be live, and the event's registration must still be open. The
  // window half is read off the server's own `registration_is_open` rather than
  // recombining status + dates here — a second copy of that rule drifts, and the
  // drift shows up as a form that looks editable and 422s on save.
  const rowLive = team ? !LOCKED.includes(team.status) : false;
  const windowOpen = team?.event?.registration_is_open ?? false;
  const editable = rowLive && windowOpen;
  // Tunggal/ganda: the entry is its players, so the roster is a fixed pair of
  // slots and there is no team name to type.
  const rosterSize = team?.category?.roster_size ?? null;
  const isFixed = typeof rosterSize === "number";
  const schema = schemaOf(team?.event);

  const [info, setInfo] = useState({ name: "", contact_name: "", contact_phone: "" });
  const [logoUrl, setLogoUrl] = useState("");
  // Blocks Save while the crest is still uploading, so the team isn't written
  // without the URL the upload is about to produce.
  const [logoUploading, setLogoUploading] = useState(false);
  const [teamFields, setTeamFields] = useState<CustomFieldAnswers>({});
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [officials, setOfficials] = useState<OfficialRow[]>([]);
  const [docs, setDocs] = useState<DocumentRow[]>([]);
  const [uploading, setUploading] = useState(false);
  const [channel, setChannel] = useState<string | null>(null);
  // Server-resolved, never computed here — same rule as the public forms.
  const [applied, setApplied] = useState<DiscountPreview | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);

  // `payment_amount` is already net of any discount this row carries, so a
  // retry prices itself from the stored number and a fresh code prices itself
  // from the preview.
  const payable = applied ? applied.amount : (team?.payment_amount ?? 0);
  const requiresChannel = Boolean(team?.event?.requires_payment_channel) && payable > 0;
  /**
   * This bill is already on the manual rail and has somewhere to transfer to.
   *
   * Read off the row rather than off `effective_payment_method`, because the two
   * answer different questions: the event's rail says where the NEXT bill goes,
   * while `payment_method` is the snapshot this one was born with and keeps for
   * life. A team that registered while the gateway was up still owes Midtrans.
   *
   * `bank_account` is part of it and not a separate check: the server publishes
   * it only while a manual payment is unsettled, so its presence is the same
   * sentence as "there is a transfer to make".
   */
  const manualBill = team?.payment_method === "manual" && !!team.bank_account;
  /**
   * The code field is offered only while this bill carries no discount yet.
   *
   * Reopening payment is the same bill: the server keeps the stored snapshot
   * and ignores whatever is sent, so an input here would take a code, say
   * nothing, and change no number. The badge below says what was already
   * applied instead.
   */
  const canApplyCode =
    !!team && !team.discount_code && (team.payment_amount ?? 0) > 0 && !!team.event?.organization_slug;

  const teamMissing = missingFor(schema.team_fields, schema.team_documents, teamFields, docs);

  // The organizer's opt-in, mirrored the same way the public register page and
  // the manual dialog mirror it. TeamRosterService checks on EVERY sync, not
  // just the first — requiring a roster at registration does not mean "unless
  // the manager empties it out again from here next week" — so an editable form
  // that lets Save stay clickable loses the whole page to a 422.
  //
  // A blank row nobody filled in doesn't count as "has a player". Singles and
  // doubles are untouched: their roster is exact-sized regardless of the flag.
  const needsPlayers =
    !isFixed && !!schema.require_players && !players.some((p) => p.full_name.trim() !== "");
  const needsOfficials =
    !!schema.require_officials && !officials.some((o) => o.full_name.trim() !== "");

  // Seed the form once the team loads.
  useEffect(() => {
    if (!team) return;
    setInfo({
      name: team.name,
      contact_name: team.contact_name ?? "",
      contact_phone: team.contact_phone ?? "",
    });
    setLogoUrl(team.logo_url ?? "");
    setTeamFields(team.custom_fields ?? {});
    setPlayers(
      (team.players ?? []).map((p) => ({
        id: p.id,
        full_name: p.full_name,
        jersey_number: p.jersey_number ?? "",
        position: p.position ?? "",
        photo_url: p.photo_url ?? null,
        custom_fields: p.custom_fields ?? {},
        documents: p.documents ?? [],
      }))
    );
    setOfficials(
      (team.officials ?? []).map((o) => ({
        id: o.id,
        full_name: o.full_name,
        role: o.role ?? "",
        photo_url: o.photo_url ?? null,
        custom_fields: o.custom_fields ?? {},
        documents: o.documents ?? [],
      }))
    );
    // Documents predating this feature carry no type. Once the event defines
    // slots the server refuses them, and the schema-driven UI has nowhere to
    // show them — so they'd sit here invisibly and 422 every save. Dropping them
    // is what saving does anyway; when the event defines no slots they pass
    // through untouched, as they always have.
    const slots = schemaOf(team.event).team_documents;
    setDocs(
      (team.documents ?? [])
        .filter((d) => slots.length === 0 || slots.some((s) => s.key === d.document_type))
        .map((d) => ({
          id: d.id,
          document_type: d.document_type,
          file_name: d.file_name ?? "Dokumen",
          file_url: d.file_url,
        }))
    );
  }, [team]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["my-team", params.id] });
    qc.invalidateQueries({ queryKey: ["my-teams"] });
  };

  const save = useMutation({
    mutationFn: () => {
      const roster = isFixed ? fixedRoster(players, rosterSize) : players;
      const payload: UpdateMyTeamPayload = {
        ...info,
        // A tunggal/ganda entry is its players — the backend renames it from the
        // roster, so what travels here is only a placeholder.
        name: isFixed ? roster.map((p) => p.full_name.trim()).join(" / ") : info.name,
        // Same reading as the registration form and the organizer's dialog: a
        // tunggal/ganda entry has no crest of its own. Null rather than "" so a
        // cleared logo actually clears.
        logo_url: isFixed ? null : logoUrl || null,
        custom_fields: teamFields,
        players: roster
          .filter((p) => p.full_name.trim())
          .map((p) => ({
            id: p.id,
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
            id: o.id,
            full_name: o.full_name,
            role: o.role || null,
            photo_url: o.photo_url,
            custom_fields: o.custom_fields ?? {},
            documents: o.documents ?? [],
          })),
        documents: docs,
      };
      return updateMyTeam(params.id, payload);
    },
    onSuccess: () => {
      toast.success("Data tim diperbarui.");
      refresh();
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal menyimpan perubahan.").message),
  });

  const withdraw = useMutation({
    mutationFn: () => withdrawMyTeam(params.id),
    onSuccess: () => {
      toast.success("Tim ditarik dari turnamen.");
      refresh();
      router.push("/participant");
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal menarik tim.").message),
  });

  const pay = useMutation({
    mutationFn: () =>
      payRegistration(params.id, requiresChannel ? channel! : undefined, applied?.code),
    onSuccess: (res) => {
      if (!res.mock && res.redirect_url) {
        window.location.href = res.redirect_url;
        return;
      }
      // A manual rail has nowhere to redirect and nothing has been paid: the
      // refreshed row carries the destination account, and the panel below it
      // asks for the receipt. Announcing success here was a lie about money
      // that never moved — the same reading the public form already does with
      // `payment_method === "manual"`.
      if (res.payment_method === "manual") {
        toast.success("Tagihan dibuat. Transfer lalu unggah buktinya.");
        refresh();
        return;
      }
      toast.success("Pembayaran berhasil.");
      refresh();
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal memproses pembayaran.").message),
  });

  const proof = useMutation({
    mutationFn: (url: string) => submitTeamProof(params.id, url),
    onSuccess: () => {
      toast.success("Bukti terkirim. Menunggu verifikasi penyelenggara.");
      refresh();
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal mengirim bukti.").message),
  });

  const [printingAlbum, setPrintingAlbum] = useState(false);

  async function printAlbum() {
    if (!team) return;
    setPrintingAlbum(true);
    try {
      await downloadMyTeamAlbum(team.id);
    } catch {
      toast.error("Gagal mencetak album. Coba lagi.");
    } finally {
      setPrintingAlbum(false);
    }
  }

  if (query.isLoading) {
    return (
      <div className="grid gap-3">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-[200px] w-full rounded-xl" />
      </div>
    );
  }

  if (query.isError || !team) {
    return (
      <div className="py-16 text-center">
        <p className="text-muted-foreground">Tim tidak ditemukan.</p>
        <Button asChild variant="outline" className="mt-4">
          <Link href="/participant">Kembali</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Link
        href="/participant"
        className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronLeft className="h-4 w-4" />
        Kembali ke Pendaftaran Saya
      </Link>

      <div className="mb-6 mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
            {team.name}
          </h1>
          <TeamStatusBadge status={team.status} />
          {team.category && <Badge variant="neutral">{team.category.name}</Badge>}
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={printAlbum}
          disabled={printingAlbum || (team.players ?? []).length === 0}
          aria-label={`Cetak album ${team.name}`}
        >
          {printingAlbum ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
          {printingAlbum ? "Menyiapkan…" : "Cetak Album"}
        </Button>
      </div>
      <p className="mb-6 text-sm text-muted-foreground">{team.event?.name}</p>

      {/* Payment notice */}
      {team.payment_status === "unpaid" && (
        <Card className="mb-6 border-[color-mix(in_srgb,var(--danger)_40%,transparent)]">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] text-[var(--danger)]">
                <CreditCard className="h-5 w-5" />
              </span>
              <div>
                <h3 className="font-semibold">Biaya pendaftaran belum dibayar</h3>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  Bayar {rupiah(payable)} untuk menyelesaikan pendaftaran.
                </p>
                {/* Already discounted: the amount above is net of it, and the
                    code cannot be swapped — so this says what happened rather
                    than offering a field that would change nothing. */}
                {team.discount_code && (
                  <p className="mt-0.5 text-sm text-[var(--success)]">
                    Diskon {team.discount_code} &minus;{rupiah(team.discount_amount)} sudah diterapkan.
                  </p>
                )}
              </div>
            </div>
            {/* On the manual rail the action is the panel below, not this
                button: pressing it would reopen the same bill and hand back the
                same account. It stays only to re-price that bill once a code has
                been applied, which is the one thing the panel cannot do. */}
            {(!manualBill || applied) && (
              <Button onClick={() => pay.mutate()} disabled={pay.isPending || (requiresChannel && !channel)}>
                {pay.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />}
                {manualBill ? "Terapkan diskon" : "Bayar sekarang"}
              </Button>
            )}
          </CardContent>
          {(canApplyCode || requiresChannel) && (
            <CardContent className="grid gap-4 pt-0">
              {canApplyCode && team.event?.organization_slug && (
                <DiscountCodeField
                  orgSlug={team.event.organization_slug}
                  eventSlug={team.event.slug}
                  category={{ categoryId: team.category_id }}
                  price={team.payment_amount}
                  applied={applied}
                  disabled={pay.isPending}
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
                  eventId={team.event_id}
                  value={channel}
                  onChange={setChannel}
                />
              )}
            </CardContent>
          )}
        </Card>
      )}

      {/* Where to transfer, and the box for the receipt. Without it the manager
          was left with a toast and no destination — the money is paid into the
          organizer's own account, so there is nothing for a gateway to redirect
          to and the proof is the only thing that settles this bill. */}
      {team.payment_status === "unpaid" && manualBill && (
        <ManualTransferPanel
          bankAccount={team.bank_account ?? null}
          amount={team.payment_amount}
          deadlineAt={team.payment_deadline_at}
          awaitingVerification={team.awaiting_verification}
          rejectedReason={team.rejected_reason}
          pending={proof.isPending}
          onSubmit={(url) => proof.mutate(url)}
        />
      )}

      {(team.invoice_number || team.receipt_number) && (
        <Card className="mb-6">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div>
              <p className="font-semibold">Dokumen pembayaran</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Invoice dan kwitansi biaya pendaftaran tim ini.
              </p>
            </div>
            <ParticipantDocumentButtons
              subject={{ kind: "my-team", id: team.id }}
              hasInvoice={!!team.invoice_number}
              hasReceipt={!!team.receipt_number}
            />
          </CardContent>
        </Card>
      )}

      {/* Only once the organizer has approved them: a pending team has no
          fixtures to hand a sheet in for, and a link to an empty list reads as
          a broken page rather than as "not yet". */}
      {team.status === "approved" && (
        <Card className="mb-6">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div>
              <p className="font-semibold">Jadwal &amp; susunan pemain</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Susun pemain inti, cadangan, dan ofisial tiap laga, lalu kirim ke wasit.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href={`/participant/teams/${team.id}/matches`}>
                <CalendarDays className="h-4 w-4" />
                Buka jadwal
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Which of the two gates closed, because the participant can act on the
          difference: a withdrawn team is finished, a closed registration is a
          clock that ran out and the organizer can still edit on their behalf. */}
      {!rowLive && (
        <p className="mb-6 rounded-md border border-border bg-[var(--bg-soft)] px-4 py-3 text-sm text-muted-foreground">
          Tim ini berstatus <b>{team.status}</b> dan tidak dapat diubah lagi.
        </p>
      )}

      {rowLive && !windowOpen && (
        <p className="mb-6 rounded-md border border-border bg-[var(--bg-soft)] px-4 py-3 text-sm text-muted-foreground">
          Pendaftaran event ini sudah ditutup, jadi data tim dan pemain tidak dapat
          diubah lagi. Hubungi penyelenggara bila ada perubahan susunan.
        </p>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="grid gap-5"
      >
        <Card>
          <CardHeader>
            <CardTitle>Informasi Tim</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {!isFixed && (
              <ImageUploadField
                className="sm:col-span-2"
                label={coreLabel(schema, "team_logo")}
                value={logoUrl}
                onChange={setLogoUrl}
                onBusyChange={setLogoUploading}
                disabled={!editable}
                folder="teams"
                maxDim={512}
                previewClassName="h-24 w-24"
                placeholder={<Shield className="h-7 w-7 text-muted-foreground" />}
                hint="Opsional. Maksimal 5 MB, otomatis dikonversi ke WebP. Bentuk persegi paling rapi."
              />
            )}
            {!isFixed && (
              <div className="grid gap-2">
                <Label>{coreLabel(schema, "team_name")}</Label>
                <Input value={info.name} onChange={(e) => setInfo({ ...info, name: nameInput(e.target.value) })} disabled={!editable} required />
              </div>
            )}
            <div className="grid gap-2">
              <Label>{coreLabel(schema, "contact_name")}</Label>
              <Input value={info.contact_name} onChange={(e) => setInfo({ ...info, contact_name: e.target.value })} disabled={!editable} />
            </div>
            <div className="grid gap-2">
              <Label>{coreLabel(schema, "contact_phone")}</Label>
              <Input
                value={info.contact_phone}
                inputMode="tel"
                onChange={(e) => setInfo({ ...info, contact_phone: phoneInput(e.target.value) })}
                disabled={!editable}
              />
            </div>
            <CustomFieldEditor
              fields={schema.team_fields}
              value={teamFields}
              onChange={setTeamFields}
              disabled={!editable}
              idPrefix="team"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle className="inline-flex items-center gap-2">
                <Users className="h-4 w-4" />{" "}
                {isFixed ? (rosterSize === 1 ? "Data Peserta" : "Data Pasangan") : "Daftar Pemain"}
              </CardTitle>
              <CardDescription>
                {isFixed
                  ? "Nama pendaftaran diambil dari sini — mis. “Dimas / Ammar”."
                  : "Tambah, ubah, atau hapus pemain di roster."}
              </CardDescription>
              {players.length === 0 && (
                // Two different sentences, because the reader can act on the
                // difference: "sebelum turnamen dimulai" is advice, while a
                // required roster blocks the very Save button below.
                <p
                  className={`mt-1 text-sm ${
                    needsPlayers ? "text-destructive" : "text-[var(--warning)]"
                  }`}
                >
                  {needsPlayers
                    ? "Minimal 1 pemain wajib didaftarkan sebelum perubahan bisa disimpan."
                    : "Roster masih kosong — lengkapi sebelum turnamen dimulai."}
                </p>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <RosterEditor
              players={isFixed ? fixedRoster(players, rosterSize) : players}
              onChange={setPlayers}
              sport={team.event?.sport_type}
              disabled={!editable}
              size={rosterSize}
              schema={schema}
              onBusyChange={setUploading}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="inline-flex items-center gap-2">
              <UserCog className="h-4 w-4" /> Pelatih &amp; Ofisial
            </CardTitle>
            <CardDescription>
              {schema.require_officials
                ? "Pelatih, manajer, dan ofisial tim. Wajib diisi minimal 1."
                : "Pelatih, manajer, dan ofisial tim. Opsional."}
            </CardDescription>
            {needsOfficials && (
              <p className="mt-1 text-sm text-destructive">
                Minimal 1 ofisial wajib didaftarkan sebelum perubahan bisa disimpan.
              </p>
            )}
          </CardHeader>
          <CardContent>
            <OfficialEditor
              officials={officials}
              onChange={setOfficials}
              sport={team.event?.sport_type}
              schema={schema}
              onBusyChange={setUploading}
              disabled={!editable}
            />
          </CardContent>
        </Card>

        {/* Only what the event asked for. An event defining no team documents
            renders no card at all, rather than an empty dropzone. */}
        {schema.team_documents.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="inline-flex items-center gap-2">
                <FileText className="h-4 w-4" /> Dokumen Tim
              </CardTitle>
              <CardDescription>Berkas yang diminta penyelenggara event ini.</CardDescription>
            </CardHeader>
            <CardContent>
              <DocumentUploadFields
                slots={schema.team_documents}
                value={docs}
                onChange={setDocs}
                onBusyChange={setUploading}
                disabled={!editable}
              />
            </CardContent>
          </Card>
        )}

        {editable && teamMissing.length > 0 && (
          <p className="text-sm text-destructive">
            Lengkapi dulu: {teamMissing.join(", ")}.
          </p>
        )}

        {/* Withdrawing hangs off `rowLive`, not `editable`: MyTeamController
            keeps it open after registration closes, and a team that cannot play
            still needs the exit — the organizer would rather hear it before the
            draw than find an empty slot. Only saving is frozen by the window. */}
        {rowLive && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              type="button"
              variant="ghost"
              className="text-[var(--danger)] hover:text-[var(--danger)]"
              onClick={() =>
                void confirm({
                  title: "Tarik tim dari turnamen?",
                  description: "Tim ini keluar dari daftar peserta dan pendaftarannya dibatalkan.",
                  consequences: "Tindakan ini tidak bisa dibatalkan.",
                  confirmLabel: "Tarik tim",
                  tone: "danger",
                  icon: LogOut,
                }).then((ok) => ok && withdraw.mutate())
              }
              disabled={withdraw.isPending}
            >
              <LogOut className="h-4 w-4" />
              Tarik tim
            </Button>
            {/* A half-finished player row is rejected outright by the server, so
                blocking here is what keeps a 422 from costing the whole form. */}
            {editable && (
              <Button
                type="submit"
                size="lg"
                disabled={
                  save.isPending ||
                  uploading ||
                  logoUploading ||
                  teamMissing.length > 0 ||
                  hasIncompletePlayer(schema, players) ||
                  hasIncompleteOfficial(schema, officials) ||
                  needsPlayers ||
                  needsOfficials
                }
              >
                {save.isPending ? "Menyimpan…" : "Simpan perubahan"}
              </Button>
            )}
          </div>
        )}
      </form>
    </div>
  );
}
