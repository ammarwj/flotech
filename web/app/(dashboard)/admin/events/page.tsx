"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarDays, Globe, Link2Off, ShieldAlert, ShieldCheck, TriangleAlert, Wallet } from "lucide-react";

import { useConfirm } from "@/components/shared/confirm-provider";
import { ForceEventStatusDialog } from "@/components/shared/force-event-status-dialog";
import {
  EventServiceFeesDialog,
  overriddenFeeCount,
} from "@/components/shared/event-service-fees-dialog";
import {
  getAdminEvents,
  setAdminEventDomain,
  setAdminEventServiceFees,
  activateAdminEventDomain,
  releaseAdminEventDomain,
  forceAdminEventStatus,
} from "@/lib/api/admin-events";
import { parseApiError } from "@/lib/api/errors";
import { EVENT_STATUS_LABELS } from "@/lib/labels";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import type {
  AdminEvent,
  DomainStatus,
  EventServiceFees,
  EventStatus,
} from "@/types/api";

/**
 * Daftar event lintas-organisasi + pemasangan custom domain.
 *
 * Ini satu-satunya pintu custom domain, dan memang hanya untuk super admin:
 * menerbitkan sertifikat membakar kuota Let's Encrypt milik seluruh platform,
 * dan baru berhasil setelah seseorang di luar kendali kita mengarahkan DNS ke
 * VPS ini. Tidak ada gating paket — lihat `docs/custom-domain-progress.md`.
 */

const DOMAIN_BADGE: Record<DomainStatus, { label: string; variant: "neutral" | "warning" | "success" | "danger" }> = {
  none: { label: "Tanpa domain", variant: "neutral" },
  pending: { label: "Menunggu aktivasi", variant: "warning" },
  active: { label: "Aktif", variant: "success" },
  failed: { label: "Gagal", variant: "danger" },
};

export default function AdminEventsPage() {
  const confirm = useConfirm();
  const qc = useQueryClient();

  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [domain, setDomain] = useState("");
  const [page, setPage] = useState(1);

  // Debounce so we don't fire a request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search);
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  const query = useQuery({
    queryKey: ["admin-events", { q, status, domain, page }],
    queryFn: () =>
      getAdminEvents({
        q: q || undefined,
        status: status || undefined,
        domain: domain || undefined,
        page,
      }),
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["admin-events"] });

  const save = useMutation({
    mutationFn: ({ id, value }: { id: string; value: string | null }) =>
      setAdminEventDomain(id, value),
    onSuccess: (event) => {
      toast.success(
        event.custom_domain
          ? "Domain disimpan. Tekan Aktifkan setelah A record-nya diarahkan."
          : "Domain dilepas."
      );
      invalidate();
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal menyimpan domain.").message),
  });

  const activate = useMutation({
    mutationFn: (id: string) => activateAdminEventDomain(id),
    onSuccess: () => {
      toast.success("Domain aktif. SSL sudah terbit.");
      invalidate();
    },
    // Aktivasi gagal itu kasus biasa (DNS belum propagasi), dan alasannya
    // tersimpan di baris event — jadi daftar tetap di-invalidate supaya
    // `domain_error` yang baru langsung tampil di kartunya.
    onError: (err) => {
      toast.error(parseApiError(err, "Aktivasi domain gagal.").message);
      invalidate();
    },
  });

  const release = useMutation({
    mutationFn: (id: string) => releaseAdminEventDomain(id),
    onSuccess: () => {
      toast.success("Domain dicabut dan sertifikatnya dihapus.");
      invalidate();
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal mencabut domain.").message),
  });

  const [forcingEvent, setForcingEvent] = useState<AdminEvent | null>(null);
  const [forceOpen, setForceOpen] = useState(false);

  const forceStatus = useMutation({
    mutationFn: ({ id, status, reason }: { id: string; status: string; reason: string }) =>
      forceAdminEventStatus(id, status, reason),
    onSuccess: () => {
      toast.success("Status event dipaksa.");
      setForceOpen(false);
      invalidate();
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal memaksa status.").message),
  });

  const [feeEvent, setFeeEvent] = useState<AdminEvent | null>(null);
  const [feeOpen, setFeeOpen] = useState(false);

  const saveFees = useMutation({
    mutationFn: ({ id, fees }: { id: string; fees: EventServiceFees }) =>
      setAdminEventServiceFees(id, fees),
    onSuccess: () => {
      toast.success("Fee platform event ini disimpan.");
      setFeeOpen(false);
      invalidate();
    },
    // Tanpa toast di sini: penolakannya 422 per field dan dirender inline di
    // dialognya. Toast di atas pesan yang sudah ada di layar menyuruh orang
    // mencari masalah kedua.
  });

  const events = query.data?.items ?? [];
  const meta = query.data?.meta;
  const busy = save.isPending || activate.isPending || release.isPending;

  return (
    <>
      <PageHeader
        title="Event"
        description="Semua event di seluruh organisasi. Atur fee platform, paksa status, atau pasang custom domain lalu aktifkan SSL-nya."
      />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <Input
          placeholder="Cari nama event, slug, atau domain…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="sm:max-w-xs"
        />
        <Select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="sm:max-w-[200px]"
        >
          <option value="">Semua status</option>
          {Object.entries(EVENT_STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <Select
          value={domain}
          onChange={(e) => {
            setDomain(e.target.value);
            setPage(1);
          }}
          className="sm:max-w-[220px]"
        >
          <option value="">Semua domain</option>
          <option value="active">{DOMAIN_BADGE.active.label}</option>
          <option value="pending">{DOMAIN_BADGE.pending.label}</option>
          <option value="failed">{DOMAIN_BADGE.failed.label}</option>
          <option value="none">{DOMAIN_BADGE.none.label}</option>
        </Select>
      </div>

      {query.isLoading ? (
        <div className="grid gap-3">
          {/* Setinggi baris ringkas, bukan baris berform: skeleton yang lebih
              tinggi dari isinya membuat daftar melompat ke atas saat datanya
              masuk. */}
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-[92px] rounded-xl" />
          ))}
        </div>
      ) : query.isError ? (
        <p className="text-sm text-destructive">
          Tidak bisa memuat event (butuh akses Super Admin &amp; API berjalan).
        </p>
      ) : events.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title="Tidak ada event"
          description="Coba ubah kata kunci pencarian atau filternya."
        />
      ) : (
        <>
          {/* `minmax(0, 1fr)`, bukan `grid gap-3` polos: lantai implisit sebuah
              track adalah min-content item terlebarnya, dan judul event yang
              `truncate` (= `whitespace-nowrap`) min-content-nya selebar seluruh
              teks. Satu nama panjang karena itu melebarkan track-nya, SETIAP
              kartu di kolom itu, lalu halamannya — dan `overflow-x-clip` di
              shell menyembunyikan hasilnya alih-alih memperbaikinya. Alasan
              yang sama dengan `*:min-w-0` di `CardContent`. */}
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
            {events.map((event) => (
              <EventDomainCard
                key={event.id}
                event={event}
                busy={busy}
                onSave={(value) => save.mutate({ id: event.id, value })}
                onActivate={() => activate.mutate(event.id)}
                onRelease={() =>
                  void confirm({
                    title: "Cabut domain ini?",
                    description: `${event.custom_domain} berhenti dilayani dan sertifikatnya dihapus.`,
                    consequences:
                      "Pengunjung yang membuka domain itu tidak akan sampai ke halaman event lagi. Mengaktifkannya lagi berarti menerbitkan sertifikat baru.",
                    confirmLabel: "Cabut domain",
                    tone: "danger",
                    icon: Link2Off,
                  }).then((ok) => ok && release.mutate(event.id))
                }
                onForceStatus={() => {
                  setForcingEvent(event);
                  setForceOpen(true);
                }}
                onEditFees={() => {
                  setFeeEvent(event);
                  saveFees.reset();
                  setFeeOpen(true);
                }}
              />
            ))}
          </div>

          {meta && meta.last_page > 1 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">
                Halaman {meta.page} dari {meta.last_page} · {meta.total} event
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={meta.page <= 1}
                >
                  Sebelumnya
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPage((p) => p + 1)}
                  disabled={meta.page >= meta.last_page}
                >
                  Berikutnya
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <EventServiceFeesDialog
        event={feeEvent}
        open={feeOpen}
        onOpenChange={setFeeOpen}
        pending={saveFees.isPending}
        error={saveFees.error}
        onSubmit={(fees) => feeEvent && saveFees.mutate({ id: feeEvent.id, fees })}
      />

      <ForceEventStatusDialog
        event={forcingEvent}
        open={forceOpen}
        onOpenChange={setForceOpen}
        pending={forceStatus.isPending}
        onSubmit={({ status, reason }) =>
          forcingEvent && forceStatus.mutate({ id: forcingEvent.id, status, reason })
        }
      />
    </>
  );
}

const shortDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("id-ID", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

/**
 * Satu baris event: identitas + badge keadaan di kiri, aksi di kanan, dan
 * domain di bawah **hanya saat ia punya sesuatu untuk dikatakan**.
 *
 * Itu yang terakhir adalah keseluruhan bentuk kartu ini. Versi sebelumnya
 * merender form domain penuh plus paragraf instruksi A record di **tiap** baris,
 * jadi dua puluh event berarti dua puluh input kosong dan dua puluh salinan
 * kalimat yang sama — dan empat event yang benar-benar punya domain terkubur di
 * antaranya. Sekarang baris tanpa domain ringkas satu-dua baris, dan tombol
 * "Pasang domain" yang membuka formnya; instruksi A record muncul hanya di form
 * yang sedang terbuka, karena di situlah ia dibutuhkan. Panggilan yang sama
 * dengan badge "Fee khusus" di bawah: yang dicetak hanya yang membedakan baris
 * ini dari bawaannya.
 */
function EventDomainCard({
  event,
  busy,
  onSave,
  onActivate,
  onRelease,
  onForceStatus,
  onEditFees,
}: {
  event: AdminEvent;
  busy: boolean;
  onSave: (value: string | null) => void;
  onActivate: () => void;
  onRelease: () => void;
  onForceStatus: () => void;
  onEditFees: () => void;
}) {
  const [value, setValue] = useState(event.custom_domain ?? "");
  // Form domain dibuka sendiri. Default-nya terbuka untuk baris yang SUDAH
  // punya domain: di sana ia bukan lagi kemungkinan, ia keadaan yang sedang
  // berjalan dan tombol aktivasi/cabutnya memang milik baris itu.
  const [editing, setEditing] = useState(false);
  const badge = DOMAIN_BADGE[event.domain_status];

  // Draf tidak bisa dipasangi domain: halamannya belum publik, jadi domainnya
  // akan resolve ke 404 — dan sertifikatnya membakar kuota untuk halaman yang
  // tidak bisa dibuka siapa pun. Cerminan guard di DomainService::assign().
  const isDraft = event.status === "draft";
  const dirty = value.trim() !== (event.custom_domain ?? "");
  const hasDomain = !!event.custom_domain;
  const domainOpen = editing || hasDomain;
  const dates = [shortDate(event.start_date), shortDate(event.end_date)]
    .filter(Boolean)
    .join(" – ");

  return (
    <Card className="flex flex-col gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate font-semibold">{event.name}</span>
            <Badge variant="neutral">
              {EVENT_STATUS_LABELS[event.status as EventStatus] ?? event.status}
            </Badge>
            {/* Badge domain cuma saat ada domainnya: "Tanpa domain" di tiap
                baris adalah keterangan tentang keadaan bawaan, derau yang
                menutupi baris yang benar-benar punya. */}
            {hasDomain && (
              <Badge variant={badge.variant}>
                {event.domain_status === "active" ? <ShieldCheck className="h-3 w-3" /> : null}
                {badge.label}
              </Badge>
            )}
            {/* Hanya saat ada override. Badge "ikut platform" di tiap baris
                adalah keterangan tentang keadaan bawaan — derau yang menutupi
                baris yang benar-benar beda, panggilan yang sama dengan tidak
                adanya `hide_when_zero` di strip Proof. */}
            {overriddenFeeCount(event) > 0 && (
              <Badge variant="warning">
                <Wallet className="h-3 w-3" />
                Fee khusus
              </Badge>
            )}
          </div>
          {/* Membungkus di ponsel, dipotong di layar lebar: di lebar 360px
              satu baris terpotong justru di bagian yang membedakan dua event
              satu organisasi (slug + tanggal).
              `wrap-anywhere`, **bukan** `break-words`: path org/event adalah
              satu token tanpa spasi, dan `overflow-wrap: break-word` tidak
              menurunkan min-content — jadi satu slug panjang melebarkan track
              grid-nya, tiap kartu di kolom itu, lalu halamannya. */}
          <p className="mt-1 text-sm wrap-anywhere text-muted-foreground sm:truncate">
            {event.organization?.name ?? "—"} · /{event.organization?.slug}/{event.slug}
            {dates && <> · {dates}</>}
          </p>
          {/* Domain aktif = tautan, di bawah identitasnya dan bukan di deretan
              aksi: ia keterangan keadaan, dan di antara tombol-tombol ia
              terbaca sebagai tombol keempat. */}
          {event.domain_status === "active" && event.custom_domain && (
            <a
              href={`https://${event.custom_domain}`}
              target="_blank"
              rel="noreferrer"
              className="mt-1.5 inline-flex max-w-full items-center gap-1.5 text-sm font-medium text-[var(--brand-600)] hover:underline"
            >
              <Globe className="h-4 w-4 shrink-0" />
              <span className="truncate">{event.custom_domain}</span>
            </a>
          )}
        </div>

        {/* `w-full` di ponsel bukan kosmetik: `shrink-0` membuat tiga tombol
            ini menuntut lebar max-content-nya (~400px), dan sisi kiri yang
            `flex-1 min-w-0` tidak pernah memicu baris baru — jadi kartunya
            melebihi layar dan `overflow-x-clip` di shell memotongnya alih-alih
            menampilkannya. Satu baris penuh sendiri yang memaksa wrap-nya. */}
        <div className="flex w-full flex-wrap items-center gap-1 sm:w-auto sm:shrink-0 sm:justify-end">
          {!domainOpen && !isDraft && (
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              <Globe className="h-4 w-4" />
              Pasang domain
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onEditFees}>
            <Wallet className="h-4 w-4" />
            Fee platform
          </Button>
          <Button size="sm" variant="ghost" onClick={onForceStatus}>
            <ShieldAlert className="h-4 w-4" />
            Paksa status
          </Button>
        </div>
      </div>

      {domainOpen && (
        <div className="grid gap-2 rounded-(--r-md) border border-border p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              placeholder="eventa.id"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              disabled={isDraft || busy}
              className="sm:max-w-xs"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={isDraft || busy || !dirty}
                onClick={() => onSave(value.trim() || null)}
              >
                Simpan domain
              </Button>
              {hasDomain && event.domain_status !== "active" && (
                <Button size="sm" disabled={busy || dirty} onClick={onActivate}>
                  Aktifkan &amp; terbitkan SSL
                </Button>
              )}
              {hasDomain && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={onRelease}>
                  <Link2Off className="h-4 w-4" />
                  Cabut
                </Button>
              )}
              {/* Hanya untuk form yang dibuka sendiri: baris yang sudah punya
                  domain tidak bisa "membatalkan" keadaannya. */}
              {!hasDomain && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setValue("");
                    setEditing(false);
                  }}
                >
                  Batal
                </Button>
              )}
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            Arahkan A record domain ke IP VPS flotech, lalu tekan Aktifkan.
            Aktivasi yang gagal karena DNS belum propagasi akan dicoba ulang
            otomatis.
          </p>
        </div>
      )}

      {/* Draf dikatakan hanya sekali, dan tanpa form di atasnya — menawarkan
          input yang ditolak servernya adalah ajakan yang cuma bisa 422. */}
      {isDraft && (
        <p className="text-sm text-muted-foreground">
          Event masih draf. Publikasikan dulu sebelum memasang domain.
        </p>
      )}

      {/* Pesan certbot/DNS apa adanya — satu-satunya petunjuk kenapa gagal. */}
      {event.domain_error && (
        <p className="flex items-start gap-2 rounded-lg bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] p-3 text-sm text-[var(--danger)]">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="break-words">{event.domain_error}</span>
        </p>
      )}
    </Card>
  );
}
