"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowUpCircle, Building2, FileText, ReceiptText } from "lucide-react";

import {
  getPlanOrderDocument,
  getPlanOrders,
  payPlanOrder,
  submitPlanOrderProof,
} from "@/lib/api/organizations";
import { parseApiError } from "@/lib/api/errors";
import { checkoutOutcome } from "@/lib/checkout";
import { canUpgrade, planOrderUsage, planOrderUsageLabel, unconsumedOrders } from "@/lib/plan";
import { useActiveOrg } from "@/lib/hooks/use-active-org";
import { rupiah } from "@/lib/labels";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { PlanOrderStatusBadge } from "@/components/shared/status-badge";
import { RedirectIfAdmin } from "@/components/auth/redirect-if-admin";
import { ManualTransferPanel } from "@/components/payment/manual-transfer-panel";
import { ChannelPicker } from "@/components/payment/channel-picker";
import { PlanUpgradeDialog } from "@/components/subscription/plan-upgrade-dialog";
import { PlanTicket } from "@/components/subscription/plan-ticket";
import {
  DocumentPreviewDialog,
  type PreviewDocument,
} from "@/components/subscription/document-preview-dialog";
import type { EventPlanOrder } from "@/types/api";

const date = (iso: string) =>
  new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });

/** A titled group of rows. The heading names what the rows ask for. */
function BillingSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h2 className="text-lg font-bold" style={{ fontFamily: "var(--font-display)" }}>
        {title}
      </h2>
      {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      <div className="mt-3 grid gap-3">{children}</div>
    </section>
  );
}

/**
 * Plan purchases: what is waiting to be spent, what still needs paying, and the
 * receipts for everything else.
 *
 * There is no "current plan" card. An organization has no plan — its events do —
 * and an organizer can be running a Starter event and a Professional one at the
 * same time. Nothing expires either, so the old "Sisa N hari" badges left with
 * the clock they were counting.
 */
export default function BillingPage() {
  const qc = useQueryClient();
  const { org, orgId, isLoading: orgLoading } = useActiveOrg();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewDocument | null>(null);
  const [upgrading, setUpgrading] = useState<EventPlanOrder | null>(null);
  // Set only while the gateway is live and a past-due order is waiting on a
  // channel choice before pay() reopens its Snap token.
  const [payingOrder, setPayingOrder] = useState<EventPlanOrder | null>(null);
  const [payChannel, setPayChannel] = useState<string | null>(null);

  const closePreview = () => {
    setPreview((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
  };

  const ordersQuery = useQuery({
    queryKey: ["plan-orders", orgId],
    queryFn: () => getPlanOrders(orgId!),
    enabled: !!orgId,
  });

  const pay = useMutation({
    mutationFn: ({ order, channel }: { order: EventPlanOrder; channel: string | null }) =>
      payPlanOrder(orgId!, order.id, channel ?? undefined),
    onSuccess: (res) => {
      const outcome = checkoutOutcome(res);

      if (outcome === "redirect") {
        window.location.assign(res.redirect_url!);
        return;
      }

      qc.invalidateQueries({ queryKey: ["organizations"] });
      qc.invalidateQueries({ queryKey: ["plan-orders"] });

      if (outcome === "manual") {
        toast.info("Selesaikan transfer manual", {
          description: "Instruksi transfer sudah muncul di atas halaman ini.",
        });
        return;
      }

      if (outcome === "failed") {
        toast.error("Pembayaran belum bisa dibuka", {
          description: "Coba lagi beberapa saat lagi.",
        });
        return;
      }

      toast.success("Tagihan lunas", { description: "Paketnya siap dipakai untuk satu event." });
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal membuka pembayaran.").message),
    onSettled: () => {
      setBusyId(null);
      setPayingOrder(null);
      setPayChannel(null);
    },
  });

  const proof = useMutation({
    mutationFn: ({ order, url }: { order: EventPlanOrder; url: string }) =>
      submitPlanOrderProof(orgId!, order.id, url),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["organizations"] });
      qc.invalidateQueries({ queryKey: ["plan-orders"] });
      toast.success("Bukti terkirim", { description: "Admin flo-event akan memverifikasinya." });
    },
    onError: (err) => toast.error(parseApiError(err, "Gagal mengirim bukti pembayaran.").message),
  });

  const openDocument = useMutation({
    mutationFn: async ({ order, kind }: { order: EventPlanOrder; kind: "invoice" | "receipt" }) => {
      const { blob, fileName } = await getPlanOrderDocument(orgId!, order.id, kind);
      return {
        title: kind === "receipt" ? "Kwitansi" : "Invoice",
        fileName,
        blob,
        url: URL.createObjectURL(blob),
      };
    },
    onSuccess: (doc) => setPreview(doc),
    onError: () => toast.error("Gagal memuat dokumen."),
    onSettled: () => setBusyId(null),
  });

  if (orgLoading) {
    return <Skeleton className="h-[200px] rounded-xl" />;
  }

  // The organizer layout already bounces org-less users to onboarding; this only
  // catches super admins (who own no org) and narrows `org` for the code below.
  if (!org) {
    return (
      <EmptyState
        icon={Building2}
        title="Belum ada organisasi"
        description="Buat organisasi dulu sebelum membeli paket."
        action={
          <Button asChild>
            <Link href="/onboarding">Buat organisasi</Link>
          </Button>
        }
      />
    );
  }

  const orders = ordersQuery.data ?? [];
  // The bill the organizer still has to settle by hand. `payment_method` is
  // snapshotted per row, so this survives the gateway coming back up.
  const pendingManual =
    orders.find((o) => o.status === "past_due" && o.payment_method === "manual") ?? null;
  const credits = unconsumedOrders(orders);
  const due = orders.filter((o) => o.status === "past_due");
  // A plan an event is running on right now. `planOrderUsage` is the reader
  // for "which event", the same one the history row uses.
  const onEvents = orders.filter(
    (o) => o.status === "paid" && planOrderUsage(o).kind === "event"
  );
  const live = new Set([...due, ...credits, ...onEvents].map((o) => o.id));
  // Everything that no longer asks anything of the organizer: cancelled bills,
  // orders an upgrade replaced, domain add-ons bought on their own. Kept for
  // the documents, folded away so it stops sitting on top of the live rows.
  const history = orders.filter((o) => !live.has(o.id));

  const docButtons = (order: EventPlanOrder) => (
    <>
      <Button
        variant="ghost"
        size="sm"
        disabled={busyId === order.id}
        onClick={() => {
          setBusyId(order.id);
          openDocument.mutate({ order, kind: "invoice" });
        }}
      >
        <FileText className="h-4 w-4" />
        Invoice
      </Button>
      {order.paid_at && (
        <Button
          variant="ghost"
          size="sm"
          disabled={busyId === order.id}
          onClick={() => {
            setBusyId(order.id);
            openDocument.mutate({ order, kind: "receipt" });
          }}
        >
          <ReceiptText className="h-4 w-4" />
          Kwitansi
        </Button>
      )}
    </>
  );

  // The discount is a snapshot on the order, so this keeps reading correctly
  // after the code row is edited or gone.
  const savedNote = (order: EventPlanOrder) =>
    order.discount_amount > 0 ? (
      <span className="text-[var(--success)]">
        Hemat {rupiah(order.discount_amount)} ({order.discount_code})
      </span>
    ) : null;

  const summary = [
    onEvents.length > 0 && `${onEvents.length} event memakai paket`,
    credits.length > 0 && `${credits.length} paket belum dipakai`,
    due.length > 0 && `${due.length} tagihan belum lunas`,
  ].filter(Boolean);

  return (
    <div>
      <RedirectIfAdmin />

      <PageHeader
        title="Pembelian Paket"
        description={
          summary.length > 0
            ? `${summary.join(", ")}.`
            : "Paket dibeli sekali untuk satu event. Invoice dan kwitansinya tersimpan di sini."
        }
        actions={
          <Button asChild>
            <Link href="/organizer/plans">Beli paket</Link>
          </Button>
        }
      />

      {ordersQuery.isLoading ? (
        <div className="grid gap-3">
          <Skeleton className="h-[112px] rounded-xl" />
          <Skeleton className="h-[112px] rounded-xl" />
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={ReceiptText}
          title="Belum ada pembelian"
          description="Beli paket untuk event pertamamu. Invoice dan kwitansinya akan tersimpan di sini."
          action={
            <Button asChild>
              <Link href="/organizer/plans">Beli paket</Link>
            </Button>
          }
        />
      ) : (
        <div className="grid gap-10">
          {due.length > 0 && (
            <BillingSection title="Perlu dibayar">
              {pendingManual && (
                <ManualTransferPanel
                  payee="platform"
                  bankAccount={pendingManual.bank_account}
                  amount={pendingManual.amount}
                  deadlineAt={pendingManual.payment_deadline_at}
                  awaitingVerification={pendingManual.awaiting_verification}
                  rejectedReason={pendingManual.rejected_reason}
                  pending={proof.isPending}
                  onSubmit={(url) => proof.mutate({ order: pendingManual, url })}
                />
              )}
              {due.map((order) => (
                <PlanTicket
                  key={order.id}
                  tone="due"
                  planName={order.plan?.name ?? "Add-on"}
                  title={
                    order.upgrade_of_id
                      ? `Upgrade ke ${order.plan?.name ?? "paket"}`
                      : order.addon_only
                        ? "Add-on domain"
                        : `Paket ${order.plan?.name ?? ""}`.trim()
                  }
                  meta={
                    <>
                      {order.invoice_number ?? "Tanpa nomor invoice"}
                      <span className="block">
                        <PlanOrderStatusBadge
                          status={order.status}
                          awaitingVerification={order.awaiting_verification}
                        />
                      </span>
                    </>
                  }
                  amount={rupiah(order.amount)}
                  amountNote={savedNote(order)}
                  actions={
                    <>
                      {/* Manual bills are settled through the panel above, not a
                          Snap redirect, and pay() would re-derive the rail. */}
                      {order.payment_method === "gateway" && (
                        <Button
                          size="sm"
                          disabled={busyId === order.id}
                          onClick={() => {
                            if (org.payment_gateway_enabled) {
                              setPayChannel(null);
                              setPayingOrder(order);
                              return;
                            }
                            setBusyId(order.id);
                            pay.mutate({ order, channel: null });
                          }}
                        >
                          Bayar sekarang
                        </Button>
                      )}
                      {docButtons(order)}
                    </>
                  }
                />
              ))}
            </BillingSection>
          )}

          {/* The surface that stops an abandoned checkout from being lost
              money. A credit never expires, so without this it would sit
              invisible in the history. */}
          {credits.length > 0 && (
            <BillingSection
              title="Siap dipakai"
              description="Sudah lunas tapi belum dipasang ke event. Pakai saat membuat event baru."
            >
              {credits.map((order) => (
                <PlanTicket
                  key={order.id}
                  planName={order.plan?.name ?? "Paket dihapus"}
                  planSlug={order.plan?.slug}
                  title="Belum dipakai untuk event"
                  meta={order.invoice_number}
                  amount={rupiah(order.amount)}
                  amountNote={savedNote(order) ?? (order.paid_at ? `Lunas ${date(order.paid_at)}` : null)}
                  actions={
                    <>
                      <Button asChild size="sm">
                        <Link href={`/organizer/events/new?plan_order_id=${order.id}`}>
                          Buat event
                        </Link>
                      </Button>
                      {/* Before it is spent is the cheapest moment to change
                          your mind. */}
                      <Button variant="secondary" size="sm" onClick={() => setUpgrading(order)}>
                        Naikkan paket
                      </Button>
                      {docButtons(order)}
                    </>
                  }
                />
              ))}
            </BillingSection>
          )}

          {onEvents.length > 0 && (
            <BillingSection title="Paket per event">
              {onEvents.map((order) => {
                const usage = planOrderUsage(order);
                return (
                  <PlanTicket
                    key={order.id}
                    planName={order.plan?.name ?? "Paket dihapus"}
                    planSlug={order.plan?.slug}
                    title={
                      usage.kind === "event" ? (
                        <Link
                          href={`/organizer/events/${usage.event.id}/stats`}
                          className="rounded-sm hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-600)]"
                        >
                          {usage.event.name}
                        </Link>
                      ) : null
                    }
                    meta={
                      <>
                        {order.invoice_number ?? "Tanpa nomor invoice"}
                        {/* A top-up bills the difference. Without this the
                            amount reads as a mispriced plan. */}
                        {order.upgrade_of_id && (
                          <span className="block">Hasil upgrade, nominal adalah selisihnya</span>
                        )}
                      </>
                    }
                    amount={rupiah(order.amount)}
                    amountNote={
                      <>
                        {order.paid_at && <span className="block">Lunas {date(order.paid_at)}</span>}
                        {savedNote(order)}
                      </>
                    }
                    actions={
                      <>
                        {/* The event outgrew its plan, the case the whole
                            upgrade path exists for. */}
                        {canUpgrade(order) && (
                          <Button variant="secondary" size="sm" onClick={() => setUpgrading(order)}>
                            <ArrowUpCircle className="h-4 w-4" />
                            Naikkan paket
                          </Button>
                        )}
                        {docButtons(order)}
                      </>
                    }
                  />
                );
              })}
            </BillingSection>
          )}

          {history.length > 0 && (
            <section>
              <Disclosure
                title="Riwayat lainnya"
                summary={`${history.length} tagihan batal atau sudah digantikan`}
              >
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {history.map((order) => (
                    <li
                      key={order.id}
                      className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">
                            {order.addon_only ? "Add-on domain" : (order.plan?.name ?? "Paket dihapus")}
                          </span>
                          <PlanOrderStatusBadge
                            status={order.status}
                            awaitingVerification={order.awaiting_verification}
                          />
                        </div>
                        <p className="mt-0.5 text-sm text-muted-foreground">
                          {order.invoice_number ?? "Tanpa nomor invoice"}
                          <span className="block sm:inline sm:before:mx-2 sm:before:content-['/']">
                            {planOrderUsageLabel(order)}
                          </span>
                        </p>
                      </div>
                      <span className="text-sm font-semibold tabular-nums text-muted-foreground sm:w-28 sm:text-right">
                        {rupiah(order.amount)}
                      </span>
                      <div className="flex flex-wrap gap-1 sm:justify-end">{docButtons(order)}</div>
                    </li>
                  ))}
                </ul>
              </Disclosure>
            </section>
          )}
        </div>
      )}

      <DocumentPreviewDialog document={preview} onClose={closePreview} />

      <Dialog
        open={!!payingOrder}
        onOpenChange={(next) => !pay.isPending && !next && setPayingOrder(null)}
      >
        <DialogContent>
          <DialogHeader
            title="Pilih metode pembayaran"
            description={payingOrder ? `Lunasi ${payingOrder.plan?.name ?? "paket"}.` : undefined}
          />
          <DialogBody>
            {payingOrder && (
              <ChannelPicker
                amount={payingOrder.amount}
                audience="organizer"
                value={payChannel}
                onChange={setPayChannel}
              />
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setPayingOrder(null)} disabled={pay.isPending}>
              Batal
            </Button>
            <Button
              disabled={!payChannel || pay.isPending}
              onClick={() => {
                if (!payingOrder) return;
                setBusyId(payingOrder.id);
                pay.mutate({ order: payingOrder, channel: payChannel });
              }}
            >
              Lanjutkan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {upgrading && orgId && (
        <PlanUpgradeDialog
          orgId={orgId}
          order={upgrading}
          open
          onOpenChange={(next) => !next && setUpgrading(null)}
        />
      )}
    </div>
  );
}
