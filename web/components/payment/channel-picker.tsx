"use client";

import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";

import { getPaymentChannels, type FeeAudience } from "@/lib/api/payments";
import { rupiah } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/ui/info-hint";

/**
 * Fee-inclusive channel picker shown before Snap token creation. `amount` is
 * the price being paid — the fee breakdown for each channel is fetched for it,
 * so callers must not render this until `amount > 0`.
 *
 * `audience` says which of the three flows this payment is — buying tickets,
 * paying a team's registration fee, or buying a plan from us — because the
 * platform's own margin is set separately for each. It is required rather than
 * defaulted so a new checkout flow cannot quietly bill another flow's rate.
 *
 * `units` is the basket size. The ticket fee is charged per seat, so a cart of
 * three carries three of them — it is part of the query key because a quantity
 * change moves the total the buyer is quoted. The other two flows buy exactly
 * one thing, hence the default.
 *
 * `eventId` is which event's margin to quote: a super admin may price one
 * event's participant fees differently, and the order path reads that override.
 * A caller that has an event and omits it previews one number over a bill that
 * charges another — the `effective_payment_method` bug in another shape. It is
 * optional only because the plan checkout genuinely has no event, and it is
 * part of the query key for the same reason `amount` is.
 */
export function ChannelPicker({
  amount,
  audience,
  units = 1,
  unitLabel = "tiket",
  eventId,
  value,
  onChange,
}: {
  amount: number;
  audience: FeeAudience;
  units?: number;
  /** Counted noun for the per-unit line; only rendered when `units > 1`. */
  unitLabel?: string;
  /** Event whose per-event fee override applies; omit only for plan checkout. */
  eventId?: string | null;
  value: string | null;
  onChange: (channel: string) => void;
}) {
  const query = useQuery({
    queryKey: ["payment-channels", amount, audience, units, eventId ?? null],
    queryFn: () => getPaymentChannels(amount, audience, units, eventId),
    enabled: amount > 0,
  });

  if (query.isLoading) {
    return (
      <p className="text-sm text-muted-foreground">Memuat metode pembayaran…</p>
    );
  }

  const channels = query.data ?? [];

  // A failed fetch and an empty list have to say something, because the caller
  // gates its submit button on a channel being picked: rendering the heading
  // over nothing leaves the buyer on a form that cannot be submitted, with no
  // field marked and nothing to read. That is how a too-tight `units` cap on
  // the preview endpoint presented itself — a 101-seat basket quietly showed no
  // payment methods at all. The retry is here rather than a toast because the
  // failure belongs to this block and nothing else on the page is broken.
  if (query.isError || channels.length === 0) {
    return (
      <div className="grid gap-2">
        <span className="text-sm font-medium">Metode pembayaran</span>
        <p className="text-sm text-[var(--danger)]">
          Metode pembayaran gagal dimuat. Coba lagi, atau kurangi jumlah tiket
          kalau pesanannya sangat besar.
        </p>
        <button
          type="button"
          onClick={() => query.refetch()}
          className="justify-self-start text-sm font-medium text-[var(--brand-600)] underline"
        >
          Muat ulang
        </button>
      </div>
    );
  }
  const selected = channels.find((c) => c.channel === value) ?? null;

  return (
    <div className="grid gap-2">
      <span className="text-sm font-medium">Metode pembayaran</span>
      {channels.map((c) => {
        const active = value === c.channel;
        const fee = c.gateway_fee + c.service_fee;
        return (
          <button
            key={c.channel}
            type="button"
            onClick={() => onChange(c.channel)}
            className={cn(
              "flex w-full items-center justify-between rounded-xl border p-3 text-left transition-colors",
              active
                ? "border-[var(--brand-600)] bg-[var(--tint)]"
                : "border-border hover:border-[var(--border-strong)]",
            )}
          >
            <div>
              <div className="flex items-center gap-2 font-medium">
                {c.label}
                {active && (
                  <Check className="h-4 w-4 text-[var(--brand-600)]" />
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Termasuk fee {rupiah(fee)}
              </p>
            </div>
            <span className="shrink-0 font-semibold">{rupiah(c.total)}</span>
          </button>
        );
      })}

      {/* This channel is quoted at the QRIS rate, but the Midtrans page it
          opens also offers GoPay as a direct payment — and that one is charged
          at a higher rate (~2%) that lands on the buyer after our total has
          already been shown here. Nothing in the breakdown above can carry it,
          so the only place to say it is before they leave. Keyed on the channel
          key rather than the label, which is editable in config. */}
      {value === "ewallet" && (
        <p className="rounded-xl bg-[var(--tint)] p-3 text-xs text-muted-foreground">
          Bayar dengan scan QRIS, jangan tombol GoPay langsung, agar tidak kena
          biaya tambahan.
        </p>
      )}

      {/* Only once a channel is picked: the fee is per channel, so before that
          there is no single breakdown to show. */}
      {selected && (
        <dl className="mt-1 grid gap-1.5 rounded-xl border border-border p-3 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Harga</dt>
            <dd className="tabular-nums">{rupiah(amount)}</dd>
          </div>
          {selected.service_fee > 0 && (
            <div className="flex justify-between gap-4">
              <dt className="inline-flex items-center gap-1 text-muted-foreground">
                Biaya layanan
                {/* The one fee a buyer has no way to guess the shape of: it is
                    ours, not the bank's, and it multiplies with the quantity
                    while the gateway's charge next to it does not. */}
                <InfoHint label="Penjelasan biaya layanan">
                  <ServiceFeeExplainer
                    unit={selected.service_fee_unit}
                    unitLabel={unitLabel}
                    audience={audience}
                  />
                </InfoHint>
              </dt>
              <dd className="text-right">
                {selected.units > 1 && (
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {rupiah(selected.service_fee_unit)} &times; {selected.units}{" "}
                    {unitLabel}
                  </span>
                )}
                <span className="tabular-nums">
                  {rupiah(selected.service_fee)}
                </span>
              </dd>
            </div>
          )}
          {/* A channel's gateway fee can be toggled off in /admin/settings —
              saying "Biaya QRIS Rp 0" is worse than saying nothing. */}
          {selected.gateway_fee_base > 0 && (
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Biaya {selected.label}</dt>
              <dd className="tabular-nums">
                {rupiah(selected.gateway_fee_base)}
              </dd>
            </div>
          )}
          {/* A channel may well be untaxed — saying "PPN Rp 0" is worse than
              saying nothing. */}
          {selected.gateway_tax > 0 && (
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">
                PPN {selected.tax_percent}%
              </dt>
              <dd className="tabular-nums">{rupiah(selected.gateway_tax)}</dd>
            </div>
          )}
          <div className="mt-1 flex justify-between gap-4 border-t border-border pt-2 font-semibold">
            <dt>Total bayar</dt>
            <dd className="tabular-nums">{rupiah(selected.total)}</dd>
          </div>
        </dl>
      )}

      <p className="text-xs text-muted-foreground">
        Poin dari penyedia pembayaran tidak boleh digunakan, dan PayLater
        dilarang, karena keduanya termasuk riba.
      </p>
    </div>
  );
}

/**
 * Shared copy for the two places a buyer meets the platform fee: the picker
 * above and the order page they land on afterwards. Written once because the
 * per-unit claim is the whole point — two copies would drift and one of them
 * would keep calling it per transaction.
 */
export function ServiceFeeExplainer({
  unit,
  unitLabel = "tiket",
  audience,
}: {
  /** Per-unit rate. Pass 0 when only the total is known (a stored order). */
  unit?: number;
  unitLabel?: string;
  /** Required, like ChannelPicker's: a default would let one of the three
      flows describe its fee with another flow's wording. */
  audience: FeeAudience;
}) {
  const per =
    audience === "organizer"
      ? "per pembelian paket"
      : audience === "registration"
        ? "per pendaftaran tim"
        : `per ${unitLabel}`;

  return (
    <>
      <span className="block">
        Biaya layanan dihitung{" "}
        <strong className="font-semibold text-foreground">{per}</strong>
        {/* The multiplier is deliberately NOT repeated here — the row this
            hint hangs off already spells out "Rp X x N tiket", and a second
            copy of the arithmetic would be a second thing to keep in step. */}
        {unit && unit > 0 ? <> sebesar {rupiah(unit)}</> : null}
      </span>
      <span className="mt-2 block">
        Biaya ini masuk ke floevent dan dipakai untuk pengembangan
        sistem/operasional tim. agar acara bisa terus berjalan lancar, aman, dan
        nyaman bagi semua pihak.
      </span>
    </>
  );
}
