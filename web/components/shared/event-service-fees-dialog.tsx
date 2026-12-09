"use client";

import { useState } from "react";

import { parseApiError, type FieldErrors } from "@/lib/api/errors";
import { rupiah } from "@/lib/labels";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Wallet } from "lucide-react";
import type {
  AdminEvent,
  EventServiceFeeKey,
  EventServiceFees,
} from "@/types/api";

/**
 * Fee platform ke peserta untuk **satu** event, milik super admin.
 *
 * > **Invarian: kosong = ikut tarif platform, `0` = tidak menagih apa pun.**
 * > Dua jawaban berbeda, dan satu-satunya hal di layar yang membedakannya
 * > adalah `placeholder` yang menyebut tarif platform. Draf disimpan sebagai
 * > **string** supaya field yang dikosongkan tetap `""` dan bisa dikirim
 * > sebagai `null` — menyimpannya sebagai number akan melipat "" ke `0` dan
 * > diam-diam menggratiskan event yang cuma ingin kembali mengikuti platform.
 * > Ujilah dengan membandingkan field kosong dan field berisi `0`.
 *
 * Ketiga field selalu dikirim: absennya satu key akan jadi arti ketiga di
 * samping keduanya, dan membersihkan satu field berhenti bergantung pada field
 * lain yang kebetulan terisi (cermin `present` + `nullable` di server).
 */
const FIELDS: { key: EventServiceFeeKey; label: string; hint: string }[] = [
  {
    key: "ticket_service_fee_amount",
    label: "Tiket (Rp / tiket)",
    hint: "Ditagih per tiket — beli 3 tiket = 3× fee.",
  },
  {
    key: "registration_service_fee_amount",
    label: "Pendaftaran tim (Rp)",
    hint: "Sekali per tim; jumlah pemain tidak menambah fee.",
  },
  {
    key: "race_entry_service_fee_amount",
    label: "Entry lomba (Rp)",
    hint: "Sekali per pelari.",
  },
];

/** Draf per key: string selama di dalam input, "" berarti ikut platform. */
type Draft = Record<EventServiceFeeKey, string>;

const draftOf = (fees: EventServiceFees): Draft =>
  FIELDS.reduce((acc, f) => {
    acc[f.key] = fees[f.key] === null ? "" : String(fees[f.key]);
    return acc;
  }, {} as Draft);

/**
 * Satu dialog untuk seluruh daftar, ber-`key={event.id}` di dalam: me-mount 20
 * dialog tersembunyi untuk menampilkan paling banyak satu adalah pemborosan,
 * dan `key`-lah yang menyemai ulang draf-nya sehingga membuka event kedua tidak
 * menampilkan angka event pertama — pola yang sama dengan `RaceEntryEditDialog`,
 * dan alasan kenapa penyemaiannya bukan `useEffect` yang men-setState.
 */
export function EventServiceFeesDialog({
  event,
  open,
  onOpenChange,
  pending,
  error,
  onSubmit,
}: {
  event: AdminEvent | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  /** Penolakan 422 dari server, dirender per field. */
  error: unknown;
  onSubmit: (fees: EventServiceFees) => void;
}) {
  if (!event) return null;

  return (
    <FeesForm
      key={event.id}
      event={event}
      open={open}
      onOpenChange={onOpenChange}
      pending={pending}
      error={error}
      onSubmit={onSubmit}
    />
  );
}

function FeesForm({
  event,
  open,
  onOpenChange,
  pending,
  error,
  onSubmit,
}: {
  event: AdminEvent;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  error: unknown;
  onSubmit: (fees: EventServiceFees) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(event.service_fees));

  const fieldErrors: FieldErrors = error
    ? parseApiError(error, "Gagal menyimpan fee.").fieldErrors
    : {};

  const submit = () => {
    onSubmit(
      FIELDS.reduce((acc, f) => {
        const raw = draft[f.key].trim();
        acc[f.key] = raw === "" ? null : Number(raw);
        return acc;
      }, {} as EventServiceFees),
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader
          icon={Wallet}
          title="Fee platform event ini"
          description={`${event.name} — berlaku untuk pembayaran baru. Pesanan yang sudah ada tetap memakai fee saat dibuatnya.`}
        />
        <DialogBody>
          <div className="grid gap-4">
            {FIELDS.map((field) => {
              const platform = event.platform_service_fees[field.key] ?? 0;
              return (
                <div key={field.key} className="grid gap-1.5">
                  <Label htmlFor={field.key}>{field.label}</Label>
                  <div className="relative">
                    <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center gap-2 pl-3">
                      <span className="text-sm text-muted-foreground">Rp</span>
                      <span className="h-4 w-px bg-border" />
                    </span>
                    <Input
                      id={field.key}
                      inputMode="decimal"
                      className="pl-12"
                      // Placeholder-lah yang mengatakan "kosong = ikut
                      // platform". Tanpa itu super admin menemukan aturannya
                      // dari error, atau mengetik 0 untuk sesuatu yang bukan 0.
                      placeholder={`Ikut platform — ${rupiah(platform)}`}
                      aria-invalid={fieldErrors[field.key] ? true : undefined}
                      value={draft[field.key]}
                      onChange={(e) => {
                        const cleaned = e.target.value
                          .replace(/[^0-9]/g, "")
                          .replace(/^0+(?=\d)/, "");
                        setDraft((d) => ({ ...d, [field.key]: cleaned }));
                      }}
                    />
                  </div>
                  {fieldErrors[field.key] ? (
                    <FieldError message={fieldErrors[field.key]} />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {field.hint}{" "}
                      {draft[field.key].trim() === ""
                        ? "Kosong = ikut tarif platform."
                        : Number(draft[field.key]) === 0
                          ? "Event ini tidak menagih fee."
                          : null}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Batal
          </Button>
          <Button onClick={submit} disabled={pending}>
            {pending ? "Menyimpan…" : "Simpan fee"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Berapa fee event ini yang di-override — 0 berarti ia mengikuti platform seluruhnya. */
export function overriddenFeeCount(event: AdminEvent): number {
  return FIELDS.filter((f) => event.service_fees[f.key] !== null).length;
}
