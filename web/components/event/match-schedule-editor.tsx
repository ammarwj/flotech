"use client";

import { useState } from "react";
import { Check, Radio } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { updateMatchSchedule } from "@/lib/api/matches";
import { parseApiError } from "@/lib/api/errors";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { watchLabel } from "@/lib/stream";
import { fromEventInput, toEventInput, tzLabel } from "@/lib/match-dates";
import { useEventTimezone } from "./event-timezone";
import { CourtSelect } from "./court-select";
import type { Match } from "@/types/api";

/**
 * Inline editor for a fixture's kickoff time, venue, public note and stream
 * link (result untouched).
 *
 * The note and the link ride along with the schedule rather than getting a save
 * of their own: all four are "when, where, and what to say about it", and one
 * dirty-check means an organizer who moves the match to court 2, explains why,
 * and swaps the channel it is streamed on saves once.
 */
export function MatchScheduleEditor({
  orgId,
  eventId,
  match,
  courts,
}: {
  orgId: string;
  eventId: string;
  match: Match;
  /** Named courts to pick from; empty falls back to a free-text field. */
  courts: string[];
}) {
  const qc = useQueryClient();
  const tz = useEventTimezone();
  const [when, setWhen] = useState(() => toEventInput(match.scheduled_at, tz));
  const [venue, setVenue] = useState(match.venue ?? "");
  const [notes, setNotes] = useState(match.notes ?? "");
  const [stream, setStream] = useState(match.stream_url ?? "");
  const [streamError, setStreamError] = useState<string | undefined>();

  const save = useMutation({
    mutationFn: () =>
      updateMatchSchedule(orgId, match.id, {
        // What the organizer typed is the venue's wall clock, not their own —
        // an organizer in Jakarta scheduling a Jayapura match means 15:00 WIT.
        scheduled_at: fromEventInput(when, tz),
        venue: venue.trim() || null,
        // Trimmed to null like the venue beside it: whitespace stored as a note
        // reads as "filled" to every public surface, which would render an
        // empty strip under the team names.
        notes: notes.trim() || null,
        // Trimmed to null for the same reason, and that is also what clears a
        // link: emptying the box is how a stream that has ended gets taken off
        // the public card.
        stream_url: stream.trim() || null,
      }),
    onSuccess: () => {
      toast.success("Jadwal diperbarui");
      qc.invalidateQueries({ queryKey: ["matches", orgId, eventId] });
      setStreamError(undefined);
    },
    onError: (err) => {
      const { message, fieldErrors } = parseApiError(err, "Gagal menyimpan jadwal.");
      // Inline, not only a toast: this is the one field here that can be
      // refused, and a rejection on the link rendered as a banner leaves the
      // box that caused it unmarked. The toast stays beside it — the editor
      // sits inside a long schedule, and the field can be off screen.
      setStreamError(fieldErrors.stream_url);
      toast.error(message);
    },
  });

  const dirty =
    when !== toEventInput(match.scheduled_at, tz) ||
    venue !== (match.venue ?? "") ||
    notes !== (match.notes ?? "") ||
    stream !== (match.stream_url ?? "");

  return (
    // A column, because the note is a sentence: left in the same flex row as the
    // time and the court it would either squash them or wrap into a line nobody
    // can tell the start of.
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {/* The zone sits beside the field, not inside it: datetime-local draws a
            native picker icon at its right edge (steppers on Safari), which no
            amount of padding reliably clears. Kept in one flex box so the label
            never wraps away from the input it describes. */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* No decorative leading icon here: datetime-local already draws its
              own picker button, and a lucide one beside it reads as two
              calendars. Matches ticket-category-form and
              schedule-settings-dialog. */}
          <Input
            type="datetime-local"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            className="h-9 w-[13rem]"
            aria-label={`Tanggal & jam pertandingan (${tzLabel(tz)})`}
          />
          <span className="text-[11px] font-semibold text-muted-foreground">{tzLabel(tz)}</span>
        </div>
        <div className="min-w-[10rem] flex-1">
          <CourtSelect
            value={venue || null}
            onChange={(v) => setVenue(v ?? "")}
            courts={courts}
            className="h-9"
            placeholder="Lokasi / lapangan (opsional)"
            ariaLabel="Lokasi pertandingan"
          />
        </div>
      </div>
      {/* "untuk publik" in the placeholder, not a tooltip: this is the one moment
          the organizer decides what to type, and the note's whole point is that
          visitors read it. */}
      <Textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={2}
        maxLength={500}
        className="min-h-0 text-sm"
        placeholder="Catatan untuk publik (opsional) — mis. laga dipindah ke lapangan 2"
        aria-label="Catatan pertandingan (tampil di halaman publik)"
      />
      {/* Per fixture, beside the court it is played on: a tournament runs four
          of them at once and each has its own channel. Below the note rather
          than up in the time row — a URL is as long as a sentence, and in that
          wrapping row it would push the time and the court onto lines of their
          own. */}
      <div className="grid gap-1">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Input
            type="url"
            inputMode="url"
            value={stream}
            onChange={(e) => {
              setStream(e.target.value);
              // Cleared as soon as the box is touched: a message about the
              // value that was refused is wrong about the value being typed.
              if (streamError) setStreamError(undefined);
            }}
            maxLength={2048}
            aria-invalid={!!streamError}
            className="h-9"
            placeholder="Link siaran langsung (opsional) — https://youtube.com/live/…"
            aria-label="Link siaran langsung (tampil di halaman publik)"
          />
          {/* Only once there is something to open, and only when it is already
              saved: a link still being typed is not one the organizer can
              check, and offering it would open whatever half of a URL is in
              the box. */}
          {match.stream_url && stream === match.stream_url && (
            <a
              href={match.stream_url}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 rounded-md border border-border px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {watchLabel()}
            </a>
          )}
        </div>
        <FieldError message={streamError} />
      </div>
      {dirty && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={() => save.mutate()} disabled={save.isPending}>
            <Check className="h-4 w-4" />
            {save.isPending ? "…" : "Simpan jadwal"}
          </Button>
        </div>
      )}
    </div>
  );
}
