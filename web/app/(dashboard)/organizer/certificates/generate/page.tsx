"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Award, Loader2, Users } from "lucide-react";

import {
  generateCertificates,
  getCertificateRecipients,
  getCertificateTemplates,
  previewCertificateNumber,
} from "@/lib/api/certificates";
import { getEvents } from "@/lib/api/events";
import { parseApiError, type FieldErrors } from "@/lib/api/errors";
import { isCertificateEmailEnabled } from "@/lib/plan";
import { eventKind } from "@/lib/event-kind";
import { useActiveOrg } from "@/lib/hooks/use-active-org";
import { PageHeader } from "@/components/shared/page-header";
import { CERTIFICATE_SETTINGS_HREF } from "@/components/event/certificate-number-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type RecipientMode = "team" | "player";

export default function GenerateCertificatesPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { orgId, isLoading: orgLoading } = useActiveOrg();

  const [eventId, setEventId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [award, setAward] = useState("");
  const [mode, setMode] = useState<RecipientMode>("team");
  const [picked, setPicked] = useState<string[]>([]);
  const [sendEmail, setSendEmail] = useState(false);
  /**
   * Hand-typed numbers, keyed by recipient id. A recipient absent from here (or
   * blank) is numbered by the API from the event's format — which is the normal
   * case, so this map is usually empty even for a batch of two hundred.
   *
   * Only shown behind a toggle: the field belongs to the three winners an
   * organizer numbers by hand, and two hundred empty inputs above a "Pilih
   * semua" button is a form that looks like it is asking for all of them.
   */
  const [numbers, setNumbers] = useState<Record<string, string>>({});
  const [manualNumbers, setManualNumbers] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const eventsQuery = useQuery({
    queryKey: ["events", orgId],
    queryFn: () => getEvents(orgId!),
    enabled: !!orgId,
  });

  /**
   * Only events with teams are in the picker: CertificateService::recipients()
   * reads `teams` and their active `players`, and neither a fun run nor an Acara
   * Umum has any — picking one returns two empty lists and a page with nothing
   * to tick, which reads as a loading failure rather than as an answer.
   *
   * Spelled as a positive test rather than `!isRaceEvent()`, which is what this
   * read until a third kind of event existed: that negation would have offered
   * an Acara Umum a recipient list it can never fill. Issuing certificates to
   * runners or ticket holders would mean a third recipient type in that service
   * plus a template that names one; that is a feature, not a gate, and nobody
   * has asked for it.
   *
   * Filtered here rather than in `getEvents()`, which also feeds the event list
   * and the ticket picker — each decides for itself.
   */
  const events = eventsQuery.data?.filter(
    (ev) => eventKind(ev) === "competition",
  );

  const templatesQuery = useQuery({
    queryKey: ["certificate-templates", orgId],
    queryFn: () => getCertificateTemplates(orgId!),
    enabled: !!orgId,
  });

  // Emailing is an entitlement of the event being generated for, not of the
  // organization — picking a different event can change the answer.
  // Looked up in the filtered list, so a non-competition id can never be the selection
  // even if one arrived from somewhere else.
  const selectedEvent = events?.find((e) => e.id === eventId);
  const canEmail = isCertificateEmailEnabled(selectedEvent);

  const recipientsQuery = useQuery({
    queryKey: ["certificate-recipients", orgId, eventId],
    queryFn: () => getCertificateRecipients(orgId!, eventId),
    enabled: !!orgId && !!eventId,
  });

  /**
   * The numbers this event will issue if nobody types one.
   *
   * The format is set on the event's own settings page, so this screen would
   * otherwise give no way to find out what a certificate will be numbered short
   * of issuing one. Sent with no `format`, which the endpoint reads as "whatever
   * this event is actually configured with" — the saved answer, not a preview of
   * something being typed.
   *
   * `award_title` rides along because a format may contain `{AWARD}`, and a
   * sample numbered for the wrong award is worse than none.
   */
  const numberPreview = useQuery({
    queryKey: ["certificate-number-preview", orgId, eventId, "saved", award],
    queryFn: () =>
      previewCertificateNumber(orgId!, eventId, { award_title: award }),
    enabled: !!orgId && !!eventId,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const generate = useMutation({
    mutationFn: () => {
      setFieldErrors({});

      return generateCertificates(orgId!, eventId, {
        certificate_template_id: templateId,
        award_title: award,
        recipients: picked.map((id) => {
          // Gated on the toggle, not just on what was typed: a hidden field is
          // not an answer, and submitting a number nobody can see on screen is
          // the form saying one thing and sending another.
          const typed = manualNumbers ? numbers[id]?.trim() : "";

          // The key is left OUT when blank rather than sent as "": the request
          // drops blanks anyway, and omitting it here keeps one spelling of
          // "mint this one from the format" on both sides of the wire.
          return typed ? { type: mode, id, number: typed } : { type: mode, id };
        }),
        send_email: sendEmail,
      });
    },
    onSuccess: (issued) => {
      queryClient.invalidateQueries({ queryKey: ["certificates", orgId] });
      toast.success(`${issued.length} sertifikat diterbitkan.`);
      router.push("/organizer/certificates");
    },
    onError: (err) => {
      const parsed = parseApiError(err);
      // Kept as well as toasted: a rejected number is named
      // `recipients.4.number`, and the row it belongs to is usually scrolled
      // out of view — a toast alone reads as a submit that was ignored.
      setFieldErrors(parsed.fieldErrors);
      toast.error(parsed.message);
    },
  });

  /**
   * The server's refusal for one recipient's number.
   *
   * Laravel names array members by INDEX (`recipients.4.number`), and the index
   * is this page's own `picked` order — so the lookup has to go through that
   * position, not through the id. Spelled once here because three places would
   * each have to rebuild the same mapping.
   */
  const numberError = (id: string): string | undefined =>
    fieldErrors[`recipients.${picked.indexOf(id)}.number`];

  const teams = recipientsQuery.data?.teams ?? [];
  const players = recipientsQuery.data?.players ?? [];
  const options =
    mode === "team"
      ? teams.map((t) => ({ id: t.id, name: t.name, hint: "" }))
      : players.map((p) => ({
          id: p.id,
          name: p.name,
          hint: teams.find((t) => t.id === p.team_id)?.name ?? "",
        }));

  const toggle = (id: string) =>
    setPicked((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );

  const switchMode = (next: RecipientMode) => {
    setMode(next);
    setPicked([]); // ids from the other pool would be rejected by the API
    // Typed numbers go with them: they were keyed to ids from the other pool,
    // and a number left attached to an id nobody picked would be submitted the
    // moment that id happens to be picked again.
    setNumbers({});
    setFieldErrors({});
  };

  if (orgLoading) {
    return (
      <div>
        <PageHeader title="Terbitkan sertifikat" />
        <Skeleton className="h-[400px] w-full rounded-xl" />
      </div>
    );
  }

  const ready = eventId && templateId && award && picked.length > 0;

  return (
    <div>
      <PageHeader
        title="Terbitkan sertifikat"
        description="Pilih event, template, penghargaan, lalu penerimanya."
      />

      <div className="flex flex-col gap-5">
        <Card className="grid gap-4 p-5 sm:grid-cols-3">
          <div>
            <Label htmlFor="event">Event</Label>
            <Select
              id="event"
              value={eventId}
              onChange={(e) => {
                setEventId(e.target.value);
                setPicked([]);
              }}
              className="mt-1.5"
            >
              <option value="">— pilih event —</option>
              {events?.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="template">Template</Label>
            <Select
              id="template"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              className="mt-1.5"
            >
              <option value="">— pilih template —</option>
              {templatesQuery.data?.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="award">Penghargaan</Label>
            <Input
              id="award"
              value={award}
              onChange={(e) => setAward(e.target.value)}
              placeholder="Juara 1 / Peserta"
              className="mt-1.5"
            />
          </div>
        </Card>

        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-1 rounded-lg border border-border p-1">
              {(
                [
                  ["team", "Tim", Users],
                  ["player", "Pemain", Award],
                ] as const
              ).map(([key, label, Icon]) => (
                <button
                  key={key}
                  onClick={() => switchMode(key)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                    mode === key
                      ? "bg-[var(--tint)] text-[var(--brand-600)]"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              ))}
            </div>

            {options.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                {/* Behind a toggle, and off by default: the normal batch is
                    auto-numbered, and a number field on every row reads as a
                    form asking for all of them. Turning it off KEEPS what was
                    typed — hiding a field is not the same as answering it, and
                    a mis-click would otherwise discard three numbers silently.
                    Nothing hidden is submitted either — the payload reads
                    `numbers` only while this is on. */}
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={manualNumbers}
                    onChange={(e) => setManualNumbers(e.target.checked)}
                  />
                  Ketik nomor sendiri
                </label>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setPicked(
                      picked.length === options.length
                        ? []
                        : options.map((o) => o.id),
                    )
                  }
                >
                  {picked.length === options.length
                    ? "Kosongkan"
                    : "Pilih semua"}
                </Button>
              </div>
            )}
          </div>

          {/* What the numbers will be if nobody types one, said on the page
              where that is decided.

              The format is set one tab over, so without this the only way to
              find out what a certificate will be numbered is to issue one. That
              gap is what made somebody type `sertifku-{SEQ}` into the
              per-recipient box below: the format had nowhere else to go. The
              number is the server's, never assembled here. */}
          {eventId && numberPreview.data && (
            <p className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span>
                Nomor otomatis:{" "}
                <code className="rounded bg-[var(--tint)] px-1.5 py-0.5 font-medium">
                  {numberPreview.data.samples[0]}
                </code>
                , lalu{" "}
                <code className="rounded bg-[var(--tint)] px-1.5 py-0.5 font-medium">
                  {numberPreview.data.samples[1]}
                </code>
                , dan seterusnya.
              </span>
              <Link
                href={CERTIFICATE_SETTINGS_HREF}
                className="font-medium text-[var(--brand-600)] hover:underline"
              >
                Ubah format
              </Link>
            </p>
          )}

          {!eventId ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Pilih event dulu untuk melihat calon penerima.
            </p>
          ) : recipientsQuery.isLoading ? (
            <Skeleton className="h-40 w-full rounded-lg" />
          ) : options.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {mode === "team"
                ? "Belum ada tim yang disetujui di event ini."
                : "Belum ada pemain aktif di tim-tim event ini."}
            </p>
          ) : (
            <div
              /* `grid-cols-1` is load-bearing — see the note on the identical
                 picker in id-cards/generate: the implicit column is sized at
                 the row's max-content, so a long name paints outside the card
                 on a phone and `truncate` never engages. */
              className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
            >
              {options.map((opt) => {
                const isPicked = picked.includes(opt.id);

                return (
                  <div
                    key={opt.id}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-sm transition-colors",
                      isPicked
                        ? "border-[var(--brand-600)] bg-[var(--tint)]"
                        : "border-border hover:border-[var(--border-strong)]",
                    )}
                  >
                    {/* The <label> wraps only the checkbox and the name — a
                        number input inside it would have the label's own click
                        toggle the tick as soon as somebody tried to type. Same
                        call as lifting the stream link out of PublicMatchCard's
                        hit area. */}
                    <label className="flex cursor-pointer items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={isPicked}
                        onChange={() => toggle(opt.id)}
                      />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {opt.name}
                        </span>
                        {opt.hint && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {opt.hint}
                          </span>
                        )}
                      </span>
                    </label>

                    {/* Only for recipients actually ticked: a number typed
                        against somebody who is not being issued to is an answer
                        to a question nobody asked, and it would be carried into
                        the next batch. */}
                    {manualNumbers && isPicked && (
                      <div className="mt-2 grid gap-1">
                        <Input
                          value={numbers[opt.id] ?? ""}
                          onChange={(e) =>
                            setNumbers((n) => ({
                              ...n,
                              [opt.id]: e.target.value,
                            }))
                          }
                          placeholder="Kosongkan = nomor otomatis"
                          aria-label={`Nomor sertifikat ${opt.name}`}
                          aria-invalid={numberError(opt.id) ? true : undefined}
                          className="h-8 text-xs"
                          maxLength={120}
                        />
                        <FieldError message={numberError(opt.id)} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Catch-all for every refusal that has no field on screen: the
            template id, the award, `send_email`, and any key the API gains
            before this page knows about it. The per-recipient number errors are
            rendered on their own rows and are filtered out here so they are not
            said twice.

            Above the sticky bar rather than inside it: in a flex row it is a
            third item that pushes the button around, and a bar that changes
            height as messages arrive moves the control under the cursor. */}
        {Object.entries(fieldErrors).filter(
          ([field]) => !/^recipients\.\d+\.number$/.test(field),
        ).length > 0 && (
          <Card className="grid gap-1 p-5">
            {Object.entries(fieldErrors)
              .filter(([field]) => !/^recipients\.\d+\.number$/.test(field))
              .map(([field, message]) => (
                <FieldError key={field} message={message} />
              ))}
          </Card>
        )}

        {/* Sticky, because the recipient list above it is as long as the event
            has players: ticking three of two hundred and then scrolling past
            the rest to reach the button is the whole walk this avoids. Same
            shape as the footer on EventForm — translucent and blurred, so the
            rows it covers still read as rows rather than as the end of the
            page.

            `bottom-0` on the card itself rather than a fixed overlay: it stays
            inside the page's own column, so it cannot sit over the sidebar or
            drift out of the content width on a wide screen. */}
        <Card className="sticky bottom-0 flex flex-wrap items-center justify-between gap-4 bg-background/80 p-5 backdrop-blur supports-[backdrop-filter]:bg-background/60">
          <label
            className={cn(
              "flex items-center gap-2 text-sm",
              !canEmail && "cursor-not-allowed opacity-60",
            )}
            title={
              canEmail
                ? undefined
                : "Paket event ini belum mencakup pengiriman email"
            }
          >
            <input
              type="checkbox"
              checked={sendEmail}
              disabled={!canEmail}
              onChange={(e) => setSendEmail(e.target.checked)}
            />
            Kirim ke email penerima setelah terbit
            <span className="text-xs text-muted-foreground">
              (dikirim ke email manajer tim)
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-3">
            {/* Why the button is dead, said next to the button. The three
                things it waits on are all in the card at the top of the page,
                which is exactly what is scrolled out of view once this bar
                starts earning its keep — a disabled control whose reason is
                off-screen reads as a broken page. */}
            {!ready && (
              <span className="text-xs text-muted-foreground">
                {!eventId
                  ? "Pilih event dulu."
                  : !templateId
                    ? "Pilih template dulu."
                    : !award
                      ? "Isi penghargaannya dulu."
                      : "Pilih minimal satu penerima."}
              </span>
            )}

            <Button
              onClick={() => generate.mutate()}
              disabled={!ready || generate.isPending}
            >
              {generate.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Award className="h-4 w-4" />
              )}
              Terbitkan {picked.length > 0 ? `${picked.length} sertifikat` : ""}
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
