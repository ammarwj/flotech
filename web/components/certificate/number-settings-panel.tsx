"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { getEvents, updateEvent } from "@/lib/api/events";
import { parseApiError, type FieldErrors } from "@/lib/api/errors";
import { eventKind } from "@/lib/event-kind";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/shared/empty-state";
import { CertificateNumberCard } from "@/components/event/certificate-number-card";
import { Hash } from "lucide-react";

/**
 * The "Pengaturan" tab on /organizer/certificates: how each event numbers the
 * certificates it issues.
 *
 * The setting belongs to ONE event, on a page that is otherwise org-wide — so
 * the event picker is not decoration, it is what stops "my certificates are
 * numbered like this" being read as a statement about all of them. It is also
 * why the heading and the save button both name the event.
 *
 * Its own writer rather than a prop drilled through the page: the card is used
 * in two places with different save semantics (the event form submits the whole
 * event; here one field is saved on its own), and the thing that differs is
 * exactly this component.
 */
export function CertificateNumberSettingsPanel({
  orgId,
}: {
  orgId?: string | null;
}) {
  const queryClient = useQueryClient();

  const [eventId, setEventId] = useState("");
  /**
   * What has been typed, tagged with the event it was typed for.
   *
   * Derived from the picked event rather than seeded by an effect: an effect
   * that writes the field on every change of the stored value also wipes the
   * draft the moment the save lands and the list refetches, and it renders one
   * frame with the previous event's format still in the box. Tagging the draft
   * means switching events falls back to that event's stored value with no
   * write at all.
   */
  const [draft, setDraft] = useState<{ eventId: string; format: string } | null>(
    null,
  );
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const eventsQuery = useQuery({
    queryKey: ["events", orgId],
    queryFn: () => getEvents(orgId!),
    enabled: !!orgId,
  });

  /**
   * Competition events only, the same gate the issue page's picker uses and
   * for the same reason: `CertificateService::recipients()` reads approved
   * teams and their active players, which neither a fun run nor an Acara Umum
   * has. A numbering format on one of those shapes numbers nothing can issue.
   */
  const events = eventsQuery.data?.filter((ev) => eventKind(ev) === "competition");
  const selected = events?.find((ev) => ev.id === eventId);

  /**
   * `?? ""` because null is how "inherit the platform default" is stored, and
   * the card reads "" as that same thing.
   */
  const stored = selected?.certificate_number_format ?? "";
  const format = draft?.eventId === eventId ? draft.format : stored;

  const pickEvent = (id: string) => {
    setEventId(id);
    setFieldErrors({});
  };

  const save = useMutation({
    mutationFn: () => {
      setFieldErrors({});
      // Only this field. `updateEvent` PATCHes, and the API touches nothing it
      // was not sent — so a page that knows about numbering cannot blank the
      // dates somebody set on the form.
      return updateEvent(orgId!, eventId, { certificate_number_format: format });
    },
    onSuccess: () => {
      // Hand the field back to the stored value. The list is what the field
      // falls back to, so a stale copy would show the old format again.
      setDraft(null);
      queryClient.invalidateQueries({ queryKey: ["events", orgId] });
      queryClient.invalidateQueries({ queryKey: ["event", orgId, eventId] });
      toast.success("Format nomor sertifikat disimpan.");
    },
    onError: (err) => {
      const parsed = parseApiError(err);
      setFieldErrors(parsed.fieldErrors);
      if (Object.keys(parsed.fieldErrors).length === 0) toast.error(parsed.message);
    },
  });

  if (eventsQuery.isLoading) return <Skeleton className="h-64 w-full rounded-xl" />;

  if (events?.length === 0) {
    return (
      <EmptyState
        icon={Hash}
        title="Belum ada event yang bisa menerbitkan sertifikat"
        description="Penomoran diatur per event, dan sertifikat hanya terbit untuk event kompetisi."
      />
    );
  }

  // Dirty against the stored value, not against "" — so Save is dead until
  // something really changed, and an organizer who opened the tab to look does
  // not leave a save behind them.
  const dirty = format.trim() !== stored;

  return (
    <div className="grid gap-5">
      <Card className="p-5">
        <Label htmlFor="settings-event" className="font-semibold">
          Event
        </Label>
        <Select
          id="settings-event"
          value={eventId}
          onChange={(e) => pickEvent(e.target.value)}
          className="mt-1.5"
        >
          <option value="">— pilih event —</option>
          {events?.map((ev) => (
            <option key={ev.id} value={ev.id}>
              {ev.name}
            </option>
          ))}
        </Select>
        <p className="mt-2 text-xs text-muted-foreground">
          {/* Said before anything is picked, not after a format is saved onto
              the wrong event: this page is org-wide everywhere else, so "per
              event" is the one thing about this tab that is easy to misread. */}
          Penomoran diatur per event — tiap event bisa punya bentuk nomornya
          sendiri.
        </p>
      </Card>

      {!eventId ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          Pilih event dulu untuk mengatur penomorannya.
        </p>
      ) : (
        <>
          <CertificateNumberCard
            orgId={orgId}
            eventId={eventId}
            value={format}
            onChange={(next) => setDraft({ eventId, format: next })}
            error={fieldErrors.certificate_number_format}
          />

          <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
            <p className="text-sm text-muted-foreground">
              Berlaku untuk sertifikat{" "}
              <b className="text-foreground">{selected?.name}</b> yang diterbitkan
              setelah ini. Nomor yang sudah terbit tidak berubah.
            </p>
            <Button onClick={() => save.mutate()} disabled={!dirty || save.isPending}>
              {save.isPending ? "Menyimpan…" : "Simpan format"}
            </Button>
          </Card>
        </>
      )}
    </div>
  );
}
