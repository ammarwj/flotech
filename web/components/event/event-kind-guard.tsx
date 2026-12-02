"use client";

import Link from "next/link";
import { CalendarClock, Flag, Ticket } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { eventKind, type EventKind } from "@/lib/event-kind";
import type { SportEvent } from "@/types/api";

/**
 * What a page renders when its event turns out to be the wrong kind.
 *
 * Hiding the row in `EVENT_NAV` is only half the job: every route still answers
 * its own URL, and an organizer arriving from an old tab or a bookmark would
 * otherwise meet a page querying fixtures that cannot exist. The precedent is
 * `/[orgSlug]/[eventSlug]/register`, where hiding the CTA left the URL open and
 * the form 422'd on submit instead of saying so up front.
 *
 * A component rather than a redirect, deliberately: a redirect would bounce
 * somebody who typed the URL on purpose without ever telling them why, and this
 * is the one screen that can explain which page they actually want.
 *
 * This replaced `RaceRouteGuard`, whose `requires: "competition" | "race"` was a
 * two-sided question — and the two sides stopped covering the possibilities the
 * moment a third kind of event existed. `requires="competition"` meant *both*
 * "needs fixtures" and "needs a ticket gate", so an Acara Umum would have been
 * refused at the ticket pages that are its entire purpose, or admitted to Jadwal
 * if that conflation were loosened. `allow` takes the same `EventKind[]` an
 * `EVENT_NAV` row carries, so the menu and the guard read one list.
 */
export function EventKindGuard({
  event,
  eventId,
  /** The kinds of event this page is for — the same list as its `EVENT_NAV` row. */
  allow,
  children,
}: {
  event: SportEvent | null | undefined;
  eventId: string;
  allow: EventKind[];
  children: React.ReactNode;
}) {
  // Nothing is said until the event is loaded. `hasFixtures()` answers true for
  // an unloaded event for exactly this reason — flashing a refusal over a page
  // that is about to render fine is worse than a moment of skeleton.
  if (!event) return <>{children}</>;

  const kind = eventKind(event);
  if (kind === null || allow.includes(kind)) return <>{children}</>;

  // Keyed on what this event IS, not on what the page wanted. A refusal has to
  // name a page that exists *for this event*, and the old two-sided version
  // could only offer the other rail — which for an Acara Umum would have been a
  // team list it does not have either. Each arm points somewhere this kind of
  // event genuinely has.
  if (kind === "race") {
    return (
      <EmptyState
        icon={Flag}
        title="Halaman ini bukan untuk lomba"
        description="Event ini adalah lomba tanpa pertandingan — tidak ada jadwal, klasemen, bracket, atau tiket penonton. Pelarinya sudah membawa QR sendiri, dipindai di halaman Pengambilan Race Pack. Daftar pendaftarnya ada di halaman Pendaftaran; kategori dan periode harganya diatur di halaman Pengaturan."
        action={
          <Button asChild>
            <Link href={`/organizer/events/${eventId}/race`}>Ke Pendaftaran</Link>
          </Button>
        }
      />
    );
  }

  if (kind === "general") {
    return (
      <EmptyState
        icon={Ticket}
        title="Event ini hanya menjual tiket"
        description="Acara Umum tidak punya pertandingan maupun pendaftaran peserta — tidak ada jadwal, klasemen, bracket, atau formulir pendaftaran. Yang dijual tiket penonton, dan QR-nya dipindai di halaman Scan Tiket."
        action={
          <Button asChild>
            <Link href={`/organizer/events/${eventId}/tickets`}>Ke Tiket</Link>
          </Button>
        }
      />
    );
  }

  return (
    <EmptyState
      icon={CalendarClock}
      title="Event ini bukan lomba"
      description="Halaman ini hanya untuk cabang tanpa pertandingan. Peserta event ini mendaftar sebagai tim — kelola mereka di halaman Pendaftaran."
      action={
        <Button asChild>
          <Link href={`/organizer/events/${eventId}/registrations`}>Ke Pendaftaran</Link>
        </Button>
      }
    />
  );
}
