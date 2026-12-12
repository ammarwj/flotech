"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Plus,
  Ticket,
  Pencil,
  Trash2,
  ArrowUpRight,
  Wallet,
  ScanLine,
  Store,
  Users,
  TrendingUp,
} from "lucide-react";

import {
  checkInTicketOrder,
  createTicketCategory,
  deleteTicketCategory,
  getTicketCategories,
  getTicketReport,
  sellTicket,
  updateTicketCategory,
  type TicketCategoryInput,
  type TicketSalePayload,
  type TicketSaleResult,
} from "@/lib/api/tickets";
import { getEvent } from "@/lib/api/events";
import { parseApiError, type FieldErrors } from "@/lib/api/errors";
import { isTicketingEnabled } from "@/lib/plan";
import { sellsTickets } from "@/lib/event-kind";
import { EventKindGuard } from "@/components/event/event-kind-guard";
import { TICKETED } from "@/lib/event-nav";
import { dayFullLabel } from "@/lib/match-dates";
import { dateRangeLabel, dayModeLabel, sellingDates, usesDays } from "@/lib/tickets";
import { useActiveOrg } from "@/lib/hooks/use-active-org";
import { isOrgMember } from "@/lib/event-operator-permissions";
import { useConfirm } from "@/components/shared/confirm-provider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { TicketCategoryForm } from "@/components/event/ticket-category-form";
import { CheckinLog } from "@/components/event/checkin-log";
import { BoxOfficeDialog } from "@/components/event/box-office-dialog";
import { BuyerPhoneSettingsCard } from "@/components/event/buyer-phone-settings-card";
import { rupiah } from "@/lib/labels";
import { cn } from "@/lib/utils";
import type { TicketCategory } from "@/types/api";

export default function EventTicketsPage() {
  const qc = useQueryClient();
  const params = useParams<{ id: string }>();
  const eventId = params.id;
  const { org, orgId } = useActiveOrg();
  const confirm = useConfirm();

  const [editing, setEditing] = useState<TicketCategory | null>(null);
  const [creating, setCreating] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  /**
   * Which section is on screen. The page stacked all three, and the check-in
   * log grows with the gate — so the categories somebody came to edit sat above
   * a list that is hundreds of rows long by the end of an event.
   *
   * Component state, not `?tab=` in the URL like /organizer/certificates: that
   * page keeps its tab beside a filter, a search term and a page number, and the
   * reason given there is a back-navigation changing the filter under them.
   * There is nothing else in this URL to be consistent with, and the summary
   * cards above stay put on every tab, so a refresh landing on "Kategori" costs
   * one click and no state.
   */
  const [tab, setTab] = useState<"categories" | "checkin" | "settings">("categories");

  // The box office. `sale` is what flips the dialog from its form to its result
  // pane, and `checkedIn` is how many tickets the last check-in admitted — null
  // until one is done, because "0" is a refusal the server reports as an error.
  const [boxOffice, setBoxOffice] = useState(false);
  const [sale, setSale] = useState<TicketSaleResult | null>(null);
  const [checkedIn, setCheckedIn] = useState<number | null>(null);

  // The entitlement belongs to this event, not to the organization — so the
  // event has to be loaded before we can say whether tickets are available.
  const eventQuery = useQuery({
    queryKey: ["event", orgId, eventId],
    queryFn: () => getEvent(orgId!, eventId),
    enabled: !!orgId,
  });
  const ticketing = isTicketingEnabled(eventQuery.data);
  // A fun run sells no spectator ticket at all — there is no gate to close on a
  // road, and its runners carry their own QR. Not a plan question: the refusal
  // below is a different one, and upgrading cannot change this answer.
  //
  // `sellsTickets()` rather than `!isRaceEvent()`, which is what this read until
  // there was a third kind of event. Both keep an Acara Umum, so the behaviour
  // is the same — but the client mirror of `Catalog::sellsTickets()` is the
  // gate the server actually enforces here, and it cannot drift from it.
  const ticketed = sellsTickets(eventQuery.data);

  const catsQuery = useQuery({
    queryKey: ["ticket-categories", orgId, eventId],
    queryFn: () => getTicketCategories(orgId!, eventId),
    enabled: !!orgId && ticketing && ticketed,
  });

  const reportQuery = useQuery({
    queryKey: ["ticket-report", orgId, eventId],
    queryFn: () => getTicketReport(orgId!, eventId),
    enabled: !!orgId && ticketing && ticketed,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["ticket-categories", orgId, eventId] });
    qc.invalidateQueries({ queryKey: ["ticket-report", orgId, eventId] });
    // A box-office sale lands in the buyer list too, and that page is where a
    // gateway order settled after this dialog closed gets checked in.
    qc.invalidateQueries({ queryKey: ["ticket-orders", orgId, eventId] });
    // The log below. Checking a whole order in from the dialog admits people,
    // so the list they belong at the top of has to be asked again.
    qc.invalidateQueries({ queryKey: ["checkins", orgId, eventId] });
  };

  const handleError = (err: unknown, fallback: string) => {
    const parsed = parseApiError(err, fallback);
    setFieldErrors(parsed.fieldErrors);
    toast.error(parsed.message);
  };

  const createMut = useMutation({
    mutationFn: (payload: TicketCategoryInput) => createTicketCategory(orgId!, eventId, payload),
    onSuccess: () => {
      toast.success("Kategori tiket dibuat.");
      setCreating(false);
      setFieldErrors({});
      invalidate();
    },
    onError: (err) => handleError(err, "Gagal membuat kategori."),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: TicketCategoryInput }) =>
      updateTicketCategory(orgId!, id, payload),
    onSuccess: () => {
      toast.success("Kategori tiket diperbarui.");
      setEditing(null);
      setFieldErrors({});
      invalidate();
    },
    onError: (err) => handleError(err, "Gagal memperbarui kategori."),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteTicketCategory(orgId!, id),
    onSuccess: () => {
      toast.success("Kategori tiket dihapus.");
      invalidate();
    },
    onError: (err) => handleError(err, "Gagal menghapus kategori."),
  });

  const sellMut = useMutation({
    mutationFn: (payload: TicketSalePayload) => sellTicket(orgId!, eventId, payload),
    onSuccess: (res) => {
      toast.success(
        res.settled ? "Tiket diterbitkan dan lunas." : "Pesanan dibuat. Minta pembeli bayar."
      );
      setFieldErrors({});
      setSale(res);
      invalidate();
    },
    onError: (err) => handleError(err, "Gagal menjual tiket."),
  });

  const checkInMut = useMutation({
    mutationFn: (orderId: string) => checkInTicketOrder(orgId!, orderId),
    onSuccess: (res) => {
      toast.success(`${res.checked_in} tiket di-check-in.`);
      setCheckedIn(res.checked_in);
      invalidate();
    },
    onError: (err) => handleError(err, "Gagal check-in."),
  });

  const closeBoxOffice = () => {
    setBoxOffice(false);
    setSale(null);
    setCheckedIn(null);
    setFieldErrors({});
  };

  // ---- Plan gate: ticketing not on this plan ----
  // Skipped for a race, so the sport's refusal below wins: both would be true
  // for a fun run on a plan without tickets, and "upgrade your plan" is the one
  // of the two that cannot possibly help.
  if (org && !ticketing && ticketed) {
    return (
      <div>
        <PageHeader
          title="Tiket"
          description="Jual tiket digital dengan QR Code untuk event ini."
        />
        <EmptyState
          icon={Ticket}
          title="Fitur tiket belum aktif di paketmu"
          description="Upgrade ke paket Starter atau lebih tinggi untuk menjual tiket QR Code dan mengelola check-in penonton."
          action={
            <Button asChild>
              <Link href="/organizer/plans">
                <ArrowUpRight className="h-4 w-4" />
                Upgrade paket
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  const categories = catsQuery.data;
  const report = reportQuery.data;

  return (
    <div>
      <PageHeader
        title="Tiket"
        description="Kelola kategori tiket & pantau penjualan event ini."
        actions={
          // Dropped for a race along with everything they lead to. The guard
          // below replaces the body, and three actions over an explanation of
          // why there is no body would each be a dead end of its own.
          !ticketed ? undefined : (
          <>
            <Button onClick={() => setBoxOffice(true)} disabled={!categories?.length}>
              <Store className="h-4 w-4" />
              Jual di loket
            </Button>
            {/* `events/{event}/ticket-orders` is `org.admin`-only (see
                api.php) — the rows carry a buyer's own contact details, so
                no operator category reaches it either. */}
            {isOrgMember(eventQuery.data?.viewer_permissions ?? null) && (
              <Button asChild variant="outline">
                <Link href={`/organizer/events/${eventId}/tickets/buyers`}>
                  <Users className="h-4 w-4" />
                  Pembeli
                </Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href={`/organizer/events/${eventId}/scan`}>
                <ScanLine className="h-4 w-4" />
                Scan check-in
              </Link>
            </Button>
          </>
          )
        }
      />

      <EventKindGuard event={eventQuery.data} eventId={eventId} allow={TICKETED}>

      {/* ===== Sales & check-in summary ===== */}
      {reportQuery.isLoading ? (
        <div className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[92px] w-full rounded-xl" />
          ))}
        </div>
      ) : report ? (
        <div className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {/* Not "kotor" any more: the organizer keeps the whole ticket price.
              The old "Biaya platform" card is gone with the cut it reported —
              gateway and service fees are paid by the buyer on top of this. */}
          <StatCard
            icon={Wallet}
            label="Pendapatan"
            value={rupiah(report.finance.revenue)}
            color="var(--brand-600)"
          />
          <StatCard
            icon={TrendingUp}
            label="Pesanan lunas"
            value={String(report.finance.paid_orders)}
            color="var(--accent-amber)"
          />
          <StatCard
            icon={Ticket}
            label="Tiket terjual"
            value={String(report.finance.tickets_sold)}
            color="var(--accent-purple)"
          />
          <StatCard
            icon={Users}
            label="Check-in"
            value={`${report.checkin.checked_in} / ${report.checkin.total}`}
            color="var(--success)"
          />
        </div>
      ) : null}

      {/* The tab strip. Only the three bodies below move — the summary cards
          above answer "how is this selling?" on every tab, and hiding them
          behind one would make that question a click deep from the page whose
          whole top half is about it.

          "Pengaturan" is offered to org members only, the same gate its card
          carries: a tab that opens onto something an event operator cannot save
          is worse than a tab they never see. */}
      <div className="mb-5 flex gap-1 border-b border-border">
        {(
          [
            ["categories", "Kategori Tiket"],
            ["checkin", "Log Check-in"],
            ...(isOrgMember(eventQuery.data?.viewer_permissions ?? null)
              ? ([["settings", "Pengaturan"]] as const)
              : []),
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={cn(
              "-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors",
              tab === key
                ? "border-[var(--brand-600)] text-[var(--brand-600)]"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Per-day split. The cards above count ticket-days once a category sells
          by the day — a three-day buyer is one person and three tickets — so a
          figure read as a head count needs this beside it. Absent entirely when
          nothing sells by the day, rather than a row of one.

          On the check-in tab, beside the log it summarises: it counts the same
          scans, and over the categories it meant nothing. */}
      {tab === "checkin" && report && report.by_date.length > 0 && (
        <Card className="mb-6 p-5">
          <h3 className="mb-3 text-sm font-semibold">Check-in per hari</h3>
          <div className="grid gap-2">
            {report.by_date.map((day) => (
              <div
                key={day.event_date}
                className="flex items-center justify-between gap-4 text-sm"
              >
                <span className="text-muted-foreground">{dayFullLabel(day.event_date)}</span>
                <span className="font-semibold">
                  {day.checked_in} / {day.issued}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* ===== Category management ===== */}
      {tab === "categories" && (
        <>
      {/* No heading of its own any more: the tab above names this, and a title
          repeating the tab it sits under is a line that says nothing twice. */}
      <div className="mb-4 flex items-center justify-end">
        {!creating && !editing && (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" />
            Tambah kategori
          </Button>
        )}
      </div>

      {creating && (
        <Card className="mb-4 p-5">
          <h3 className="mb-4 font-semibold">Kategori baru</h3>
          <TicketCategoryForm
            tz={eventQuery.data!.timezone}
            eventStart={eventQuery.data!.start_date}
            eventEnd={eventQuery.data!.end_date}
            onSubmit={(payload) => createMut.mutate(payload)}
            onCancel={() => {
              setCreating(false);
              setFieldErrors({});
            }}
            pending={createMut.isPending}
            fieldErrors={fieldErrors}
          />
        </Card>
      )}

      {catsQuery.isLoading && (
        <div className="grid gap-3">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-[80px] w-full rounded-xl" />
          ))}
        </div>
      )}

      {categories?.length === 0 && !creating && (
        <EmptyState
          icon={Ticket}
          title="Belum ada kategori tiket"
          description="Buat kategori pertama (mis. Reguler / VIP) agar penonton bisa membeli tiket."
          action={
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" />
              Tambah kategori
            </Button>
          }
        />
      )}

      <div className="grid gap-3">
        {categories?.map((cat) =>
          editing?.id === cat.id ? (
            <Card key={cat.id} className="p-5">
              <h3 className="mb-4 font-semibold">Edit “{cat.name}”</h3>
              <TicketCategoryForm
                initial={cat}
                tz={eventQuery.data!.timezone}
                eventStart={eventQuery.data!.start_date}
                eventEnd={eventQuery.data!.end_date}
                onSubmit={(payload) => updateMut.mutate({ id: cat.id, payload })}
                onCancel={() => {
                  setEditing(null);
                  setFieldErrors({});
                }}
                pending={updateMut.isPending}
                fieldErrors={fieldErrors}
              />
            </Card>
          ) : (
            <Card key={cat.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold" style={{ fontFamily: "var(--font-display)" }}>
                    {cat.name}
                  </span>
                  <Badge variant={cat.is_active ? "success" : "neutral"}>
                    {cat.is_active ? "Aktif" : "Nonaktif"}
                  </Badge>
                  {cat.is_on_sale ? (
                    <Badge variant="info">Dijual</Badge>
                  ) : (
                    <Badge variant="outline">Belum dijual</Badge>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  <span className="font-semibold text-foreground">{rupiah(cat.price)}</span>
                  <span>
                    Terjual {cat.sold}
                    {cat.quota != null
                      ? ` / ${cat.quota}${usesDays(cat) ? " per hari" : ""}`
                      : " (tak terbatas)"}
                  </span>
                  {usesDays(cat) && (
                    <span>
                      {dayModeLabel(cat.day_mode)} · {dateRangeLabel(sellingDates(cat))}
                    </span>
                  )}
                  {cat.benefits.length > 0 && <span>{cat.benefits.join(" · ")}</span>}
                </div>
              </div>
              <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditing(cat);
                    setCreating(false);
                    setFieldErrors({});
                  }}
                >
                  <Pencil className="h-4 w-4" />
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void confirm({
                      title: "Hapus kategori tiket?",
                      description: `Kategori "${cat.name}" dihapus dari halaman event.`,
                      confirmLabel: "Hapus kategori",
                      tone: "danger",
                      icon: Trash2,
                    }).then((ok) => ok && deleteMut.mutate(cat.id))
                  }
                  disabled={deleteMut.isPending || cat.sold > 0}
                  title={cat.sold > 0 ? "Tidak bisa dihapus karena sudah ada tiket terjual" : undefined}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </Card>
          )
        )}
      </div>
        </>
      )}

      {/* ===== Checkout settings =====
          Its own tab, and the tab strip above already withholds it from an event
          operator — `PATCH events/{event}` is tenant-scoped, so somebody sent
          here to scan a gate has no business reshaping the buyer form. The gate
          is repeated here rather than left to the strip alone: `tab` is state,
          and a render that kept "settings" across a permission change would put
          the card back without the tab that opened it. */}
      {tab === "settings" && isOrgMember(eventQuery.data?.viewer_permissions ?? null) && (
        <BuyerPhoneSettingsCard orgId={orgId} event={eventQuery.data} />
      )}

      {/* Box office. Rendered conditionally rather than kept mounted with
          `open={false}`: each open then mounts a fresh form, instead of an
          effect resetting a stale one — same reasoning as ManualTeamDialog's
          per-open `key`. The result pane unmounts the form for free, so "Jual
          lagi" comes back empty. */}
      {boxOffice && eventQuery.data && categories && (
        <BoxOfficeDialog
          open
          categories={categories}
          event={eventQuery.data}
          pending={sellMut.isPending}
          fieldErrors={fieldErrors}
          result={sale}
          checkingIn={checkInMut.isPending}
          checkedIn={checkedIn}
          onCheckIn={(orderId) => checkInMut.mutate(orderId)}
          onSellAnother={() => {
            setSale(null);
            setCheckedIn(null);
            setFieldErrors({});
          }}
          onClose={closeBoxOffice}
          onSubmit={(payload) => sellMut.mutate(payload)}
        />
      )}

      {/* ===== Check-in log =====
          Its own paginated query, not a tail on the report: the log is the one
          thing on this page that grows with the gate, and the twenty rows it
          used to show were unreachable past the twentieth person through the
          door. The day filter's options are the days tickets were *issued* for,
          not the days the log on screen happens to cover — a day nobody has
          come in on is selectable, and finding it empty is the answer. Same
          source as the per-day card above, so the two cannot disagree about
          which days exist, and empty when nothing sells by the day.

          Unmounted with its tab rather than hidden with CSS: the query is
          paginated and page state belongs to a log somebody is reading, not to
          a page they left — and a hidden list would keep asking the API for
          rows nobody is looking at. */}
      {tab === "checkin" && orgId && ticketing && (
        <CheckinLog
          orgId={orgId}
          eventId={eventId}
          days={report?.by_date.map((d) => d.event_date) ?? []}
        />
      )}
      </EventKindGuard>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  color,
}: {
  icon: typeof Wallet;
  label: string;
  value: string;
  color: string;
}) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        <span
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
          style={{ background: `color-mix(in srgb, ${color} 14%, transparent)`, color }}
        >
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">{label}</div>
          <div className="truncate text-lg font-bold" style={{ fontFamily: "var(--font-display)" }}>
            {value}
          </div>
        </div>
      </div>
    </Card>
  );
}
