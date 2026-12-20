"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Ticket, Trophy, ArrowUpRight, ScanLine, ArrowRight, QrCode } from "lucide-react";
import { toast } from "sonner";

import { getEvents } from "@/lib/api/events";
import { downloadTicketPoster } from "@/lib/api/tickets";
import { parseApiError } from "@/lib/api/errors";
import { isTicketingEnabled } from "@/lib/plan";
import { sellsTickets } from "@/lib/event-kind";
import { useActiveOrg } from "@/lib/hooks/use-active-org";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { EventStatusBadge } from "@/components/shared/status-badge";
import { useCatalog } from "@/lib/hooks/use-catalog";

export default function TicketsOverviewPage() {
  const { sportLabel, sportColor } = useCatalog();
  const { org, orgId, isLoading: orgLoading } = useActiveOrg();
  // Which event's poster is rendering, so only that row's button spins.
  const [printing, setPrinting] = useState<string | null>(null);

  async function printPoster(eventId: string) {
    if (!orgId) return;
    setPrinting(eventId);
    try {
      await downloadTicketPoster(orgId, eventId);
    } catch (err) {
      // The server's own sentence, not a generic one: the refusal that matters
      // here says the event is still a draft, which is the one thing the
      // organizer can act on.
      toast.error(parseApiError(err).message);
    } finally {
      setPrinting(null);
    }
  }

  const eventsQuery = useQuery({
    queryKey: ["events", orgId],
    queryFn: () => getEvents(orgId!),
    enabled: !!orgId,
  });

  if (orgLoading) {
    return (
      <div>
        <PageHeader title="Tiket" description="Kelola penjualan tiket tiap event." />
        <div className="grid gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[80px] w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  // Races are left out entirely rather than listed with a disabled row: this
  // page is a picker, and a fun run sells no spectator ticket at all — there is
  // no gate to close on a road, and its runners carry a QR of their own. The
  // plan note on each row below is a different kind of refusal, one an upgrade
  // can answer; this one it cannot, so the row would be a dead end.
  //
  // Asked through `sellsTickets()` rather than `!isRaceEvent()`, which is what
  // this read until there was a third kind of event. The two agree here — an
  // Acara Umum belongs on this page, and the negation would have kept it — but
  // only by luck: it is the same spelling that put Jadwal and Klasemen on an
  // event with no fixtures, and the next value will not be so kind.
  //
  // Filtered here and not in `getEvents()` — that call feeds the event list,
  // the certificate picker and more, each of which decides for itself.
  const events = eventsQuery.data?.filter(sellsTickets);

  return (
    <div>
      <PageHeader
        title="Tiket"
        description="Pilih event untuk mengelola kategori tiket, penjualan, dan check-in."
      />

      {eventsQuery.isLoading && (
        <div className="grid gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[80px] w-full rounded-xl" />
          ))}
        </div>
      )}

      {/* Two empty states, because the filter above makes "nothing here" mean
          two things. An organizer whose only events are fun runs does have
          events, and telling them to create one would send them to buy a plan
          credit for a page that would still be empty. */}
      {events?.length === 0 && (
        <EmptyState
          icon={Trophy}
          title={
            eventsQuery.data?.length
              ? "Belum ada event yang menjual tiket"
              : "Belum ada event"
          }
          description={
            eventsQuery.data?.length
              ? "Event lombamu tidak menjual tiket penonton. Pesertanya mendaftar lewat halaman Peserta Lomba dan sudah membawa QR-nya sendiri."
              : "Buat event dulu, lalu siapkan kategori tiketnya."
          }
          action={
            <Button asChild>
              <Link
                href={
                  eventsQuery.data?.length
                    ? "/organizer/events"
                    : "/organizer/events/new"
                }
              >
                {eventsQuery.data?.length ? "Daftar event" : "Buat Event"}
              </Link>
            </Button>
          }
        />
      )}

      {/* grid-cols-1, bukan `grid` polos: kolom implisit itu ber-ukuran `auto`,
          yang minimumnya min-content. `truncate` di nama event memasang
          white-space: nowrap, jadi min-content-nya = seluruh nama dan ukuran itu
          merambat naik jadi lebar track — kartunya melebar melewati viewport
          walau isinya sudah min-w-0. Tailwind grid-cols-1 = minmax(0, 1fr). */}
      <div className="grid grid-cols-1 gap-3">
        {/* Ticketing is an entitlement of the *event*, not of the organization:
            one event can be on Starter and the next on Professional. A
            whole-page empty state would have to lie about one of them. */}
        {events?.map((ev) => {
          const color = sportColor(ev.sport_type);
          const ticketing = isTicketingEnabled(ev);
          return (
            <Card key={ev.id} className="flex min-w-0 flex-wrap items-center justify-between gap-4 p-4">
              <div className="flex min-w-0 items-center gap-4">
                <span
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-xl"
                  style={{ background: `color-mix(in srgb, ${color} 14%, transparent)`, color }}
                >
                  <Ticket className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {/* min-w-0: `truncate` alone cannot shrink a flex item —
                        its automatic minimum size is the full nowrap text, so a
                        long event name pushes past the card instead of
                        ellipsing. Sama seperti kartu di /organizer/events. */}
                    <span
                      className="min-w-0 truncate font-semibold"
                      style={{ fontFamily: "var(--font-display)" }}
                      title={ev.name}
                    >
                      {ev.name}
                    </span>
                    <EventStatusBadge status={ev.status} />
                  </div>
                  <div className="mt-1 truncate text-sm text-muted-foreground">
                    {sportLabel(ev.sport_type)}
                    {!ticketing && " · paket event ini tanpa tiket"}
                  </div>
                </div>
              </div>
              {/* Full width dulu supaya kedua tombol turun ke barisnya sendiri
                  di HP, bukan melebarkan kartu melewati viewport. */}
              <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                {ticketing ? (
                  <>
                    {/* Poster QR untuk ditempel di loket. Event draf dimatikan di
                        sini, bukan cuma ditolak server: halaman publiknya 404
                        (ResolvesPublicEvent), jadi QR-nya mati begitu keluar dari
                        printer — dan poster adalah satu-satunya artefak di sini
                        yang tidak bisa dikoreksi setelah tertempel. Guard-nya
                        tetap ada di server karena event bisa kembali ke draf
                        setelah halaman ini dirender. */}
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1 sm:flex-none"
                      onClick={() => printPoster(ev.id)}
                      disabled={!orgId || ev.status === "draft" || printing === ev.id}
                      title={
                        ev.status === "draft"
                          ? "Terbitkan event dulu, karena halaman pembeliannya belum bisa dibuka."
                          : undefined
                      }
                    >
                      <QrCode className="h-4 w-4" />
                      Cetak QR
                    </Button>
                    <Button asChild size="sm" variant="outline" className="flex-1 sm:flex-none">
                      <Link href={`/organizer/events/${ev.id}/scan`}>
                        <ScanLine className="h-4 w-4" />
                        Scan
                      </Link>
                    </Button>
                    <Button asChild size="sm" className="flex-1 sm:flex-none">
                      <Link href={`/organizer/events/${ev.id}/tickets`}>
                        Kelola tiket
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="outline" disabled className="flex-1 sm:flex-none">
                    Tiket tidak tersedia
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
