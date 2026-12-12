"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Megaphone,
  Send,
  Users,
  MailWarning,
  CheckCircle2,
  ChevronRight,
  Clock,
} from "lucide-react";
import { toast } from "sonner";

import {
  getBroadcasts,
  previewBroadcast,
  sendBroadcast,
  type BroadcastIndex,
} from "@/lib/api/broadcasts";
import { parseApiError, type FieldErrors } from "@/lib/api/errors";
import { useActiveOrg } from "@/lib/hooks/use-active-org";
import { useConfirm } from "@/components/shared/confirm-provider";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { PlanFeatureNotice } from "@/components/event/plan-feature-notice";
import { BroadcastRecipientsDialog } from "@/components/event/broadcast-recipients-dialog";
import { RichTextEditor } from "@/components/shared/rich-text-editor";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FieldError } from "@/components/ui/field-error";
import { Badge } from "@/components/ui/badge";
import type { BroadcastAudience, EventBroadcast } from "@/types/api";

/** The fields that print their own message; everything else goes to the catch-all. */
const BOUND_FIELDS = ["subject", "body", "audiences"];

/**
 * How much of the log is shown before asking.
 *
 * The sidebar card sits beside the compose form, and a season's worth of
 * announcements pushes the form it belongs next to off the screen. The rows are
 * already in hand (the server sends up to 50), so this is a reveal rather than a
 * fetch: there is nothing to wait for and nothing to get wrong if the click
 * never comes.
 */
const HISTORY_STEP = 5;

/**
 * Whether the editor holds anything, mirroring the server's own test.
 *
 * An emptied editor posts `<p></p>`, so `body.trim() !== ""` answers yes to a
 * blank letter — and this page's send button opens a confirm dialog about
 * something that cannot be taken back, so meeting the refusal *after* confirming
 * is the one place a 422 is too late. The refusal itself stays on the server
 * (`EventBroadcastRequest::after()`), including the `<img>`/`<hr>` arm: a letter
 * that is one poster image is a letter.
 */
function hasContent(html: string): boolean {
  if (/<(img|hr)\b/i.test(html)) return true;

  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() !== "";
}

function groupOf(audiences: BroadcastAudience[]): [string, BroadcastAudience[]][] {
  const groups: Record<string, BroadcastAudience[]> = {};

  for (const audience of audiences) {
    (groups[audience.group] ??= []).push(audience);
  }

  return Object.entries(groups);
}

export default function BroadcastPage() {
  const params = useParams<{ id: string }>();
  const eventId = params.id;
  const { orgId } = useActiveOrg();
  const queryClient = useQueryClient();
  const confirm = useConfirm();

  const [selected, setSelected] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  /**
   * An inline image is still going up.
   *
   * Sending mid-upload would mail a letter whose `<img>` has no src yet — and
   * unlike a draft, there is no second chance to fix it. Same reason the blog
   * form holds its Save button.
   */
  const [uploading, setUploading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [shown, setShown] = useState(HISTORY_STEP);
  /** The broadcast whose recipient list is open, or null. One dialog for the list. */
  const [opened, setOpened] = useState<EventBroadcast | null>(null);

  // No `["event", …]` query here, unlike its neighbours: the plan answer this
  // page needs is already in the payload below, and the nav row is open to every
  // kind of event, so there is no EventKindGuard to feed either.
  const query = useQuery<BroadcastIndex>({
    queryKey: ["broadcasts", orgId, eventId],
    queryFn: () => getBroadcasts(orgId!, eventId),
    enabled: !!orgId,
  });

  const audiences = query.data?.audiences ?? [];
  const history = query.data?.items ?? [];
  const visible = history.slice(0, shown);
  const hidden = history.length - visible.length;
  // The server's own answer, not `isBroadcastEnabled(event)`: it is already in
  // this payload, and two readers of one rule is the bug this codebase keeps
  // naming. `undefined` while loading renders neither the form nor the notice.
  const enabled = query.data?.enabled;

  /**
   * The deduplicated head count, asked of the server.
   *
   * Never summed from the per-rail counts on screen: one buyer who also manages
   * a team is one letter, and the two numbers are deliberately different
   * questions. Keyed on the sorted selection so ticking the same boxes in a
   * different order hits the same cache entry.
   */
  const previewQuery = useQuery({
    queryKey: ["broadcast-preview", orgId, eventId, [...selected].sort().join(",")],
    queryFn: () => previewBroadcast(orgId!, eventId, selected),
    enabled: !!orgId && selected.length > 0 && enabled === true,
  });

  const recipients = previewQuery.data?.recipients ?? 0;
  const skipped = previewQuery.data?.skipped_no_email ?? 0;

  const send = useMutation({
    mutationFn: () => sendBroadcast(orgId!, eventId, { subject, body, audiences: selected }),
    onSuccess: (broadcast: EventBroadcast) => {
      toast.success(`Broadcast dikirim ke ${broadcast.recipients_total} penerima`);
      setSubject("");
      setBody("");
      setSelected([]);
      setFieldErrors({});
      void queryClient.invalidateQueries({ queryKey: ["broadcasts", orgId, eventId] });
    },
    onError: (err) => {
      const parsed = parseApiError(err, "Broadcast gagal dikirim.");
      setFieldErrors(parsed.fieldErrors);
      // Banner beside the inline messages: a refusal on a field scrolled off
      // screen is otherwise a submit that looks ignored.
      toast.error(parsed.message);
    },
  });

  const toggle = (key: string, on: boolean) => {
    setSelected((prev) => (on ? [...prev, key] : prev.filter((k) => k !== key)));
    // The audience changed, so any refusal about it is about a set that no
    // longer exists.
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.audiences;
      return next;
    });
  };

  const submit = async () => {
    const ok = await confirm({
      title: `Kirim ke ${recipients} penerima?`,
      description: `"${subject}" akan dikirim sekarang ke email mereka.`,
      consequences:
        "Email yang sudah terkirim tidak bisa ditarik kembali atau diedit." +
        (skipped > 0
          ? ` ${skipped} pendaftaran tanpa alamat email tidak ikut menerimanya.`
          : ""),
      confirmLabel: "Kirim sekarang",
      tone: "danger",
      icon: Send,
    });

    if (ok) send.mutate();
  };

  const catchAll = useMemo(
    () => Object.entries(fieldErrors).filter(([key]) => !BOUND_FIELDS.includes(key)),
    [fieldErrors]
  );

  const ready =
    selected.length > 0 &&
    subject.trim() !== "" &&
    hasContent(body) &&
    recipients > 0 &&
    !uploading;

  return (
    <div>
      <PageHeader
        title="Broadcast Email"
        description="Kirim pengumuman ke pembeli tiket, tim, atau peserta lomba event ini."
      />

      {enabled === false ? (
        <Card>
          <CardContent>
            <PlanFeatureNotice feature="Broadcast email peserta" />
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="grid gap-6 content-start">
            <Card>
              <CardHeader>
                <CardTitle>Penerima</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-5">
                {audiences.length === 0 && !query.isLoading ? (
                  <p className="text-sm text-muted-foreground">
                    Belum ada peserta yang bisa disurati di event ini.
                  </p>
                ) : (
                  groupOf(audiences).map(([group, rows]) => (
                    /* Grouped for the spacing, with no heading over it: every
                       label already names its own rail, so a heading would print
                       the same words directly above them. The blocks are what
                       keep the two money states of one rail readable as a pair. */
                    <div key={group} className="grid gap-2.5">
                      {rows.map((audience) => (
                        <label
                          key={audience.key}
                          htmlFor={audience.key}
                          className="flex cursor-pointer items-center gap-3 text-sm"
                        >
                          <Switch
                            id={audience.key}
                            checked={selected.includes(audience.key)}
                            onCheckedChange={(on) => toggle(audience.key, on)}
                          />
                          <span className="flex-1">{audience.label}</span>
                          <span className="text-sm tabular-nums text-muted-foreground">
                            {audience.count}
                          </span>
                          {/* Only where something is unreachable. A "0 dilewati"
                              badge on every other rail is noise that hides the
                              one row where it matters. */}
                          {audience.skipped > 0 && (
                            <Badge variant="outline" className="shrink-0">
                              {audience.skipped} tanpa email
                            </Badge>
                          )}
                        </label>
                      ))}
                    </div>
                  ))
                )}
                <FieldError message={fieldErrors.audiences} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Isi email</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-4">
                <div className="grid gap-1.5">
                  <Label htmlFor="subject" className="font-semibold">
                    Judul
                  </Label>
                  <Input
                    id="subject"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Technical meeting Sabtu 14 Desember"
                    maxLength={150}
                    aria-invalid={!!fieldErrors.subject}
                  />
                  <FieldError message={fieldErrors.subject} />
                </div>
                <div className="grid gap-1.5">
                  <Label className="font-semibold">Isi</Label>
                  {/* The same editor as Tentang Event and /admin/blog, not a
                      second one: its toolbar and HtmlSanitizer's allow-list are
                      a pair, and a second editor would be a second reader of
                      that list — drifting the first time a button is added to
                      one of them. `minHeight` is shorter than an article's: a
                      letter is a few paragraphs, and a page-tall box over one
                      reads as a broken layout. */}
                  <RichTextEditor
                    value={body}
                    onChange={setBody}
                    onBusyChange={setUploading}
                    imageFolder="broadcast"
                    minHeight={220}
                    placeholder="Technical meeting akan diadakan hari Sabtu pukul 09.00 di GOR…"
                  />
                  <p className="text-xs text-muted-foreground">
                    Bisa ditebalkan, dimiringkan, diberi tautan, daftar, dan gambar. Nama
                    penerima dan nama event ditambahkan otomatis.
                  </p>
                  <FieldError message={fieldErrors.body} />
                </div>

                {catchAll.length > 0 && (
                  <div className="grid gap-1">
                    {catchAll.map(([key, message]) => (
                      <FieldError key={key} message={message} />
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <Button onClick={submit} disabled={!ready || send.isPending}>
                    <Send className="h-4 w-4" />
                    {send.isPending ? "Mengirim…" : "Kirim broadcast"}
                  </Button>
                  {selected.length > 0 && (
                    <span className="text-sm text-muted-foreground">
                      {previewQuery.isFetching ? (
                        "Menghitung penerima…"
                      ) : (
                        <>
                          <strong className="text-foreground tabular-nums">{recipients}</strong>{" "}
                          penerima unik
                          {skipped > 0 && ` · ${skipped} tanpa email`}
                        </>
                      )}
                    </span>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="content-start">
            <CardHeader>
              <CardTitle>Riwayat</CardTitle>
            </CardHeader>
            <CardContent>
              {query.isSuccess && (query.data?.items.length ?? 0) === 0 ? (
                <EmptyState
                  icon={Megaphone}
                  title="Belum ada broadcast"
                  description="Email yang sudah dikirim akan tercatat di sini, lengkap dengan jumlah yang berhasil dan yang gagal."
                />
              ) : (
                <>
                  <ul className="grid gap-4">
                    {visible.map((item) => (
                      <li key={item.id} className="grid gap-1.5 border-b border-border pb-4 last:border-0 last:pb-0">
                        <p className="font-medium leading-snug">{item.subject}</p>
                        <p className="text-xs text-muted-foreground">
                          {item.audiences.map((a) => a.label).join(" · ")}
                        </p>
                        {/* Three counts, phrased here rather than by the server:
                            "selesai" and "412 dari 418 dengan 6 gagal" are
                            different things to whoever has to act on them. */}
                        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          {/* The head count is the way in to the list behind it:
                              a card that says "6 gagal" cannot say WHICH six,
                              and those six are the ones who need telling by
                              other means. A button rather than the whole row,
                              because the rest of the card is a statement.

                              And it has to LOOK like one at rest. Hover is not a
                              marker: it reaches nobody on a touch screen and
                              nobody who never happens to pass over it, so the
                              one control in this row would read as another grey
                              count. So it carries a border, brand text and a
                              chevron while the three statuses beside it stay
                              bare text — the same line this codebase draws for
                              the stream link on a match card: clickable gets
                              the brand colour, a statement of fact does not.

                              `text-primary`, not `var(--brand)`: that token does
                              not exist (the palette spells it `--brand-600`, and
                              dark mode moves to `--brand-500`), so naming it
                              directly would both miss and freeze the theme. */}
                          <button
                            type="button"
                            onClick={() => setOpened(item)}
                            className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 font-medium text-primary transition-colors hover:border-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                            aria-label={`Lihat ${item.recipients_total} penerima broadcast ${item.subject}`}
                          >
                            <Users className="h-3.5 w-3.5" />
                            {item.recipients_total} penerima
                            <ChevronRight className="h-3 w-3" />
                          </button>
                          <span className="inline-flex items-center gap-1 text-[var(--success)]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {item.sent_count}
                          </span>
                          {item.pending_count > 0 && (
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3.5 w-3.5" />
                              {item.pending_count} antre
                            </span>
                          )}
                          {item.failed_count > 0 && (
                            <span className="inline-flex items-center gap-1 text-[var(--danger)]">
                              <MailWarning className="h-3.5 w-3.5" />
                              {item.failed_count} gagal
                            </span>
                          )}
                        </p>
                      </li>
                    ))}
                  </ul>

                  {/* The remainder is named, not just "lihat lebih banyak": the
                      count is what tells an organizer whether it is worth the
                      click, and the server already sent these rows. */}
                  {hidden > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mt-4 w-full"
                      onClick={() => setShown((n) => n + HISTORY_STEP)}
                    >
                      Lihat {Math.min(hidden, HISTORY_STEP)} lainnya
                    </Button>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Keyed on the broadcast, so opening a second letter reseeds the dialog's
          page instead of landing on page four of the first. */}
      {opened && (
        <BroadcastRecipientsDialog
          key={opened.id}
          broadcast={opened}
          orgId={orgId!}
          eventId={eventId}
          open
          onOpenChange={(next) => !next && setOpened(null)}
        />
      )}
    </div>
  );
}
