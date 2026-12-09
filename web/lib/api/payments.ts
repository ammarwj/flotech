import { apiClient } from "./client";
import type { ApiEnvelope } from "@/types/api";

export interface PaymentChannel {
  channel: string;
  label: string;
  /** Already includes `gateway_tax`; the two parts below are for display only. */
  gateway_fee: number;
  gateway_fee_base: number;
  gateway_tax: number;
  tax_percent: number;
  /** `service_fee_unit * units` — the platform margin is charged per unit bought. */
  service_fee: number;
  service_fee_unit: number;
  units: number;
  total: number;
  midtrans_payments: string[];
}

/**
 * Which platform margin applies. The four are set independently in
 * /admin/settings, along two seams. Who pays: a participant paying an organizer
 * is not an organizer paying the platform (plans). And what is bought: a ticket
 * is sold per seat for tens of thousands, a team registration once per team for
 * many times that, a race entry once per runner somewhere between them — so one
 * rate cannot suit them all.
 */
export type FeeAudience = "ticket" | "registration" | "race_entry" | "organizer";

/**
 * Fee breakdown per enabled Midtrans channel for a given amount — the channel
 * picker's data source.
 *
 * `units` is the basket size, because the platform's service fee is charged per
 * unit bought (three tickets carry three fees) while the gateway's own charge
 * stays per transaction. Defaults to 1: every flow except ticket purchase buys
 * exactly one thing, and the order path multiplies by the same number, so a
 * caller that forgets it quotes a total the server will not honour.
 *
 * `eventId` is the same kind of obligation. A super admin may price one event's
 * participant margin differently, and the order path reads that override — so a
 * caller that has an event and omits it previews the platform rate over a bill
 * that will charge something else. Only the plan checkout legitimately has
 * none: a plan is bought before the event it is spent on exists.
 */
export async function getPaymentChannels(
  amount: number,
  audience: FeeAudience,
  units = 1,
  eventId?: string | null
): Promise<PaymentChannel[]> {
  const { data } = await apiClient.get<ApiEnvelope<PaymentChannel[]>>("/public/payment-channels", {
    params: { amount, audience, units, event_id: eventId ?? undefined },
  });
  return data.data;
}
