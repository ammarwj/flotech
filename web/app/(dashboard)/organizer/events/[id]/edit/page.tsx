"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, Eye } from "lucide-react";
import { toast } from "sonner";

import {
  getEvent,
  updateEvent,
  updateEventStatus,
  deleteEvent,
  type EventInput,
} from "@/lib/api/events";
import { parseApiError, type FieldErrors } from "@/lib/api/errors";
import { EVENT_STATUS_LABELS } from "@/lib/labels";
import { useActiveOrg } from "@/lib/hooks/use-active-org";
import { EventForm } from "@/components/event/event-form";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { EventStatusPanel } from "@/components/event/event-status-panel";
import { EventPlanPanel } from "@/components/event/event-plan-panel";
import { RaceSetupPanel } from "@/components/event/race-setup-panel";
import { eventKind } from "@/lib/event-kind";
import { isRaceEvent } from "@/lib/race";
import { useConfirm } from "@/components/shared/confirm-provider";
import { isOrgMember } from "@/lib/event-operator-permissions";
import type { EventStatus } from "@/types/api";

/** Per-status confirmation copy; the API sends its own message, this is the UI's. */
const STATUS_TOASTS: Partial<Record<EventStatus, string>> = {
  open: "Event dipublikasikan",
  registration_closed: "Pendaftaran ditutup",
  ongoing: "Event ditandai sedang berlangsung",
  finished: "Event diselesaikan",
  cancelled: "Event dibatalkan",
};

export default function EditEventPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const params = useParams<{ id: string }>();
  const eventId = params.id;
  const { org, orgId } = useActiveOrg();
  const confirm = useConfirm();
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const eventQuery = useQuery({
    queryKey: ["event", orgId, eventId],
    queryFn: () => getEvent(orgId!, eventId),
    enabled: !!orgId,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["event", orgId, eventId] });

  const update = useMutation({
    mutationFn: (values: EventInput) => updateEvent(orgId!, eventId, values),
    onSuccess: () => {
      toast.success("Perubahan tersimpan");
      refresh();
    },
    onError: (err) => {
      const parsed = parseApiError(err, "Gagal menyimpan perubahan.");
      setFieldErrors(parsed.fieldErrors);
      // The banner stays even when fields carry the detail: a refusal on a
      // field scrolled out of view — or on a category's bracket config, which
      // has no top-level input to bind to — would otherwise be a submit that
      // does nothing at all.
      toast.error(parsed.message);
    },
  });

  const changeStatus = useMutation({
    mutationFn: (status: EventStatus) => updateEventStatus(orgId!, eventId, status),
    // Reactivating lands on an ordinary status, so it is only recognisable from
    // where the event stood before the move — which is gone by onSuccess.
    onMutate: () => ({ reactivating: eventQuery.data?.status === "cancelled" }),
    onSuccess: (updated, _status, ctx) => {
      const reactivated = ctx?.reactivating ?? false;
      toast.success(
        reactivated ? "Event diaktifkan kembali" : (STATUS_TOASTS[updated.status] ?? "Status event diperbarui"),
        {
          description: reactivated
            ? `Status kembali ke ${EVENT_STATUS_LABELS[updated.status]}.`
            : updated.status === "open"
              ? "Halaman event tayang dan pendaftaran tim terbuka."
              : updated.status === "finished"
                ? "Saldo dari event ini bebas dari batas minimal penarikan."
                : undefined,
        }
      );
      refresh();
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal mengubah status event.").message),
  });

  const remove = useMutation({
    mutationFn: () => deleteEvent(orgId!, eventId),
    onSuccess: () => {
      toast.success("Event dihapus");
      router.push("/organizer/events");
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal menghapus event.").message),
  });

  if (eventQuery.isLoading) {
    return (
      <div>
        <PageHeader title="Memuat…" />
        <div className="grid max-w-2xl gap-5">
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (eventQuery.isError || !eventQuery.data)
    return (
      <div>
        <PageHeader title="Event tidak ditemukan" />
        <p className="text-sm text-[var(--danger)]">Event yang kamu cari tidak tersedia.</p>
      </div>
    );

  const ev = eventQuery.data;

  /**
   * A fun run holds no fixtures and sells no spectator tickets, and an Acara Umum
   * has neither fixtures nor entrants, so some of the
   * destinations below lead to pages that can never fill. Resolved once here so
   * the header and the form cannot disagree about it.
   *
   * Hiding a button is only half the job — every route still answers its own
   * URL, so each of those pages carries its own `EventKindGuard`. The precedent
   * is `/[orgSlug]/[eventSlug]/register`, where hiding the CTA left the URL open
   * to old tabs and the form 422'd on submit instead of saying so up front.
   */
  const isRace = isRaceEvent(ev);
  /**
   * Whether this event holds a competition at all.
   *
   * Beside `isRace` rather than replacing it, because the two questions here are
   * genuinely different: `isRace` decides whether to hand the form a
   * `RaceSetupPanel` (which only a fun run has), while this decides whether a
   * sentence about competition categories is true. An Acara Umum answers no to
   * both, and reading one as the negation of the other would have told somebody
   * deleting a ticketed event that "0 kategori kompetisi" goes with it.
   */
  const isCompetition = eventKind(ev) === "competition";

  /**
   * Only a draft that nobody has touched may be deleted; the server refuses the
   * rest with a 422. Mirrored here so the button is absent rather than present
   * and rejected — the reactive 422 is still the net, but a destructive control
   * that cannot work should not be offered.
   *
   * `teams_count` is the one signal the payload carries. It is deliberately not
   * the whole test the server runs (that also weighs ticket orders and issued
   * certificates); a draft holding either is unusual enough that the 422 can
   * carry it.
   */
  const deletable = ev.status === "draft" && (ev.teams_count ?? 0) === 0;

  // The dialog names what actually goes with it rather than asking "yakin?" —
  // and, for a draft, that the plan comes back, which is the whole reason
  // deleting one is allowed at all.
  const confirmDelete = async () => {
    const ok = await confirm({
      title: "Hapus event ini?",
      description: `"${ev.name}" masih draf dan belum pernah dipublikasikan, jadi bisa dihapus permanen.`,
      tone: "danger",
      icon: Trash2,
      confirmLabel: "Hapus event",
      consequences: (
        <ul className="grid gap-1">
          {/* `categories` only holds competition categories, so the line would
              read "0 kategori kompetisi" over an event whose categories are
              real — in `race_categories` for a fun run, `ticket_categories` for
              an Acara Umum — and about to go with it. Named without a count
              rather than fetching one: this is a draft nobody has entered, and
              the number that matters is the credit below. */}
          <li>
            {isRace
              ? "Kategori lomba & periode harganya"
              : !isCompetition
                ? "Kategori tiket & penjualannya"
                : `${ev.categories.length} kategori kompetisi`}
          </li>
          <li>Foto galeri &amp; sponsor</li>
          <li className="text-[var(--success)]">
            Paketnya kembali jadi kredit dan bisa dipakai untuk event lain
          </li>
        </ul>
      ),
    });
    if (ok) remove.mutate();
  };

  return (
    <div>
      {/* No cross-links here any more: every one of them is a pill in the
          EventMenu the layout renders above this, filtered by the same
          permissions these conditions used to spell out one by one. What is
          left is what the menu cannot hold — the public page, which is not a
          dashboard route, and deleting, which is not a destination. */}
      <PageHeader
        title="Pengaturan"
        description="Detail, jadwal pendaftaran, dan kategori yang dijual."
        actions={
          <>
            {ev.status !== "draft" && org?.slug && (
              <Button asChild variant="outline">
                <a href={`/${org.slug}/${ev.slug}`} target="_blank" rel="noopener noreferrer">
                  <Eye className="h-4 w-4" />
                  Lihat halaman event
                </a>
              </Button>
            )}
            {deletable && isOrgMember(ev.viewer_permissions) && (
              <Button
                variant="destructive"
                onClick={() => void confirmDelete()}
                disabled={remove.isPending}
              >
                <Trash2 className="h-4 w-4" />
                Hapus
              </Button>
            )}
          </>
        }
      />

      {/* All three gated together, and on `isOrgMember` rather than on a
          category: status transitions and the event form sit on plain `tenant`
          routes, and the plan panel reads `plan-orders` (`org.admin`) *as it
          loads*. This page is org-only in EVENT_NAV so no operator is offered
          it, but an old bookmark or a pasted URL still lands here — and before
          this, that landing failed before they touched anything. What stays is
          the part that is theirs to read: the name and status above, plus the
          public link. */}
      {isOrgMember(ev.viewer_permissions) && (
        <>
          <EventStatusPanel
            event={ev}
            pending={changeStatus.isPending}
            onChange={(status) => changeStatus.mutate(status)}
          />

          {orgId && <EventPlanPanel orgId={orgId} event={ev} />}
        </>
      )}

      {isOrgMember(ev.viewer_permissions) && (
      <EventForm
        initial={ev}
        submitLabel="Simpan perubahan"
        pending={update.isPending}
        fieldErrors={fieldErrors}
        cancelHref="/organizer/events"
        /* Handed to the form rather than rendered above it, so it lands in the
           slot the competition category editor occupies — after Detail Event.
           Above the form it sat over the event's own name and dates, which
           reads backwards: an event is named before anybody decides what it
           sells. The panel writes straight to saved rows and the form holds an
           unsubmitted draft, hence a slot rather than a section inside it. */
        raceSetup={
          isRace && orgId ? (
            <RaceSetupPanel orgId={orgId} eventId={eventId} />
          ) : undefined
        }
        onSubmit={(values) => {
          setFieldErrors({});
          update.mutate(values);
        }}
      />
      )}

      {/* The one thing this page can say to an operator who arrived by URL.
          `RaceSetupPanel` above is registration-gated and would work for some
          of them, but it lives in a slot inside the form that is now gone —
          and its own tab (Pendaftaran) is where they were headed anyway. */}
      {!isOrgMember(ev.viewer_permissions) && (
        <Card className="p-6 text-sm text-muted-foreground">
          Pengaturan event hanya bisa diubah oleh pemilik atau admin organisasi. Bagian yang bisa
          kamu kerjakan ada di menu di atas.
        </Card>
      )}
    </div>
  );
}
