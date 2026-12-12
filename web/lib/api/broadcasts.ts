import { apiClient } from "./client";
import type {
  ApiEnvelope,
  BroadcastAudience,
  BroadcastPreview,
  EventBroadcast,
  EventBroadcastRecipient,
} from "@/types/api";

/**
 * Announcements an organizer mails to one event's participants.
 *
 * All three routes sit behind `org.admin`, so an event operator never reaches
 * them — mail over the organization's name cannot be recalled.
 */
export interface BroadcastIndex {
  items: EventBroadcast[];
  /** Only the audiences this kind of event can hold — a tournament has no runners. */
  audiences: BroadcastAudience[];
  /** The server's own answer about the plan, so the page never re-derives it. */
  enabled: boolean;
}

export async function getBroadcasts(
  orgId: string,
  eventId: string
): Promise<BroadcastIndex> {
  const { data } = await apiClient.get<ApiEnvelope<BroadcastIndex>>(
    `/organizations/${orgId}/events/${eventId}/broadcasts`
  );
  return data.data;
}

/**
 * The deduplicated head count for a set of audiences.
 *
 * The client never adds the per-rail counts up itself: one buyer who also
 * manages a team is one letter, and only the server can say so — the same reason
 * `discount-preview` exists instead of a client-side price calculation.
 */
export async function previewBroadcast(
  orgId: string,
  eventId: string,
  audiences: string[]
): Promise<BroadcastPreview> {
  const { data } = await apiClient.post<ApiEnvelope<BroadcastPreview>>(
    `/organizations/${orgId}/events/${eventId}/broadcasts/preview`,
    { audiences }
  );
  return data.data;
}

export interface BroadcastRecipientPage {
  items: EventBroadcastRecipient[];
  meta: { page: number; last_page: number; count: number };
  /** The same three numbers the card carries, so the dialog cannot contradict it. */
  progress: { pending: number; sent: number; failed: number };
}

/**
 * Who one broadcast went to.
 *
 * Paginated and failures-first, both decided by the server: the row an organizer
 * opens this for is the one that did not arrive.
 */
export async function getBroadcastRecipients(
  orgId: string,
  eventId: string,
  broadcastId: string,
  params: { page?: number; status?: string } = {}
): Promise<BroadcastRecipientPage> {
  const { data } = await apiClient.get<ApiEnvelope<BroadcastRecipientPage>>(
    `/organizations/${orgId}/events/${eventId}/broadcasts/${broadcastId}/recipients`,
    { params }
  );
  return data.data;
}

export interface BroadcastInput {
  subject: string;
  body: string;
  audiences: string[];
}

export async function sendBroadcast(
  orgId: string,
  eventId: string,
  payload: BroadcastInput
): Promise<EventBroadcast> {
  const { data } = await apiClient.post<ApiEnvelope<EventBroadcast>>(
    `/organizations/${orgId}/events/${eventId}/broadcasts`,
    payload
  );
  return data.data;
}
