import type { CustomFieldAnswers, RegistrationFormSchema } from "@/lib/registration-form";

import { apiClient } from "./client";
import type {
  ApiEnvelope,
  BracketConfig,
  EventDeposits,
  EventStatus,
  Paginated,
  ParticipantType,
  PayRegistrationResult,
  PublicEvent,
  PublicEventListItem,
  RegisterTeamResult,
  RubberFormatRow,
  SportEvent,
  TeamDocument,
  Team,
  TeamStatus,
  TournamentFormat,
  UploadSignResult,
} from "@/types/api";

/** One category row in the event create/update payload. */
export interface EventCategoryInput {
  /** Present when editing an existing category; omitted for a new one. */
  id?: string;
  name: string;
  slug?: string;
  /** What one entrant is; omitted means a squad, as every category used to be. */
  participant_type?: ParticipantType;
  /** Partai a squad tie is played over; only stored for a racket-sport squad. */
  rubber_format?: RubberFormatRow[] | null;
  tournament_format: TournamentFormat;
  registration_fee?: number;
  max_teams?: number | null;
  bracket_config?: BracketConfig | null;
}

export type EventInput = Partial<
  Pick<
    SportEvent,
    | "name"
    | "sport_type"
    // No "status": transitions go through updateEventStatus(), which is the
    // only path the backend still accepts them on.
    | "payment_method"
    | "start_date"
    | "end_date"
    | "timezone"
    | "registration_open"
    | "registration_close"
    | "location_name"
    | "location_address"
    | "courts"
    | "description"
    | "banner_url"
    | "rules_config"
    // Own column, not a `rules_config` namespace: that one holds match rulebooks
    // that merge per namespace and fall back to a sport layer, while this is one
    // string inherited from nothing but the platform default.
    | "certificate_number_format"
    // Own column for the same reason, and saved on its own from the tickets
    // page rather than through the event form — the organizer configures the
    // checkout where they configure what it sells.
    | "ticket_buyer_phone"
  >
> & {
  slug?: string;
  /**
   * Which paid credit to spend on this event. Optional — the backend falls back
   * to the oldest unspent one, which is right when the organizer holds only one.
   */
  plan_order_id?: string;
  /** The competitions inside the event; the backend full-replaces this list. */
  categories?: EventCategoryInput[];
};

// ---- Organizer (tenant-scoped) ----

export async function getEvents(orgId: string): Promise<SportEvent[]> {
  const { data } = await apiClient.get<ApiEnvelope<SportEvent[]>>(`/organizations/${orgId}/events`);
  return data.data;
}

export async function getEvent(orgId: string, eventId: string): Promise<SportEvent> {
  const { data } = await apiClient.get<ApiEnvelope<SportEvent>>(
    `/organizations/${orgId}/events/${eventId}`
  );
  return data.data;
}

export async function createEvent(orgId: string, payload: EventInput): Promise<SportEvent> {
  const { data } = await apiClient.post<ApiEnvelope<SportEvent>>(
    `/organizations/${orgId}/events`,
    payload
  );
  return data.data;
}

export async function updateEvent(
  orgId: string,
  eventId: string,
  payload: EventInput
): Promise<SportEvent> {
  const { data } = await apiClient.put<ApiEnvelope<SportEvent>>(
    `/organizations/${orgId}/events/${eventId}`,
    payload
  );
  return data.data;
}

export async function deleteEvent(orgId: string, eventId: string): Promise<void> {
  await apiClient.delete(`/organizations/${orgId}/events/${eventId}`);
}

/**
 * Security deposit balances, one row per team, derived server-side from the
 * flat per-event jaminan minus accumulated card deductions.
 */
export async function getEventDeposits(orgId: string, eventId: string): Promise<EventDeposits> {
  const { data } = await apiClient.get<ApiEnvelope<EventDeposits>>(
    `/organizations/${orgId}/events/${eventId}/deposits`
  );
  return data.data;
}

/**
 * Move the event to its next status. The backend enforces which moves are legal
 * and publishes the remaining ones as `next_statuses`; the form save cannot
 * change status at all.
 */
export async function updateEventStatus(
  orgId: string,
  eventId: string,
  status: EventStatus
): Promise<SportEvent> {
  const { data } = await apiClient.patch<ApiEnvelope<SportEvent>>(
    `/organizations/${orgId}/events/${eventId}/status`,
    { status }
  );
  return data.data;
}

/** What this event's registration form asks for. Always all four lists. */
export async function getRegistrationForm(
  orgId: string,
  eventId: string
): Promise<RegistrationFormSchema> {
  const { data } = await apiClient.get<ApiEnvelope<RegistrationFormSchema>>(
    `/organizations/${orgId}/events/${eventId}/registration-form`
  );
  return data.data;
}

/**
 * Replace the whole schema. Labels may change freely, but a key that already has
 * answers or documents behind it can be neither renamed nor dropped — the API
 * answers 422 naming the key rather than silently orphaning what was collected.
 */
export async function syncRegistrationForm(
  orgId: string,
  eventId: string,
  schema: RegistrationFormSchema
): Promise<RegistrationFormSchema> {
  const { data } = await apiClient.put<ApiEnvelope<RegistrationFormSchema>>(
    `/organizations/${orgId}/events/${eventId}/registration-form`,
    schema
  );
  return data.data;
}

export async function getRegistrations(orgId: string, eventId: string): Promise<Team[]> {
  const { data } = await apiClient.get<ApiEnvelope<Team[]>>(
    `/organizations/${orgId}/events/${eventId}/registrations`
  );
  return data.data;
}

export interface RegistrationPage {
  items: Team[];
  meta: {
    page: number;
    last_page: number;
    /** How many rows the current filter matches — what the pager counts. */
    count: number;
  };
  /**
   * The header cards on the registrations page, NOT counts of `items`.
   *
   * Counted server-side across the whole event, ignoring search/category/status
   * — the same reason `race.ts`'s `RaceEntryPage.summary` does: measured from
   * the loaded page instead, "Menunggu 3" would change with whatever is typed
   * in the search box.
   */
  summary: {
    total: number;
    pending: number;
    approved: number;
    awaiting_verification: number;
  };
  /**
   * The status filter chip counts, scoped by search/category but never by
   * status itself — so each chip's number describes what clicking it would
   * show on top of whatever else is typed/selected.
   */
  counts: { all: number; pending: number; approved: number; rejected: number };
  /** Every category the event runs, each with its count under the current search. */
  categories: { id: string; name: string; count: number }[];
}

/**
 * Paginated registrations for the organizer's Kelola Pendaftaran page. The
 * plain {@link getRegistrations} above stays unpaginated — the manual-match
 * team picker and the schedule page's standings/draw team list both still
 * need every matching row in one response.
 */
export async function getRegistrationsPage(
  orgId: string,
  eventId: string,
  params: {
    page: number;
    perPage?: number;
    search?: string;
    categoryId?: string;
    status?: TeamStatus;
    group?: string | null;
    sort?: "registered_desc" | "registered_asc" | "name_asc" | "name_desc";
  }
): Promise<RegistrationPage> {
  const { data } = await apiClient.get<ApiEnvelope<RegistrationPage>>(
    `/organizations/${orgId}/events/${eventId}/registrations`,
    {
      params: {
        page: params.page,
        per_page: params.perPage ?? 20,
        search: params.search?.trim() || undefined,
        category_id: params.categoryId || undefined,
        status: params.status || undefined,
        group: params.group || undefined,
        sort: params.sort || undefined,
      },
    }
  );
  return data.data;
}

export interface RegistrationSearchParams {
  /** Case-insensitive substring match on the team name. */
  search?: string;
  categoryId?: string;
  status?: TeamStatus;
  /** Narrow to one group (hybrid formats); pass null/undefined for all. */
  group?: string | null;
  /** Cap the result set — the team picker only needs a page of matches. */
  limit?: number;
}

/**
 * Server-side registration search. Same endpoint as {@link getRegistrations},
 * but the backend filters by name/category/status/group so a picker never has
 * to load every team of a large tournament into the browser.
 */
export async function searchRegistrations(
  orgId: string,
  eventId: string,
  params: RegistrationSearchParams = {}
): Promise<Team[]> {
  const { data } = await apiClient.get<ApiEnvelope<Team[]>>(
    `/organizations/${orgId}/events/${eventId}/registrations`,
    {
      params: {
        search: params.search?.trim() || undefined,
        category_id: params.categoryId || undefined,
        status: params.status || undefined,
        group: params.group || undefined,
        limit: params.limit || undefined,
      },
    }
  );
  return data.data;
}

/**
 * Enter a team the organizer collected outside the app (WhatsApp, paper, cash).
 * The API approves it on arrival and settles it as paid — see
 * RegistrationController::store.
 */
export async function createRegistration(
  orgId: string,
  eventId: string,
  payload: RegisterTeamPayload
): Promise<Team> {
  const { data } = await apiClient.post<ApiEnvelope<Team>>(
    `/organizations/${orgId}/events/${eventId}/registrations`,
    payload
  );
  return data.data;
}

/** Edit a team's details and roster from the organizer side (typos, late players). */
export async function updateRegistration(
  orgId: string,
  eventId: string,
  teamId: string,
  payload: RegisterTeamPayload
): Promise<Team> {
  const { data } = await apiClient.put<ApiEnvelope<Team>>(
    `/organizations/${orgId}/events/${eventId}/registrations/${teamId}`,
    payload
  );
  return data.data;
}

export async function updateRegistrationStatus(
  orgId: string,
  eventId: string,
  teamId: string,
  status: TeamStatus,
  groupName?: string
): Promise<Team> {
  const { data } = await apiClient.patch<ApiEnvelope<Team>>(
    `/organizations/${orgId}/events/${eventId}/registrations/${teamId}`,
    { status, group_name: groupName }
  );
  return data.data;
}

// ---- Public ----

export interface PublicEventQuery {
  search?: string;
  /** Organizer slug — powers the organizer profile page. */
  org?: string;
  sport?: string;
  status?: EventStatus;
  page?: number;
  per_page?: number;
}

/** The public event catalog. Empty filters are dropped so they stay out of the URL. */
export async function getPublicEvents(
  query: PublicEventQuery = {}
): Promise<Paginated<PublicEventListItem>> {
  const params = Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== "")
  );

  const { data } = await apiClient.get<ApiEnvelope<Paginated<PublicEventListItem>>>(
    "/public/events",
    { params }
  );
  return data.data;
}

export async function getPublicEvent(orgSlug: string, eventSlug: string): Promise<PublicEvent> {
  const { data } = await apiClient.get<ApiEnvelope<PublicEvent>>(
    `/public/events/${orgSlug}/${eventSlug}`
  );
  return data.data;
}

/**
 * One player in a team payload.
 *
 * Documents are nested here rather than sent as a flat list keyed by player_id:
 * a player being created has no id yet, so ownership has to come from position
 * in the payload. The server enforces completeness per row — a row with a name
 * must carry every required field and document, or nothing about it is stored.
 */
export interface TeamPlayerInput {
  id?: string;
  full_name: string;
  jersey_number?: string;
  position?: string;
  photo_url?: string | null;
  /** Answers to the event's player_fields, keyed by field key. */
  custom_fields?: CustomFieldAnswers;
  documents?: TeamDocument[];
}

export interface RegisterTeamPayload {
  /** Which competition category inside the event the team is entering. */
  category_id: string;
  name: string;
  logo_url?: string | null;
  /** Required on the public form; optional for offline entry by the organizer. */
  contact_name: string | null;
  contact_phone: string | null;
  /** Answers to the event's team_fields, keyed by field key. */
  custom_fields?: CustomFieldAnswers;
  /** Optional at registration — the roster can be completed later. `id` marks an existing player when editing. */
  players?: TeamPlayerInput[];
  /** The bench — pelatih, manajer, ofisial. Optional for every participant type. */
  officials?: { id?: string; full_name: string; role?: string | null; photo_url?: string | null }[];
  /** The team's own documents; a player's live on their row above. */
  documents?: TeamDocument[];
  /** Required when the category fee is > 0 and the event's rail is gateway. */
  payment_channel?: string;
  /**
   * Optional. Send only a code the preview accepted — an unpreviewed string is
   * not a code, and the amount the channel picker quoted came from that
   * preview.
   */
  discount_code?: string;
}

export async function registerTeam(
  orgSlug: string,
  eventSlug: string,
  payload: RegisterTeamPayload
): Promise<RegisterTeamResult> {
  const { data } = await apiClient.post<ApiEnvelope<RegisterTeamResult>>(
    `/public/events/${orgSlug}/${eventSlug}/register`,
    payload
  );
  return data.data;
}

// ---- Uploads + participant ----

export async function signUpload(
  fileName: string,
  contentType?: string,
  folder = "documents"
): Promise<UploadSignResult> {
  const { data } = await apiClient.post<ApiEnvelope<UploadSignResult>>("/uploads/sign", {
    file_name: fileName,
    content_type: contentType,
    folder,
  });
  return data.data;
}

/**
 * Upload a registration document — the only way this feature puts files anywhere.
 *
 * Not signUpload: that signs whatever it is handed, checking neither type nor
 * size, so the 5 MB cap and the WebP re-encode would exist only in the browser.
 * This endpoint enforces both server-side and hands back the *stored* file name,
 * which is what the extension check reads — an image renamed by the re-encode
 * must not still claim to be a .png.
 */
export async function uploadDocument(
  file: File,
  folder = "documents"
): Promise<{ file_url: string; file_name: string }> {
  const form = new FormData();
  form.append("file", file);
  form.append("folder", folder);
  const { data } = await apiClient.post<
    ApiEnvelope<{ file_url: string; key: string; file_name: string; size: number }>
  >("/uploads/document", form);
  return { file_url: data.data.file_url, file_name: data.data.file_name };
}

/** Upload an image (already compressed) and get back a directly usable URL. */
export async function uploadImage(file: File, folder = "images"): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  form.append("folder", folder);
  const { data } = await apiClient.post<ApiEnvelope<{ file_url: string; key: string }>>(
    "/uploads/image",
    form
  );
  return data.data.file_url;
}

/** Attach the transfer receipt for a manual registration fee. */
export async function submitTeamProof(teamId: string, paymentProofUrl: string): Promise<Team> {
  const { data } = await apiClient.post<ApiEnvelope<Team>>(`/my-teams/${teamId}/proof`, {
    payment_proof_url: paymentProofUrl,
  });
  return data.data;
}

export async function getMyTeams(): Promise<Team[]> {
  const { data } = await apiClient.get<ApiEnvelope<Team[]>>("/my-teams");
  return data.data;
}

export async function getMyTeam(teamId: string): Promise<Team> {
  const { data } = await apiClient.get<ApiEnvelope<Team>>(`/my-teams/${teamId}`);
  return data.data;
}

export interface UpdateMyTeamPayload {
  name?: string;
  logo_url?: string | null;
  contact_name?: string;
  contact_phone?: string;
  custom_fields?: CustomFieldAnswers;
  /** Every list here is a full replacement: rows with an id are kept, omitted rows are deleted. */
  players?: TeamPlayerInput[];
  officials?: { id?: string; full_name: string; role?: string | null; photo_url?: string | null }[];
  documents?: TeamDocument[];
}

export async function updateMyTeam(teamId: string, payload: UpdateMyTeamPayload): Promise<Team> {
  const { data } = await apiClient.patch<ApiEnvelope<Team>>(`/my-teams/${teamId}`, payload);
  return data.data;
}

export async function withdrawMyTeam(teamId: string): Promise<Team> {
  const { data } = await apiClient.post<ApiEnvelope<Team>>(`/my-teams/${teamId}/withdraw`);
  return data.data;
}

/**
 * Reopen payment for an unpaid registration fee.
 *
 * `discountCode` is read only on the FIRST attempt: once the row carries a
 * discount snapshot the server keeps it and ignores whatever is sent, because
 * reopening payment is the same bill — it must not spend a second quota slot or
 * change what an issued invoice says.
 */
export async function payRegistration(
  teamId: string,
  paymentChannel?: string,
  discountCode?: string
): Promise<PayRegistrationResult> {
  const { data } = await apiClient.post<ApiEnvelope<PayRegistrationResult>>(
    `/my-teams/${teamId}/pay`,
    { payment_channel: paymentChannel, discount_code: discountCode }
  );
  return data.data;
}
