import { apiClient } from "./client";
import { downloadBlob, fileNameFromDisposition } from "@/lib/download";
import type {
  ApiEnvelope,
  Certificate,
  CertificateBatch,
  CertificateField,
  CertificateFieldDef,
  CertificateNumberPreview,
  CertificatePage,
  CertificateRecipients,
  CertificateTemplate,
  CertificateVerification,
} from "@/types/api";

// ---- Templates ----

/**
 * The fields a template may place: the fixed catalogue from
 * config/certificate.php, plus — when `eventId` is given — the questions that
 * event's registration form asks. See the ID card twin for why the event is a
 * lens rather than the template's owner.
 */
export async function getCertificateFields(
  orgId: string,
  eventId?: string
): Promise<CertificateFieldDef[]> {
  const { data } = await apiClient.get<ApiEnvelope<CertificateFieldDef[]>>(
    `/organizations/${orgId}/certificate-fields`,
    { params: eventId ? { event_id: eventId } : undefined }
  );
  return data.data;
}

export async function getCertificateTemplates(orgId: string): Promise<CertificateTemplate[]> {
  const { data } = await apiClient.get<ApiEnvelope<CertificateTemplate[]>>(
    `/organizations/${orgId}/certificate-templates`
  );
  return data.data;
}

export interface CertificateTemplateInput {
  name: string;
  background_url: string;
  orientation: "landscape" | "portrait";
  fields: CertificateField[];
}

export async function createCertificateTemplate(
  orgId: string,
  payload: CertificateTemplateInput
): Promise<CertificateTemplate> {
  const { data } = await apiClient.post<ApiEnvelope<CertificateTemplate>>(
    `/organizations/${orgId}/certificate-templates`,
    payload
  );
  return data.data;
}

export async function updateCertificateTemplate(
  orgId: string,
  templateId: string,
  payload: Partial<CertificateTemplateInput>
): Promise<CertificateTemplate> {
  const { data } = await apiClient.patch<ApiEnvelope<CertificateTemplate>>(
    `/organizations/${orgId}/certificate-templates/${templateId}`,
    payload
  );
  return data.data;
}

export async function deleteCertificateTemplate(orgId: string, templateId: string): Promise<void> {
  await apiClient.delete(`/organizations/${orgId}/certificate-templates/${templateId}`);
}

// ---- Issued certificates ----

/**
 * One page of issued certificates, newest first.
 *
 * Paginated because this list only grows — a fun run hands one to every runner.
 * `meta.total` is the count over the whole filter, so the bulk-zip button can
 * ask "is there anything to pack" without walking the pages.
 */
export async function getCertificates(
  orgId: string,
  params: { eventId?: string; q?: string; page?: number } = {}
): Promise<CertificatePage> {
  const { data } = await apiClient.get<ApiEnvelope<CertificatePage>>(
    `/organizations/${orgId}/certificates`,
    {
      params: {
        ...(params.eventId ? { event_id: params.eventId } : {}),
        ...(params.q ? { q: params.q } : {}),
        ...(params.page && params.page > 1 ? { page: params.page } : {}),
      },
    }
  );
  return data.data;
}

export async function getCertificateRecipients(
  orgId: string,
  eventId: string
): Promise<CertificateRecipients> {
  const { data } = await apiClient.get<ApiEnvelope<CertificateRecipients>>(
    `/organizations/${orgId}/events/${eventId}/certificate-recipients`
  );
  return data.data;
}

export interface GenerateCertificatesPayload {
  certificate_template_id: string;
  award_title: string;
  /**
   * `number` is the hand-typed one for that recipient; omitted or blank means
   * the API mints it from the event's format. Per recipient rather than a batch
   * mode, so one batch can mix three numbered winners with two hundred
   * auto-numbered participants.
   */
  recipients: { type: "team" | "player"; id: string; number?: string }[];
  send_email?: boolean;
}

export async function generateCertificates(
  orgId: string,
  eventId: string,
  payload: GenerateCertificatesPayload
): Promise<Certificate[]> {
  const { data } = await apiClient.post<ApiEnvelope<Certificate[]>>(
    `/organizations/${orgId}/events/${eventId}/certificates`,
    payload
  );
  return data.data;
}

/**
 * Correct the number on an already-issued certificate.
 *
 * The API re-renders the PDF, because the number is printed on the document and
 * encoded in its QR — so this is never just a column edit, and the caller has to
 * invalidate the list it came from.
 */
export async function updateCertificateNumber(
  orgId: string,
  certificateId: string,
  certificateNumber: string
): Promise<Certificate> {
  const { data } = await apiClient.patch<ApiEnvelope<Certificate>>(
    `/organizations/${orgId}/certificates/${certificateId}`,
    { certificate_number: certificateNumber }
  );
  return data.data;
}

/**
 * What a number format would produce, resolved by the server.
 *
 * The token grammar lives in App\Support\CertificateNumber and is deliberately
 * NOT mirrored here: a second copy would drift, and the drift reads as a form
 * promising a number shape the API never issues — the `effective_payment_method`
 * bug again. Same call as `plan-orders/discount-preview` sharing its resolver
 * with checkout.
 *
 * `format` carries two meanings and the API reads them off the key's PRESENCE,
 * so pass it only when previewing text somebody is typing:
 *
 *  - given (blank included) — preview THIS format; blank means the platform
 *    default, because a cleared box is somebody choosing to inherit.
 *  - omitted — what the event is actually configured to issue right now.
 *
 * That is why the payload is optional rather than defaulted to `{}` with a
 * blank format: `{ format: "" }` and `{}` are different questions.
 */
export async function previewCertificateNumber(
  orgId: string,
  eventId: string,
  payload: { format?: string | null; award_title?: string } = {}
): Promise<CertificateNumberPreview> {
  const { data } = await apiClient.post<ApiEnvelope<CertificateNumberPreview>>(
    `/organizations/${orgId}/events/${eventId}/certificate-number-preview`,
    payload
  );
  return data.data;
}

export async function sendCertificate(orgId: string, certificateId: string): Promise<void> {
  await apiClient.post(`/organizations/${orgId}/certificates/${certificateId}/send`);
}

export async function deleteCertificate(orgId: string, certificateId: string): Promise<void> {
  await apiClient.delete(`/organizations/${orgId}/certificates/${certificateId}`);
}

/**
 * The access token lives in memory, so a plain <a href> to the API would 401 —
 * the PDF has to come through apiClient as a blob. Same as the billing docs.
 */
export async function downloadCertificate(orgId: string, certificateId: string): Promise<void> {
  const response = await apiClient.get<Blob>(
    `/organizations/${orgId}/certificates/${certificateId}/download`,
    { responseType: "blob" }
  );

  downloadBlob(
    response.data,
    fileNameFromDisposition(response.headers["content-disposition"], "sertifikat.pdf")
  );
}

// ---- Bulk download ----

/**
 * Queue a zip of every issued certificate, optionally narrowed to one event,
 * and get back the id to poll.
 *
 * 202, never a finished file: pulling 500 PDFs out of the bucket runs for
 * minutes, and the API container serves every other request single-process
 * while it does. The server picks the rows from the organization's own
 * certificates — the client sends a filter, never a list of ids.
 */
/**
 * Pack the certificates the list is currently showing.
 *
 * Takes the same filters `getCertificates` does, because the button's label and
 * its `disabled` both read `meta.total` — which is the count over those
 * filters. A zip packed from anything wider would hand over files the screen
 * never claimed to be about.
 */
export async function zipCertificates(
  orgId: string,
  filters: { eventId?: string; q?: string } = {}
): Promise<{ batch_id: string; total: number }> {
  const { data } = await apiClient.post<ApiEnvelope<{ batch_id: string; total: number }>>(
    `/organizations/${orgId}/certificates/zip`,
    {
      ...(filters.eventId ? { event_id: filters.eventId } : {}),
      ...(filters.q ? { q: filters.q } : {}),
    }
  );
  return data.data;
}

export async function getCertificateZipBatch(
  orgId: string,
  batchId: string
): Promise<CertificateBatch> {
  const { data } = await apiClient.get<ApiEnvelope<CertificateBatch>>(
    `/organizations/${orgId}/certificate-batches/${batchId}`
  );
  return data.data;
}

/** Save the finished zip. Blob through apiClient, for the reason above. */
export async function downloadCertificateZipBatch(orgId: string, batchId: string): Promise<void> {
  const response = await apiClient.get<Blob>(
    `/organizations/${orgId}/certificate-batches/${batchId}/download`,
    { responseType: "blob" }
  );

  downloadBlob(
    response.data,
    fileNameFromDisposition(response.headers["content-disposition"], "sertifikat.zip")
  );
}

// ---- Public ----

/**
 * Verify one certificate by its number.
 *
 * Encoded SEGMENT BY SEGMENT, deliberately: a number can contain slashes now
 * that organizers set their own format (`001/JUARA/XII/2026`), and
 * `encodeURIComponent` on the whole string turns those into `%2F` — which
 * proxies and PHP decode inconsistently, so the request arrives at a route that
 * cannot match it. Splitting keeps the slashes as real path separators, which is
 * what the API's catch-all route is written for, while still escaping anything
 * else inside a segment.
 */
export async function verifyCertificate(number: string): Promise<CertificateVerification> {
  const path = number.split("/").map(encodeURIComponent).join("/");

  const { data } = await apiClient.get<ApiEnvelope<CertificateVerification>>(
    `/public/certificates/${path}`
  );
  return data.data;
}
