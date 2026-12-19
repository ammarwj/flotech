"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, ArrowUpCircle, Check } from "lucide-react";

import {
  getPlanUpgradeOptions,
  previewUpgradeDiscount,
  upgradePlanOrder,
} from "@/lib/api/organizations";
import { parseApiError } from "@/lib/api/errors";
import { checkoutOutcome } from "@/lib/checkout";
import { formatPlanFeature, getPlanColor } from "@/lib/plan";
import { rupiah } from "@/lib/labels";
import { useActiveOrg } from "@/lib/hooks/use-active-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldError } from "@/components/ui/field-error";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from "@/components/ui/dialog";
import { ChannelPicker } from "@/components/payment/channel-picker";
import type {
  DiscountPreview,
  EventPlanOrder,
  PlanFeatureDetail,
  PlanUpgradeOption,
} from "@/types/api";

/**
 * What the target plan grants beyond the current one: features the current
 * plan lacks, plus numeric caps that changed. Compared on the raw `features`
 * map both plans carry, so the card names the gain ("Generator sertifikat")
 * instead of repeating the dozen rows the organizer already has.
 */
function gainedFeatures(
  option: PlanUpgradeOption,
  order: EventPlanOrder,
  first?: string
): PlanFeatureDetail[] {
  const current = order.plan?.features ?? {};
  const gains = (option.plan.feature_details ?? []).filter(
    (f) => f.included && current[f.key] !== (option.plan.features?.[f.key] ?? null)
  );
  // Stable otherwise: the catalogue's sort_order is the order everywhere else.
  return first ? [...gains].sort((a, b) => Number(b.key === first) - Number(a.key === first)) : gains;
}

/**
 * Move a paid plan up a tier, paying the difference.
 *
 * There is no downgrade here and there is no downgrade behind it: the server
 * only offers plans that grant everything the current one does, which is the
 * same test the checkout enforces (PlanGate::planCovers). So this list is never
 * a promise the till will break — and it is why the dialog can present every
 * option as simply "available" without second-guessing.
 *
 * Used from three places with the same props: a credit on /organizer/billing,
 * the plan panel on an event's edit page, and the "feature not in your plan"
 * notices (PlanUpgradeAction).
 *
 * Picking a plan always opens a confirmation step, on *both* rails — the same
 * call PlanCheckoutDialog makes — because the discount code field has to be
 * reachable when payment is a manual transfer too. The code comes off the
 * difference, and the server prices it: `applied.amount` is what the channel
 * picker quotes fees on and what the summary says is paid.
 */
export function PlanUpgradeDialog({
  orgId,
  order,
  open,
  onOpenChange,
  highlightFeature,
}: {
  orgId: string;
  order: EventPlanOrder;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * The feature that brought the organizer here, when one did. Listed first and
   * set in bold, so the answer to "does this fix my problem?" is the first line
   * of the card rather than the sixth.
   */
  highlightFeature?: string;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const { org } = useActiveOrg();
  // The option being confirmed. Its dialog holds the code, the summary and,
  // while the gateway is live, the channel picker.
  const [confirming, setConfirming] = useState<PlanUpgradeOption | null>(null);
  const [channel, setChannel] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState("");
  const [applied, setApplied] = useState<DiscountPreview | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);

  const gatewayLive = !!org?.payment_gateway_enabled;
  const payable = applied ? applied.amount : (confirming?.price_difference ?? 0);
  // A full discount leaves nothing to collect: no channel, and the server
  // settles the top-up outright.
  const needsChannel = gatewayLive && payable > 0;

  const resetConfirm = () => {
    setConfirming(null);
    setChannel(null);
    setCodeInput("");
    setApplied(null);
    setCodeError(null);
  };

  const optionsQuery = useQuery({
    queryKey: ["plan-upgrade-options", orgId, order.id],
    queryFn: () => getPlanUpgradeOptions(orgId, order.id),
    // Only while the dialog is open: the list is a few rows and the organizer
    // may never open it, so there is nothing to gain by fetching it for every
    // order in a history table.
    enabled: open,
  });

  const discount = useMutation({
    mutationFn: ({ planId, code }: { planId: string; code: string }) =>
      previewUpgradeDiscount(orgId, order.id, planId, code),
    onSuccess: (preview) => {
      setApplied(preview);
      setCodeError(null);
      // The amount a percentage fee is taken from just moved.
      setChannel(null);
    },
    onError: (err) => {
      const parsed = parseApiError(err, "Kode diskon tidak bisa dipakai.");
      setApplied(null);
      setCodeError(parsed.fieldErrors.discount_code ?? parsed.message);
    },
  });

  const upgrade = useMutation({
    mutationFn: ({
      planId,
      channel,
      code,
    }: {
      planId: string;
      channel: string | null;
      code?: string;
    }) => upgradePlanOrder(orgId, order.id, planId, channel ?? undefined, code),
    onSuccess: (res) => {
      const outcome = checkoutOutcome(res);

      if (outcome === "redirect") {
        window.location.assign(res.redirect_url!);
        return;
      }

      qc.invalidateQueries({ queryKey: ["plan-orders"] });
      qc.invalidateQueries({ queryKey: ["organizations"] });
      qc.invalidateQueries({ queryKey: ["events"] });
      resetConfirm();
      onOpenChange(false);

      if (outcome === "manual") {
        toast.info("Selesaikan transfer manual", {
          description:
            "Payment gateway sedang mati. Transfer selisihnya ke rekening flo-event dan unggah buktinya.",
        });
        router.push("/organizer/billing");
        return;
      }

      if (outcome === "failed") {
        toast.error("Pembayaran belum bisa dibuka", {
          description: "Tagihan upgrade sudah terbit tapi belum lunas. Cek halaman Pembelian Paket.",
        });
        router.push("/organizer/billing");
        return;
      }

      toast.success("Paket berhasil dinaikkan", {
        description: "Batasan barunya langsung berlaku untuk event ini.",
      });
    },
    onError: (err) => {
      const parsed = parseApiError(err, "Gagal memproses upgrade.");
      // A code the preview accepted can still run out of quota in between.
      // Keep that on the field rather than in a toast.
      if (parsed.fieldErrors.discount_code) {
        setCodeError(parsed.fieldErrors.discount_code);
        setApplied(null);
        return;
      }
      toast.error(parsed.message);
    },
  });

  const options = optionsQuery.data ?? [];
  // With a single way up the choice is already made, so its button lives in the
  // footer, which stays in view on a phone. A card button there sat below a
  // dozen feature rows, out of sight on first open.
  const onlyOption = options.length === 1 ? options[0] : null;
  const choose = (option: PlanUpgradeOption) => {
    resetConfirm();
    setConfirming(option);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (upgrade.isPending) return;
        if (!next) resetConfirm();
        onOpenChange(next);
      }}
    >
      {/* One dialog, two steps, rather than a confirmation stacked on top of
          the plan list: two panels deep on a phone is a sheet over a sheet,
          and "back" is the move people actually want when they change their
          mind about the plan, not "close everything". */}
      <DialogContent placement="sheet" className="sm:max-w-xl">
        {confirming ? (
          <>
            <DialogHeader
              icon={ArrowUpCircle}
              title={`Naik ke ${confirming.plan.name}`}
              description={
                order.event?.name
                  ? `Untuk ${order.event.name}.`
                  : "Kamu hanya membayar selisihnya."
              }
            />
            <DialogBody>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="upgrade-discount-code">Kode diskon (opsional)</Label>
                <div className="flex gap-2">
                  <Input
                    id="upgrade-discount-code"
                    value={codeInput}
                    placeholder="Contoh: LAUNCH50"
                    autoCapitalize="characters"
                    aria-invalid={!!codeError}
                    disabled={upgrade.isPending}
                    className="min-w-0 flex-1"
                    onChange={(e) => {
                      setCodeInput(e.target.value);
                      // The server's answer must never outlive the code it
                      // came from.
                      setCodeError(null);
                      setApplied(null);
                      setChannel(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" || !codeInput.trim()) return;
                      e.preventDefault();
                      discount.mutate({ planId: confirming.plan.id, code: codeInput.trim() });
                    }}
                  />
                  <Button
                    variant="secondary"
                    className="shrink-0"
                    disabled={!codeInput.trim() || discount.isPending || upgrade.isPending}
                    onClick={() =>
                      discount.mutate({ planId: confirming.plan.id, code: codeInput.trim() })
                    }
                  >
                    {discount.isPending ? "Memeriksa…" : "Pakai"}
                  </Button>
                </div>
                <FieldError message={codeError ?? undefined} />
              </div>

              <dl className="grid gap-2 rounded-lg bg-[var(--bg-soft)] p-4 text-sm">
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-muted-foreground">
                    {order.plan ? `Selisih dari ${order.plan.name}` : "Selisih harga"}
                  </dt>
                  <dd
                    className={
                      applied ? "tabular-nums text-muted-foreground line-through" : "tabular-nums"
                    }
                  >
                    {rupiah(confirming.price_difference)}
                  </dd>
                </div>
                {applied && (
                  <div className="flex items-baseline justify-between gap-4 text-[var(--success)]">
                    <dt className="min-w-0 break-words">Diskon {applied.code}</dt>
                    <dd className="tabular-nums">&minus;{rupiah(applied.discount_amount)}</dd>
                  </div>
                )}
                <div className="flex items-baseline justify-between gap-4 border-t border-border pt-2">
                  <dt className="font-medium">Yang dibayar</dt>
                  <dd
                    className="text-lg font-bold tabular-nums"
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    {rupiah(payable)}
                  </dd>
                </div>
                {payable === 0 && (
                  <p className="text-xs text-muted-foreground">
                    Tidak ada yang perlu dibayar. Paketnya langsung naik.
                  </p>
                )}
                {needsChannel && (
                  <p className="text-xs text-muted-foreground">
                    Biaya layanan pembayaran ditambahkan sesuai metode yang kamu pilih.
                  </p>
                )}
              </dl>

              {needsChannel && (
                <ChannelPicker
                  amount={payable}
                  audience="organizer"
                  value={channel}
                  onChange={setChannel}
                />
              )}
            </DialogBody>
            <DialogFooter>
              <Button variant="secondary" onClick={resetConfirm} disabled={upgrade.isPending}>
                <ArrowLeft className="h-4 w-4" />
                Pilih paket lain
              </Button>
              <Button
                disabled={(needsChannel && !channel) || upgrade.isPending}
                onClick={() =>
                  upgrade.mutate({
                    planId: confirming.plan.id,
                    channel: needsChannel ? channel : null,
                    // Only a code the preview accepted is ever sent.
                    code: applied?.code,
                  })
                }
              >
                {upgrade.isPending
                  ? "Memproses…"
                  : payable === 0
                    ? `Naik ke ${confirming.plan.name}`
                    : // No amount here: the fee depends on the channel picked
                      // above, so any figure on this button would be the one
                      // number on screen that is not what gets charged.
                      "Lanjut ke pembayaran"}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader
              icon={ArrowUpCircle}
              title="Naikkan paket"
              description={
                order.plan
                  ? `${order.event?.name ? `${order.event.name} sekarang` : "Sekarang"} di paket ${order.plan.name}. Kamu hanya membayar selisihnya.`
                  : "Kamu hanya membayar selisihnya."
              }
            />

            <DialogBody>
              {optionsQuery.isLoading && <Skeleton className="h-40 w-full rounded-lg" />}

              {optionsQuery.isError && (
                <p className="text-sm text-[var(--danger)]">
                  Gagal memuat pilihan paket. Tutup lalu buka lagi dialog ini.
                </p>
              )}

              {/* Not an error state: an organizer already on the top plan has
                  nothing above them, and saying so plainly beats an empty box. */}
              {!optionsQuery.isLoading && !optionsQuery.isError && options.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  Tidak ada paket yang lebih tinggi dari yang kamu pakai sekarang.
                </p>
              )}

              {options.map((option: PlanUpgradeOption) => {
                const gains = gainedFeatures(option, order, highlightFeature);
                return (
                  <div
                    key={option.plan.id}
                    className="min-w-0 rounded-lg border border-border p-4"
                    style={{ borderLeft: `3px solid ${getPlanColor(option.plan.slug)}` }}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <b className="text-base" style={{ fontFamily: "var(--font-display)" }}>
                        {option.plan.name}
                      </b>
                      <span className="text-sm">
                        <span className="text-muted-foreground">Tambah </span>
                        <b className="tabular-nums">{rupiah(option.price_difference)}</b>
                      </span>
                    </div>

                    {/* Only what this move adds. Every row is guaranteed to be
                        a gain, because a plan that took something away is not
                        offered at all — so listing the whole matrix again
                        would bury the answer to "what do I actually get?". */}
                    {gains.length > 0 && (
                      <>
                        <p className="mt-3 text-xs font-medium text-muted-foreground">
                          Yang kamu dapat
                        </p>
                        <ul className="mt-1.5 grid gap-1.5 sm:grid-cols-2 sm:gap-x-4">
                          {gains.map((f) => (
                            <li
                              key={f.key}
                              className={
                                f.key === highlightFeature
                                  ? "flex min-w-0 items-start gap-2 text-[13px] font-semibold text-foreground"
                                  : "flex min-w-0 items-start gap-2 text-[13px] text-[var(--text-2)]"
                              }
                            >
                              <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" />
                              <span className="min-w-0">{formatPlanFeature(f)}</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}

                    {!onlyOption && (
                      <Button
                        className="mt-4 w-full sm:w-auto"
                        disabled={upgrade.isPending}
                        onClick={() => choose(option)}
                      >
                        Pilih {option.plan.name}
                      </Button>
                    )}
                  </div>
                );
              })}
            </DialogBody>

            <DialogFooter>
              <Button variant="secondary" onClick={() => onOpenChange(false)}>
                Tutup
              </Button>
              {onlyOption && (
                <Button onClick={() => choose(onlyOption)}>Pilih {onlyOption.plan.name}</Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
