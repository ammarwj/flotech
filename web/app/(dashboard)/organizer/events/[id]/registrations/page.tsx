"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  X,
  Plus,
  Pencil,
  Users,
  UserCog,
  Phone,
  FileText,
  Inbox,
  ChevronDown,
  ExternalLink,
  CalendarClock,
  Search,
  FileSpreadsheet,
  Loader2,
  Printer,
  ReceiptText,
  Settings2,
} from "lucide-react";
import { format, parseISO } from "date-fns";
import { id as idLocale } from "date-fns/locale/id";
import { toast } from "sonner";

import {
  createRegistration,
  getEvent,
  getRegistrationsPage,
  updateRegistration,
  updateRegistrationStatus,
  type RegisterTeamPayload,
} from "@/lib/api/events";
import { parseApiError } from "@/lib/api/errors";
import { downloadEventAlbum, downloadTeamAlbum } from "@/lib/api/team-album";
import { PAYMENT_METHOD_LABELS, rupiah } from "@/lib/labels";
import { ParticipantDocumentButtons } from "@/components/payment/document-buttons";
import { useActiveOrg } from "@/lib/hooks/use-active-org";
import { useCatalog } from "@/lib/hooks/use-catalog";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { usesSquadFields } from "@/lib/scoring";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { RaceRouteGuard } from "@/components/event/race-route-guard";
import { EmptyState } from "@/components/shared/empty-state";
import { RegistrationPaymentBadge, TeamStatusBadge } from "@/components/shared/status-badge";
import { ManualTeamDialog } from "@/components/event/manual-team-dialog";
import { PillTabs } from "@/components/event/pill-tabs";
import { ImportTeamsDialog } from "@/components/event/import-teams-dialog";
import { isOrgMember } from "@/lib/event-operator-permissions";
import {
  coreLabel,
  schemaOf,
  type CustomField,
  type CustomFieldAnswers,
  type DocumentSlot,
  type RegistrationFormSchema,
} from "@/lib/registration-form";
import type { Team, TeamDocument, TeamStatus } from "@/types/api";

function initials(name: string) {
  return name
    .split(" ")
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

const fmtDateTime = (iso: string | null) =>
  iso ? format(parseISO(iso), "d MMM yyyy, HH:mm", { locale: idLocale }) : "—";

type Filter = "all" | "pending" | "approved" | "rejected";

const FILTERS: [Filter, string][] = [
  ["all", "Semua"],
  ["pending", "Menunggu"],
  ["approved", "Disetujui"],
  ["rejected", "Ditolak"],
];

/** Sentinel "tanpa filter kategori" — sebuah id kategori tidak akan pernah ini. */
const ALL_CATEGORIES = "all";

type SortKey = "registered_desc" | "registered_asc" | "name_asc" | "name_desc";

const SORTS: [SortKey, string][] = [
  ["registered_desc", "Waktu daftar (terbaru)"],
  ["registered_asc", "Waktu daftar (terlama)"],
  ["name_asc", "Nama tim (A-Z)"],
  ["name_desc", "Nama tim (Z-A)"],
];

/**
 * `RegistrationsPageInner` calls `useUrlState()` (→ `useSearchParams()`), which
 * `next build` refuses to prerender without a `<Suspense>` boundary — the same
 * reason `race/page.tsx` and `schedule/page.tsx` split their default export
 * this way.
 */
export default function RegistrationsPage() {
  return (
    <Suspense fallback={null}>
      <RegistrationsPageInner />
    </Suspense>
  );
}

function RegistrationsPageInner() {
  const qc = useQueryClient();
  const params = useParams<{ id: string }>();
  const eventId = params.id;
  const { orgId } = useActiveOrg();

  const { params: sp, setParams } = useUrlState();

  const page = Math.max(1, Number(sp.get("page")) || 1);
  const rawFilter = sp.get("status");
  const filter: Filter = FILTERS.some(([key]) => key === rawFilter) ? (rawFilter as Filter) : "all";
  const categoryId = sp.get("category") ?? ALL_CATEGORIES;
  const q = sp.get("q") ?? "";
  const rawSort = sp.get("sort");
  const sort: SortKey = SORTS.some(([key]) => key === rawSort) ? (rawSort as SortKey) : "registered_desc";

  const [search, setSearch] = useState(q);

  /** Filter/search/sort changing resets the page — page 3 of a new filter is usually empty. */
  const pick = (next: Record<string, string | undefined>) =>
    setParams({ ...next, page: undefined });

  // Debounced so a request does not go out per keystroke — the filtering is
  // server-side now. The equality guard matters because `q` comes from the
  // URL: on mount the box is seeded from it, and writing that same value back
  // would reset `page` on every render.
  useEffect(() => {
    if (search === q) return;
    const t = setTimeout(() => pick({ q: search || undefined }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, q]);

  // null = closed, "new" = adding, a Team = editing that team.
  const [manual, setManual] = useState<Team | "new" | null>(null);
  const [manualErrors, setManualErrors] = useState<Record<string, string>>({});
  const [importOpen, setImportOpen] = useState(false);
  const [printingAll, setPrintingAll] = useState(false);

  const query = useQuery({
    queryKey: ["registrations", orgId, eventId, { filter, categoryId, q, sort, page }],
    queryFn: () =>
      getRegistrationsPage(orgId!, eventId, {
        page,
        search: q || undefined,
        categoryId: categoryId === ALL_CATEGORIES ? undefined : categoryId,
        status: filter === "all" ? undefined : filter,
        sort,
      }),
    enabled: !!orgId,
    // Keeps the current page on screen while the next loads, instead of
    // blanking to a skeleton and jumping the table on every page turn.
    placeholderData: (prev) => prev,
  });

  // Position suggestions for the roster editor, and the registration form both
  // the manual dialog and the detail panel render from.
  const eventQuery = useQuery({
    queryKey: ["event", orgId, eventId],
    queryFn: () => getEvent(orgId!, eventId),
    enabled: !!orgId,
  });
  const schema = schemaOf(eventQuery.data);

  const saveManual = useMutation({
    mutationFn: (payload: RegisterTeamPayload) =>
      manual && manual !== "new"
        ? updateRegistration(orgId!, eventId, manual.id, payload)
        : createRegistration(orgId!, eventId, payload),
    onSuccess: () => {
      toast.success(manual === "new" ? "Tim berhasil ditambahkan." : "Data tim diperbarui.");
      qc.invalidateQueries({ queryKey: ["registrations", orgId, eventId] });
      setManual(null);
      setManualErrors({});
    },
    onError: (err) => {
      const { message, fieldErrors } = parseApiError(err, "Gagal menyimpan tim.");
      setManualErrors(fieldErrors);
      if (Object.keys(fieldErrors).length === 0) toast.error(message);
    },
  });

  const mutate = useMutation({
    mutationFn: ({ teamId, status }: { teamId: string; status: TeamStatus }) =>
      updateRegistrationStatus(orgId!, eventId, teamId, status),
    onSuccess: (_, { status }) => {
      toast.success(status === "approved" ? "Tim berhasil disetujui." : "Tim berhasil ditolak.");
      qc.invalidateQueries({ queryKey: ["registrations", orgId, eventId] });
    },
    onError: (_, { status }) => {
      toast.error(status === "approved" ? "Gagal menyetujui tim." : "Gagal menolak tim.");
    },
  });

  const meta = query.data?.meta ?? { page: 1, last_page: 1, count: 0 };
  // Header stats describe the whole event, from the server — ignoring
  // search/category/status, same as before pagination.
  const summary = query.data?.summary;
  const approvedCount = summary?.approved ?? 0;
  // Receipts in, nobody has ruled on them. Counted across the whole event for
  // the same reason as the two above, and surfaced at the top because the thing
  // it asks for lives on another page: a manager who transferred and uploaded
  // their proof is invisible here otherwise, and waits on an organizer who has
  // no reason to go looking.
  const awaitingCount = summary?.awaiting_verification ?? 0;

  async function printAll() {
    if (!orgId) return;
    setPrintingAll(true);
    try {
      await downloadEventAlbum(orgId, eventId);
    } catch {
      toast.error("Gagal mencetak album. Coba lagi.");
    } finally {
      setPrintingAll(false);
    }
  }

  // Every category the event runs, each with its own count under the current
  // search — from the server, not from the rows loaded, so filtering to a
  // category nobody matched in still shows it (with 0).
  const categories = query.data?.categories ?? [];
  const counts = query.data?.counts ?? { all: 0, pending: 0, approved: 0, rejected: 0 };
  const shown = query.data?.items ?? [];
  const filtered = filter !== "all" || categoryId !== ALL_CATEGORIES || !!q;

  return (
    <div>
      <PageHeader
        title="Pendaftaran"
        /* The counts this used to print live in the status rail below, which
           breaks them down per filter — a header that repeated the two totals
           cost the page the one line that says what it is for. */
        description="Setujui atau tolak tim yang mendaftar ke event ini."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={printAll}
              disabled={!orgId || approvedCount === 0 || printingAll}
            >
              {printingAll ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Printer className="h-4 w-4" />
              )}
              {printingAll ? "Menyiapkan…" : "Cetak Semua Tim"}
            </Button>
            {/* `events/{event}/registration-form` stays on the plain `tenant`
                route (see api.php), reachable by no operator category at
                all — only an org member gets this link. */}
            {isOrgMember(eventQuery.data?.viewer_permissions ?? null) && (
              <Button variant="outline" asChild>
                <Link href={`/organizer/events/${eventId}/registration-form`}>
                  <Settings2 className="h-4 w-4" />
                  Formulir Pendaftaran
                </Link>
              </Button>
            )}
            <Button variant="outline" onClick={() => setImportOpen(true)} disabled={!orgId}>
              <FileSpreadsheet className="h-4 w-4" />
              Import Excel
            </Button>
            <Button onClick={() => setManual("new")} disabled={!orgId}>
              <Plus className="h-4 w-4" />
              Tambah Tim
            </Button>
          </div>
        }
      />

      <RaceRouteGuard event={eventQuery.data} eventId={eventId} requires="competition">

      {/* Receipts waiting on a verdict, with the link that casts it.
          Deliberately not a filter chip beside Menunggu/Disetujui/Ditolak:
          those four partition `status` — whether the organizer admitted the
          team — while this is about the fee, an independent column. A fifth chip
          in that rail would overlap all four and show rows already in them.
          The badge on each row is the per-team half; this is how it gets seen
          without opening twenty of them. */}
      {/* `events/{event}/payments` is `org.admin`-only (see api.php) — approving
          a manual-transfer receipt issues a valid ticket/seat on someone's
          say-so, so no operator category reaches it either. */}
      {awaitingCount > 0 && isOrgMember(eventQuery.data?.viewer_permissions ?? null) && (
        <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 border-[color-mix(in_srgb,var(--warning)_45%,transparent)] bg-[color-mix(in_srgb,var(--warning)_6%,transparent)] p-4">
          <div className="flex items-start gap-3">
            <ReceiptText className="mt-0.5 h-5 w-5 shrink-0 text-[var(--warning)]" />
            <div>
              <p className="font-semibold">
                {awaitingCount} bukti transfer menunggu diperiksa
              </p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Tim sudah mengunggah bukti pembayaran. Cocokkan dengan mutasi rekeningmu,
                lalu terima atau tolak.
              </p>
            </div>
          </div>
          <Button asChild size="sm" className="w-full sm:w-auto">
            <Link href={`/organizer/events/${eventId}/payments`}>Buka antrean verifikasi</Link>
          </Button>
        </Card>
      )}

      {query.isLoading && (
        <div className="grid gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[88px] w-full rounded-xl" />
          ))}
        </div>
      )}

      {summary?.total === 0 && (
        <EmptyState
          icon={Inbox}
          title="Belum ada pendaftaran"
          description="Bagikan tautan event agar tim bisa mulai mendaftar."
        />
      )}

      {summary && summary.total > 0 && (
        <>
          {categories.length > 1 && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Kategori
              </span>
              <PillTabs
                tone="tint"
                items={[
                  { key: ALL_CATEGORIES, label: `Semua (${counts.all})` },
                  ...categories.map((c) => ({
                    key: c.id,
                    label: `${c.name} (${c.count})`,
                  })),
                ]}
                activeKey={categoryId}
                onSelect={(key) => pick({ category: key === ALL_CATEGORIES ? undefined : key })}
              />
            </div>
          )}

          <div className="mb-4 flex flex-wrap items-center gap-3">
            {/* Same rule as PillTabs, which this rail is the compact cousin of:
                scrolls sideways on a phone, wraps from sm up. Left as a plain
                inline-flex it spilled "Ditolak" straight out of the rounded
                border on a 390px screen. */}
            <div className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border border-border bg-[var(--surface)] p-0.5 text-xs font-semibold sm:flex-wrap">
              {FILTERS.map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => pick({ status: key === "all" ? undefined : key })}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 transition-colors",
                    filter === key ? "bg-[var(--brand-600)] text-white" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {label}
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-[11px]",
                      filter === key ? "bg-white/20" : "bg-[var(--bg-soft)]"
                    )}
                  >
                    {counts[key]}
                  </span>
                </button>
              ))}
            </div>

            {/* Sort + search travel together as one right-aligned group, so they
                wrap as a pair on narrow screens instead of the search box
                landing alone on its own line below the sort select. */}
            <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
              {/* h-8 matches the filter rail exactly (p-0.5 + py-1.5 text-xs);
                  the Input/Select default of h-10 left them visibly out of line. */}
              <Select
                value={sort}
                onChange={(e) => pick({ sort: e.target.value === "registered_desc" ? undefined : e.target.value })}
                className="h-8 w-auto shrink-0 rounded-lg py-1.5 pl-2.5 pr-8 text-xs"
                aria-label="Urutkan pendaftaran"
              >
                {SORTS.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>

              <div className="relative w-full sm:w-56">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama tim…"
                  className="h-8 rounded-lg pl-8 pr-8 text-xs"
                  aria-label="Cari pendaftaran"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Hapus pencarian"
                    className="absolute right-1.5 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--bg-soft)] hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {shown.length === 0 ? (
            filtered ? (
              <EmptyState
                icon={Search}
                title="Tidak ada tim yang cocok"
                description="Coba ubah kata kunci, kategori, atau filter status."
              />
            ) : (
              <EmptyState icon={Inbox} title="Tidak ada tim" description="Tidak ada tim pada filter ini." />
            )
          ) : (
            <div className="grid gap-3">
              {shown.map((team) => (
                <RegistrationCard
                  key={team.id}
                  team={team}
                  orgId={orgId!}
                  eventId={eventId}
                  sport={eventQuery.data?.sport_type}
                  schema={schema}
                  pending={mutate.isPending}
                  onUpdate={(status) => mutate.mutate({ teamId: team.id, status })}
                  onEdit={() => setManual(team)}
                />
              ))}
            </div>
          )}

          {/* Shown only when there is more than one page: a pager under a list
              that fits on screen is a control with nothing to do. */}
          {meta.last_page > 1 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">
                Halaman {meta.page} dari {meta.last_page} · {meta.count} tim
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setParams({ page: page - 1 > 1 ? String(page - 1) : undefined })}
                  disabled={meta.page <= 1}
                >
                  Sebelumnya
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setParams({ page: String(page + 1) })}
                  disabled={meta.page >= meta.last_page}
                >
                  Berikutnya
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <ManualTeamDialog
        // Remount per team (and per open) so the form is seeded fresh.
        key={manual === "new" ? "new" : (manual?.id ?? "closed")}
        open={!!manual}
        team={manual !== "new" ? manual : null}
        categories={eventQuery.data?.categories ?? []}
        sport={eventQuery.data?.sport_type}
        schema={schema}
        pending={saveManual.isPending}
        fieldErrors={manualErrors}
        onClose={() => {
          setManual(null);
          setManualErrors({});
        }}
        onSubmit={(payload) => saveManual.mutate(payload)}
      />

      <ImportTeamsDialog
        open={importOpen}
        categories={eventQuery.data?.categories ?? []}
        orgId={orgId!}
        eventId={eventId}
        onClose={() => setImportOpen(false)}
        onImported={() => qc.invalidateQueries({ queryKey: ["registrations", orgId, eventId] })}
      />
      </RaceRouteGuard>
    </div>
  );
}

function RegistrationCard({
  team,
  orgId,
  eventId,
  sport,
  schema,
  pending,
  onUpdate,
  onEdit,
}: {
  team: Team;
  /** Both needed to reach the fee's documents, which are scoped by event. */
  orgId: string;
  eventId: string;
  /** Sport slug — a roster stores position keys, not the words to show. */
  sport?: string | null;
  /** The event's registration form — labels for the answers stored by key. */
  schema: RegistrationFormSchema;
  pending: boolean;
  onUpdate: (status: TeamStatus) => void;
  onEdit: () => void;
}) {
  const { positionLabel, officialRoleLabel, sport: sportDef } = useCatalog();
  // The racket family never fills a shirt number in, so its roster shows names
  // rather than a column of dashes.
  const squadFields = usesSquadFields(sportDef(sport));
  const [open, setOpen] = useState(false);
  const [printing, setPrinting] = useState(false);
  const logo = team.logo_url && /^https?:\/\//.test(team.logo_url) ? team.logo_url : null;
  const paid = team.payment_amount > 0;
  const players = team.players ?? [];
  const officials = team.officials ?? [];
  const docs = team.documents ?? [];

  async function printAlbum() {
    setPrinting(true);
    try {
      await downloadTeamAlbum(orgId, eventId, team.id);
    } catch {
      toast.error("Gagal mencetak album. Coba lagi.");
    } finally {
      setPrinting(false);
    }
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 p-4">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-start gap-3 text-left"
        >
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt={team.name} className="h-11 w-11 shrink-0 rounded-xl border border-border object-cover" />
          ) : (
            <span
              className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[var(--tint)] text-sm font-bold text-[var(--brand-600)]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {initials(team.name)}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold" style={{ fontFamily: "var(--font-display)" }}>
                {team.name}
              </span>
              {team.category && <Badge variant="neutral">{team.category.name}</Badge>}
              <TeamStatusBadge status={team.status} />
              {paid && (
                <RegistrationPaymentBadge
                  status={team.payment_status}
                  awaitingVerification={team.awaiting_verification}
                />
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" />
                {players.length} pemain
              </span>
              {officials.length > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <UserCog className="h-3.5 w-3.5" />
                  {officials.length} ofisial
                </span>
              )}
              {docs.length > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5" />
                  {docs.length} dokumen
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--brand-600)]">
                {open ? "Sembunyikan" : "Lihat detail"}
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
              </span>
            </div>
          </div>
        </button>
        {/* Grid of two on a phone, so the four actions land in two even rows
            instead of wrapping into a ragged 3+1 whose last button sits alone
            under a full-width one. */}
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <Button
            size="sm"
            variant="outline"
            onClick={printAlbum}
            disabled={printing || players.length === 0}
            aria-label={`Cetak album ${team.name}`}
          >
            {printing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Printer className="h-4 w-4" />
            )}
            {printing ? "Menyiapkan…" : "Cetak Album"}
          </Button>
          <Button size="sm" variant="outline" onClick={onEdit} aria-label={`Ubah tim ${team.name}`}>
            <Pencil className="h-4 w-4" />
            Ubah
          </Button>
          <Button size="sm" onClick={() => onUpdate("approved")} disabled={pending || team.status === "approved"}>
            <Check className="h-4 w-4" />
            Setujui
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onUpdate("rejected")}
            disabled={pending || team.status === "rejected"}
          >
            <X className="h-4 w-4" />
            Tolak
          </Button>
        </div>
      </div>

      {open && (
        <div className="border-t border-border bg-[var(--bg-alt)] p-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {/* One cell for two columns, so it follows the name's label — the
                phone's own rename lands on the input it belongs to, not here,
                where "Nama kontak · No. HP kontak" would spend the row on
                punctuation. */}
            <Info label={coreLabel(schema, "contact_name")}>
              <span className="inline-flex items-center gap-1.5 text-sm font-medium">
                <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                {team.contact_name ?? "—"} · {team.contact_phone ?? "—"}
              </span>
            </Info>
            <Info label="Tanggal daftar">
              <span className="inline-flex items-center gap-1.5 text-sm font-medium">
                <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />
                {fmtDateTime(team.registered_at)}
              </span>
            </Info>
            <Info label="Pembayaran">
              {paid ? (
                <div className="grid gap-1.5">
                  <span className="text-sm font-medium">
                    {rupiah(team.payment_amount)} · {PAYMENT_METHOD_LABELS[team.payment_method]}
                  </span>
                  <RegistrationPaymentBadge
                    status={team.payment_status}
                    awaitingVerification={team.awaiting_verification}
                  />
                  {/* The receipt is in and somebody has to look at it, so this
                      is where the organizer is sent — the badge alone names the
                      state without naming the screen that clears it. */}
                  {team.awaiting_verification && (
                    <Link
                      href={`/organizer/events/${eventId}/payments`}
                      className="inline-flex items-center gap-1 text-sm font-medium text-[var(--brand-600)] hover:underline"
                    >
                      <ReceiptText className="h-3.5 w-3.5" />
                      Periksa bukti transfer
                    </Link>
                  )}
                  {/* A turned-down receipt is back in the manager's hands, and
                      the organizer wrote the reason — printed here so "why is
                      this still unpaid?" is answered where it is asked. */}
                  {team.rejected_reason && !team.awaiting_verification && (
                    <span className="text-sm text-[var(--danger)]">
                      Bukti ditolak: {team.rejected_reason}
                    </span>
                  )}
                </div>
              ) : (
                <span className="text-sm font-medium">Gratis</span>
              )}
            </Info>
            {/* The same documents the manager downloads. The organizer issued
                them, so they can answer "can you resend my receipt?" without
                asking the participant to log in. */}
            {(team.invoice_number || team.receipt_number) && (
              <Info label="Dokumen">
                <ParticipantDocumentButtons
                  subject={{ kind: "registration", orgId, eventId, id: team.id }}
                  hasInvoice={!!team.invoice_number}
                  hasReceipt={!!team.receipt_number}
                />
              </Info>
            )}
            {team.status === "approved" && <Info label="Disetujui" value={fmtDateTime(team.approved_at)} />}
            {/* Answers to the event's own team fields, alongside the built-in
                ones — they are the same kind of fact about the team. */}
            {schema.team_fields.map((f) => (
              <Info key={f.key} label={f.label} value={team.custom_fields?.[f.key] || "—"} />
            ))}
          </div>

          <div className="mt-5">
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Pemain ({players.length})
            </h4>
            {players.length === 0 ? (
              <p className="text-sm text-muted-foreground">Belum ada pemain.</p>
            ) : (
              <div className="grid gap-1.5 sm:grid-cols-2">
                {players.map((p, i) => (
                  <div
                    key={p.id ?? i}
                    className="rounded-md border border-border bg-[var(--surface)] px-3 py-2 text-sm"
                  >
                    <div className="flex items-center gap-2.5">
                      {squadFields && (
                        <span className="w-6 shrink-0 text-center font-mono text-xs text-muted-foreground">
                          {p.jersey_number || "–"}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate font-medium">{p.full_name}</span>
                      {p.position && (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {positionLabel(sport, p.position)}
                        </span>
                      )}
                    </div>
                    <Answers fields={schema.player_fields} answers={p.custom_fields} />
                    <DocLinks docs={p.documents ?? []} slots={schema.player_documents} compact />
                  </div>
                ))}
              </div>
            )}
          </div>

          {officials.length > 0 && (
            <div className="mt-5">
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Ofisial ({officials.length})
              </h4>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {officials.map((o, i) => (
                  <div
                    key={o.id ?? i}
                    className="flex items-center gap-2.5 rounded-md border border-border bg-[var(--surface)] px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">{o.full_name}</span>
                    {o.role && (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {officialRoleLabel(sport, o.role)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {docs.length > 0 && (
            <div className="mt-5">
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Dokumen ({docs.length})
              </h4>
              <DocLinks docs={docs} slots={schema.team_documents} />
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

/**
 * Answers to the event's custom fields, labelled from the schema.
 *
 * Only fields that were actually answered are listed: an unanswered optional
 * field is nothing to report, and the required ones cannot be blank.
 */
function Answers({
  fields,
  answers,
}: {
  fields: CustomField[];
  answers?: CustomFieldAnswers;
}) {
  const filled = fields.filter((f) => (answers?.[f.key] ?? "").trim());
  if (filled.length === 0) return null;

  return (
    <dl className="mt-1.5 grid gap-0.5 border-t border-border pt-1.5 text-xs">
      {filled.map((f) => (
        <div key={f.key} className="flex gap-1.5">
          <dt className="shrink-0 text-muted-foreground">{f.label}:</dt>
          <dd className="min-w-0 break-words">{answers?.[f.key]}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Uploaded documents as links, titled by the slot they answer rather than the
 * stored filename — "KTP" is what the organizer is looking for, "IMG_2043.webp"
 * is not. Documents from before this feature carry no type and keep their name.
 */
function DocLinks({
  docs,
  slots,
  compact,
}: {
  docs: TeamDocument[];
  slots: DocumentSlot[];
  /** Inside a player row, where the section already has a heading. */
  compact?: boolean;
}) {
  if (docs.length === 0) return null;

  return (
    <div className={cn("grid gap-1.5", compact && "mt-1.5 border-t border-border pt-1.5")}>
      {docs.map((d, i) => {
        const url = /^https?:\/\//.test(d.file_url) ? d.file_url : null;
        const label =
          slots.find((s) => s.key === d.document_type)?.label ??
          d.file_name ??
          d.document_type ??
          "Dokumen";

        return url ? (
          <a
            key={d.id ?? i}
            href={url}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "flex items-center gap-2 truncate transition-colors",
              compact
                ? "text-xs text-[var(--brand-600)] hover:underline"
                : "rounded-md border border-border bg-[var(--surface)] px-3 py-2 text-sm hover:border-[var(--brand-500)]"
            )}
          >
            <FileText className={cn("shrink-0", compact ? "h-3.5 w-3.5" : "h-4 w-4 text-muted-foreground")} />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </a>
        ) : (
          <div
            key={d.id ?? i}
            className={cn(
              "flex items-center gap-2 text-muted-foreground",
              compact ? "text-xs" : "rounded-md border border-border bg-[var(--surface)] px-3 py-2 text-sm"
            )}
          >
            <FileText className={cn("shrink-0", compact ? "h-3.5 w-3.5" : "h-4 w-4")} />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <span className="shrink-0 text-xs">tidak tersedia</span>
          </div>
        );
      })}
    </div>
  );
}

function Info({ label, value, children }: { label: string; value?: string; children?: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children ?? <span className="text-sm font-medium">{value}</span>}
    </div>
  );
}
