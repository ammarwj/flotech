"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Clock, Loader2, MailWarning, Users } from "lucide-react";

import { getBroadcastRecipients } from "@/lib/api/broadcasts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from "@/components/ui/dialog";
import type { EventBroadcast, EventBroadcastRecipient } from "@/types/api";

/** "30 Jul 2026, 01.03" — the shape every other dashboard queue prints. */
const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });

/**
 * Per-status presentation, spelled once.
 *
 * The three rows of this dialog are the same three numbers the card carries, so
 * the icon and the colour are looked up from the status rather than branched at
 * each use — a second spelling here is how a row ends up green next to the count
 * that calls it failed.
 */
const STATUS: Record<
  EventBroadcastRecipient["status"],
  { icon: typeof CheckCircle2; label: string; className: string }
> = {
  sent: { icon: CheckCircle2, label: "Terkirim", className: "text-[var(--success)]" },
  pending: { icon: Clock, label: "Antre", className: "text-muted-foreground" },
  failed: { icon: MailWarning, label: "Gagal", className: "text-[var(--danger)]" },
};

/**
 * Who one broadcast went to.
 *
 * One dialog for the whole list, keyed on the broadcast by its caller — the
 * `RaceEntryEditDialog` pattern. Mounting one per row to show at most one is
 * waste, and the `key` is what reseeds the page number so opening a second
 * letter does not land on page four of the first.
 *
 * The rows come from the server failures-first, and this component deliberately
 * does not re-sort them: the ordering is a statement about what the organizer
 * came here to find, and two spellings of it would drift.
 */
export function BroadcastRecipientsDialog({
  broadcast,
  orgId,
  eventId,
  open,
  onOpenChange,
}: {
  broadcast: EventBroadcast;
  orgId: string;
  eventId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ["broadcast-recipients", orgId, eventId, broadcast.id, page],
    queryFn: () => getBroadcastRecipients(orgId, eventId, broadcast.id, { page }),
    enabled: open && Boolean(orgId),
    // The rows move while the worker drains the queue, so a reopened dialog that
    // still says "antre" over letters already sent is stale in the one way this
    // screen is read for.
    staleTime: 0,
  });

  const items = query.data?.items ?? [];
  const meta = query.data?.meta;
  const progress = query.data?.progress;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader
          icon={Users}
          title="Penerima broadcast"
          description={broadcast.subject}
        />

        <DialogBody>
          {/* The same three counts as the card, read from the dialog's own
              response rather than from the row that opened it: the queue drains
              while this is open, and two sources would disagree on screen. */}
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Users className="h-4 w-4" />
              <strong className="text-foreground tabular-nums">
                {meta?.count ?? broadcast.recipients_total}
              </strong>{" "}
              penerima
            </span>
            <span className="inline-flex items-center gap-1.5 text-[var(--success)]">
              <CheckCircle2 className="h-4 w-4" />
              <span className="tabular-nums">{progress?.sent ?? broadcast.sent_count}</span>{" "}
              terkirim
            </span>
            {(progress?.pending ?? broadcast.pending_count) > 0 && (
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <Clock className="h-4 w-4" />
                <span className="tabular-nums">{progress?.pending ?? broadcast.pending_count}</span>{" "}
                antre
              </span>
            )}
            {(progress?.failed ?? broadcast.failed_count) > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[var(--danger)]">
                <MailWarning className="h-4 w-4" />
                <span className="tabular-nums">{progress?.failed ?? broadcast.failed_count}</span>{" "}
                gagal
              </span>
            )}
          </p>

          {broadcast.skipped_no_email > 0 && (
            // Said here as well as on the card, because this is the list an
            // organizer checks to answer "did everybody get it", and the answer
            // is no in a way no row on screen can show.
            <p className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              {broadcast.skipped_no_email} pendaftaran dilewati karena tidak punya alamat
              email. Entri yang dicatat panitia sendiri tidak menyimpan email, jadi tim itu
              perlu dihubungi lewat cara lain.
            </p>
          )}

          {query.isPending ? (
            <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Memuat penerima...
            </p>
          ) : query.isError ? (
            <p className="py-6 text-sm text-[var(--danger)]">
              Gagal memuat daftar penerima.
            </p>
          ) : (
            <ul className="grid gap-px overflow-hidden rounded-lg border border-border bg-border">
              {items.map((row) => {
                const tone = STATUS[row.status];
                const Icon = tone.icon;

                return (
                  <li
                    key={row.id}
                    className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 bg-card p-3"
                  >
                    <div className="min-w-0">
                      {row.name && (
                        <p className="truncate text-sm font-medium leading-snug">{row.name}</p>
                      )}
                      <p className="truncate text-xs text-muted-foreground">{row.email}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {row.audience_label}
                      </p>
                      {/* The reason, where there is one. This is the whole point
                          of the dialog for the rows that matter most. */}
                      {row.error && (
                        <p className="mt-1 text-xs text-[var(--danger)]">{row.error}</p>
                      )}
                    </div>
                    <div className={`shrink-0 text-right text-xs ${tone.className}`}>
                      <span className="inline-flex items-center gap-1">
                        <Icon className="h-3.5 w-3.5" />
                        {tone.label}
                      </span>
                      {row.sent_at && (
                        <p className="mt-0.5 text-muted-foreground">{fmtDateTime(row.sent_at)}</p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </DialogBody>

        {(meta?.last_page ?? 1) > 1 && (
          <DialogFooter className="justify-between">
            <span className="text-xs text-muted-foreground">
              Halaman {meta?.page} dari {meta?.last_page}
            </span>
            <span className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={(meta?.page ?? 1) <= 1 || query.isFetching}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Sebelumnya
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={(meta?.page ?? 1) >= (meta?.last_page ?? 1) || query.isFetching}
                onClick={() => setPage((p) => p + 1)}
              >
                Berikutnya
              </Button>
            </span>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
