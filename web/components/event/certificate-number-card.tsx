"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Hash, Loader2, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { FieldError } from "@/components/ui/field-error";
import { SectionHeader } from "@/components/event/section-header";
import { previewCertificateNumber } from "@/lib/api/certificates";
import { cn } from "@/lib/utils";

/**
 * Where this setting is edited, for anything that links to it.
 *
 * A constant rather than a path spelled at each call site: there is one screen
 * that owns certificate numbering, and a link built by hand is a link that can
 * keep pointing at the screen it used to be on. It moved once already — out of
 * the event form — which is the whole argument.
 */
export const CERTIFICATE_SETTINGS_HREF = "/organizer/certificates?tab=settings";

/** The widths offered, in the words an organizer picks them by. */
const SEQ_WIDTHS = [
  { token: "{SEQ}", label: "0001 — empat angka" },
  { token: "{SEQ:3}", label: "001 — tiga angka" },
  { token: "{SEQ:2}", label: "01 — dua angka" },
  { token: "{SEQ:5}", label: "00001 — lima angka" },
  { token: "{SEQ:6}", label: "000001 — enam angka" },
] as const;

/** How wide a sequence token prints: `{SEQ:3}` → 3, bare `{SEQ}` → the default 4. */
function widthOf(token: string): number {
  const match = /^\{SEQ:(\d{1,2})\}$/.exec(token);
  return match ? Number(match[1]) : 4;
}

/**
 * The options to show, given the token the format currently carries.
 *
 * The list above cannot be fixed, because a format may legitimately hold a
 * token that is not in it — `{SEQ:4}` (the platform default's own spelling,
 * identical in output to `{SEQ}`) or something hand-typed like `{SEQ:8}`. A
 * `<select>` whose value matches no option silently displays the FIRST one, so
 * without this the box would read "empat angka" above a format saying something
 * else: the same lie this control was just fixed for, one step further out.
 *
 * Tokens printing a width already offered are folded onto that option rather
 * than listed twice, so `{SEQ:4}` shows as "empat angka" once instead of
 * appearing as two identical choices.
 */
function widthOptions(current: string): { token: string; label: string }[] {
  const known = SEQ_WIDTHS.find((w) => widthOf(w.token) === widthOf(current));

  if (known) {
    // Same width, different spelling (`{SEQ:4}` vs `{SEQ}`): keep the format's
    // own token as the value so selecting it is a no-op rather than a rewrite.
    return SEQ_WIDTHS.map((w) => (w === known ? { ...w, token: current } : { ...w }));
  }

  return [
    ...SEQ_WIDTHS.map((w) => ({ ...w })),
    { token: current, label: `${"0".repeat(widthOf(current) - 1)}1 — ${widthOf(current)} angka` },
  ];
}

/**
 * How this event numbers the certificates it issues: the platform's own scheme,
 * or a format the organizer writes.
 *
 * The two modes are one stored value, not two. `""` means "inherit the platform
 * default" and a format means "use this" — so there is no mode column that can
 * disagree with the format beside it, which is the `effective_payment_method`
 * shape this codebase keeps refusing. The radio is presentation over that one
 * value: it decides what is on screen, never what is stored.
 *
 * `{SEQ}` is a token nobody has seen before, so nothing here asks anyone to
 * type braces: a button inserts the sequence, a select picks its width, and the
 * field underneath is a plain text box for the fixed part. Typing it by hand
 * still works and is still validated — this is the way in, not a second rule.
 *
 * The preview comes from the SERVER (`previewCertificateNumber`), not from a
 * token parser written here. The grammar lives in
 * `App\Support\CertificateNumber`, and a mirror of it in the browser would drift
 * into promising a number the API never issues — which is the one thing this
 * card exists to answer.
 *
 * It needs a saved event, because `{EVENT}` prints that event's slug and the
 * endpoint is resolved per event. While creating there is no id yet, so the
 * caller leaves `eventId` out and the card says the default applies and can be
 * changed after saving — rather than offering a preview it would make up.
 */
export function CertificateNumberCard({
  orgId,
  eventId,
  value,
  onChange,
  error,
}: {
  orgId?: string | null;
  /** Absent while the event is being created — see the note above. */
  eventId?: string;
  /** The format being typed. "" means "inherit the platform default". */
  value: string;
  onChange: (next: string) => void;
  /** The server's own 422 for this field, if the last save was rejected. */
  error?: string;
}) {
  const trimmed = value.trim();
  const inputRef = useRef<HTMLInputElement>(null);

  /**
   * Which mode is on screen. Seeded from the stored value — a saved format
   * opens on "Format sendiri" — and local from then on, because the field has
   * to survive being emptied: deriving the mode from `value` on every render
   * would throw an organizer back to "Bawaan sistem" mid-edit the moment they
   * cleared the input to retype it, taking the input with it.
   *
   * It stays presentation only: `value` is what submits, so a custom mode left
   * empty saves as null and the event inherits the default — which is what the
   * hint below says out loud instead of letting them find out from the list.
   */
  const [custom, setCustom] = useState(trimmed !== "");


  /**
   * The width to insert WITH, used only while the format carries no sequence
   * yet. Once there is one, the control switches to editing that token — so
   * what it displays comes from the server's reading of the format, never from
   * here. Keeping a local value as the display would be a second answer to
   * "how wide is the number", and the wrong one is the one on screen: insert
   * `{SEQ:3}` and the box would go on saying "empat angka".
   */
  const [pending, setPending] = useState<string>("{SEQ}");

  const preview = useQuery({
    // The format is part of the key, so each edit is its own cached answer and
    // going back to a format already typed is instant.
    queryKey: ["certificate-number-preview", orgId, eventId, trimmed],
    queryFn: () =>
      previewCertificateNumber(orgId!, eventId!, { format: trimmed }),
    enabled: !!orgId && !!eventId,
    retry: false,
    // A rejected format (unknown token, no {SEQ}) is an answer to show, not a
    // failure to retry — and the endpoint only reads the catalogue.
    staleTime: 5 * 60 * 1000,
  });

  const data = preview.data;
  const seqCount = data?.sequence_count ?? 0;

  /**
   * The width the control shows: the token the format actually carries once
   * there is one, and otherwise the one waiting to be inserted.
   *
   * Read off the server's answer rather than from local state, which is the
   * bug this replaces — a dropdown that kept its own value went on saying
   * "empat angka" above a format reading `{SEQ:3}`, and the one people read is
   * the one that was wrong. Falling back to `pending` only while there is no
   * sequence means there is never a moment when both could answer.
   */
  const seqToken = data?.sequence_token ?? null;
  const width = seqToken ?? pending;

  /**
   * Change the width of the sequence already in the format.
   *
   * This is what makes the control an editor rather than an insert button that
   * goes dead: having put `{SEQ:3}` in, the only way to get four digits was to
   * find the token in the text and retype the number inside it — in a field
   * whose whole point is not having to know the token exists. Replaces the
   * first occurrence only, which is every valid format: two are refused.
   */
  const setWidth = (token: string) => {
    setPending(token);

    if (seqToken) onChange(value.replace(seqToken, token));
  };

  /**
   * Switching to a custom format seeds the field with the platform default.
   *
   * An empty box under "Format sendiri" is a blank page in front of somebody
   * who has not been told the grammar yet; the default is a working example
   * they can edit a piece at a time. Seeded only when there is nothing to lose
   * — a format already typed is never overwritten by toggling the radio twice.
   */
  const toCustom = () => {
    setCustom(true);
    if (trimmed === "")
      onChange(data?.default_format ?? "{PREFIX}-{YYYY}-{MM}-{SEQ:4}");
  };

  const toSystem = () => {
    setCustom(false);
    // Cleared, not remembered: "" is the one spelling of "inherit", and a
    // format left in the box while the radio says otherwise is a card saying
    // one thing and saving another.
    onChange("");
  };

  /**
   * Put a token where the caret is.
   *
   * At the caret and not appended, because the fixed part usually wraps the
   * number on both sides (`001/JUARA/XII/2026`) — an insert that always lands
   * at the end can only build one of the two shapes people actually use. The
   * caret is read off the live input rather than tracked in state: React does
   * not re-render on selection, so tracked state would be one keystroke stale
   * exactly when somebody clicks mid-string.
   */
  const insert = (token: string) => {
    const el = inputRef.current;
    const at = el?.selectionStart ?? value.length;
    const next =
      value.slice(0, at) + token + value.slice(el?.selectionEnd ?? at);

    onChange(next);

    // Focus and caret restored after the value lands, so the next thing typed
    // continues where the token ended instead of jumping to the end of the box.
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  };

  return (
    <Card>
      <SectionHeader
        icon={Hash}
        title="Nomor Sertifikat"
        description="Bentuk nomor yang dicetak di sertifikat event ini."
      />
      <CardContent className="grid gap-4">
        {!eventId ? (
          <p className="text-sm text-muted-foreground">
            Event ini memakai penomoran bawaan platform. Formatnya bisa diatur
            sendiri setelah event tersimpan.
          </p>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              {/* Two cards rather than a select: each mode needs a sentence to
                  be chosen correctly, and a dropdown has room for a label. */}
              <ModeOption
                checked={!custom}
                onSelect={toSystem}
                title="Otomatis dari sistem"
                description="Penomoran bawaan platform, urut per bulan."
                sample={data?.default_samples?.[0]}
              />
              <ModeOption
                checked={custom}
                onSelect={toCustom}
                title="Tulis format sendiri"
                description="Bagian tetapnya kamu yang tulis, nomor urutnya otomatis."
                sample={custom ? data?.samples?.[0] : undefined}
              />
            </div>

            {custom && (
              <div className="grid gap-3 rounded-lg border border-border p-4">
                <div className="grid gap-2">
                  <Label
                    htmlFor="certificate-number-format"
                    className="font-semibold"
                  >
                    Format nomor
                  </Label>
                  <Input
                    ref={inputRef}
                    id="certificate-number-format"
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    placeholder="sertifku-"
                    aria-invalid={error ? true : undefined}
                    aria-describedby="certificate-number-help"
                    maxLength={120}
                    className="font-mono"
                  />
                  <FieldError message={error} />
                </div>

                {/* The way in, and afterwards the way to change it. Nobody is
                    asked to know a sequence is spelled `{SEQ}`: before there is
                    one the button inserts it, and after, the select edits the
                    token in place — which is the half that was missing, leaving
                    a dead control displaying a width that was not the one in
                    the format. The heading says both jobs. */}
                <div className="grid gap-1.5">
                  <Label className="text-xs font-medium text-muted-foreground">
                    {seqCount >= 1 ? "Lebar nomor urut" : "Sisipkan nomor urut"}
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={width}
                      onChange={(e) => setWidth(e.target.value)}
                      aria-label="Lebar nomor urut"
                      className="h-9 w-auto text-sm"
                    >
                      {widthOptions(width).map((w) => (
                        <option key={w.token} value={w.token}>
                          {w.label}
                        </option>
                      ))}
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      // One sequence per number, so the button goes dead once
                      // there is one — a second insert prints the token
                      // literally (braces included) and the save is refused.
                      disabled={seqCount >= 1}
                      title={
                        seqCount >= 1
                          ? "Nomor urut sudah ada di format ini"
                          : undefined
                      }
                      onClick={() => insert(width)}
                    >
                      <Plus className="h-4 w-4" />
                      Sisipkan
                    </Button>
                    {seqCount >= 1 && (
                      <span className="text-xs text-muted-foreground">
                        Sudah terpasang — ubah pilihan di atas untuk mengganti
                        lebarnya.
                      </span>
                    )}
                  </div>
                </div>

                <p
                  id="certificate-number-help"
                  className="text-xs text-muted-foreground"
                >
                  Tulis bagian tetapnya seperti{" "}
                  <code className="font-medium text-foreground">sertifku-</code>
                  , lalu klik <b>Sisipkan</b> di posisi nomor urutnya. Nomor
                  urut itulah yang naik sendiri tiap sertifikat terbit.
                </p>

                {/* Said here, because the server reads an empty format as
                    "inherit" — so a box emptied under this radio saves as the
                    system scheme. Better stated than discovered from the number
                    on the first certificate. */}
                {trimmed === "" && (
                  <p className="text-xs text-muted-foreground">
                    Dibiarkan kosong, event ini kembali memakai penomoran bawaan
                    sistem.
                  </p>
                )}

                {/* Mirrors of the server's own refusals, shown before Save
                    rather than after: the 422 is still the enforcement, this is
                    only what stops an organizer finding out from it. All three
                    are gated on a non-empty format — an empty one is the
                    "inherit" case the line above already explains. */}
                {trimmed !== "" && data && (
                  <>
                    {data.unknown_tokens.length > 0 && (
                      <FieldError
                        message={`${data.unknown_tokens
                          .map((t) => `{${t}}`)
                          .join(
                            ", ",
                          )} bukan token yang dikenal. Untuk nomor urut, pakai tombol Sisipkan di atas.`}
                      />
                    )}
                    {seqCount > 1 && (
                      <FieldError message="Nomor urut hanya boleh satu — yang kedua akan tercetak apa adanya di nomor sertifikat." />
                    )}
                    {seqCount === 0 && (
                      <FieldError message="Belum ada nomor urut di format ini, jadi tiap sertifikat akan bernomor sama. Klik Sisipkan di atas." />
                    )}
                  </>
                )}

                {/* Collapsed by default, and that is the point: the sequence is
                    the only token most events need, and nine more above the
                    hint turns a two-step task into a reference page. */}
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer font-medium text-foreground">
                    Token lain (tanggal, nama event, penghargaan)
                  </summary>
                  <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                    {(data?.tokens ?? [])
                      // The sequence has its own control above; listing it here
                      // too offers two ways to do one thing, and the one that
                      // asks for typed braces is the one that goes wrong.
                      .filter((t) => !t.token.startsWith("{SEQ"))
                      .map((t) => (
                        <li key={t.token} className="flex items-start gap-1.5">
                          <button
                            type="button"
                            onClick={() => insert(t.token)}
                            className="shrink-0 font-mono font-medium text-[var(--brand-600)] hover:underline"
                          >
                            {t.token}
                          </button>
                          <span>— {t.description}</span>
                        </li>
                      ))}
                  </ul>
                </details>
              </div>
            )}

            {preview.isLoading ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Menghitung contoh nomor…
              </p>
            ) : data ? (
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  Contoh tiga sertifikat pertama
                </p>
                <p className="mt-1 flex flex-wrap gap-2">
                  {/* Three, not one: a format that forgot the sequence looks
                      perfectly fine on a single sample and looks like exactly
                      what it is — the same number three times — on three. */}
                  {data.samples.map((sample, i) => (
                    <code
                      key={i}
                      className="rounded-md bg-[var(--tint)] px-2 py-1 text-xs font-medium"
                    >
                      {sample}
                    </code>
                  ))}
                </p>
              </div>
            ) : null}

            <p className="text-xs text-muted-foreground">
              Apa pun yang dipilih di sini, nomor tiap penerima masih bisa
              diketik sendiri saat menerbitkan — ini yang dipakai untuk yang
              dibiarkan kosong.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** One of the two numbering modes, with the sentence that makes it choosable. */
function ModeOption({
  checked,
  onSelect,
  title,
  description,
  sample,
}: {
  checked: boolean;
  onSelect: () => void;
  title: string;
  description: string;
  /** A real number from the server, when there is one to show. */
  sample?: string;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors",
        checked
          ? "border-[var(--brand-600)] bg-[var(--tint)]"
          : "border-border hover:border-[var(--border-strong)]",
      )}
    >
      <input
        type="radio"
        name="certificate-number-mode"
        checked={checked}
        onChange={onSelect}
        className="mt-0.5"
      />
      <span className="grid gap-0.5">
        <span className="font-semibold">{title}</span>
        <span className="text-xs text-muted-foreground">{description}</span>
        {sample && (
          <code className="mt-0.5 text-xs font-medium text-[var(--brand-600)]">
            {sample}
          </code>
        )}
      </span>
    </label>
  );
}
