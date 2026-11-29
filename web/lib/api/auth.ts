import { apiClient } from "./client";
import type { DashboardMode } from "@/lib/hooks/use-dashboard-mode";
import type { ApiEnvelope, AuthTokenResponse, AuthUser } from "@/types/api";

export interface RegisterPayload {
  full_name: string;
  email: string;
  /** Required by the API: how we reach the organizer / team manager. */
  phone: string;
  password: string;
  password_confirmation: string;
  /** Which dashboard the account starts (and keeps landing) in. */
  default_mode?: DashboardMode;
}

export async function register(payload: RegisterPayload): Promise<AuthTokenResponse> {
  const { data } = await apiClient.post<ApiEnvelope<AuthTokenResponse>>("/auth/register", payload);
  return data.data;
}

export async function login(email: string, password: string): Promise<AuthTokenResponse> {
  const { data } = await apiClient.post<ApiEnvelope<AuthTokenResponse>>("/auth/login", {
    email,
    password,
  });
  return data.data;
}

export async function logout(): Promise<void> {
  await apiClient.post("/auth/logout");
}

export async function me(): Promise<AuthUser> {
  const { data } = await apiClient.get<ApiEnvelope<AuthUser>>("/auth/me");
  return data.data;
}

/** Remembers the dashboard the next login should open in. */
export async function updateDefaultMode(
  default_mode: AuthUser["default_mode"]
): Promise<AuthUser> {
  const { data } = await apiClient.patch<ApiEnvelope<AuthUser>>("/auth/preferences", {
    default_mode,
  });
  return data.data;
}

export interface ChangePasswordPayload {
  current_password: string;
  password: string;
  password_confirmation: string;
}

/**
 * Change the signed-in user's password. The server signs every *other* device
 * out and reports how many — this session's token stays valid, so there is
 * nothing to re-store here.
 */
/**
 * Edit the signed-in user's own name and phone.
 *
 * Email is not in the payload and the API refuses it: it is the login itself
 * and the key invites are matched on, so changing it needs a verification
 * flow rather than a text field.
 *
 * The response is the full `me()` shape, so the caller can restash it — a
 * narrower one would drop `operating`/`account_types` and the shell would
 * re-read the account as having no events.
 */
export async function updateProfile(payload: {
  full_name: string;
  phone: string;
}): Promise<AuthUser> {
  const { data } = await apiClient.patch<ApiEnvelope<AuthUser>>("/auth/profile", payload);
  return data.data;
}

export async function changePassword(
  payload: ChangePasswordPayload
): Promise<{ message: string; revoked: number }> {
  const { data } = await apiClient.patch<ApiEnvelope<{ revoked_sessions: number }>>(
    "/auth/password",
    payload
  );
  return { message: data.message, revoked: data.data.revoked_sessions };
}

export async function forgotPassword(email: string): Promise<string> {
  const { data } = await apiClient.post<ApiEnvelope<null>>("/auth/forgot-password", { email });
  return data.message;
}

export interface ResetPasswordPayload {
  token: string;
  email: string;
  password: string;
  password_confirmation: string;
}

export async function resetPassword(payload: ResetPasswordPayload): Promise<string> {
  const { data } = await apiClient.post<ApiEnvelope<null>>("/auth/reset-password", payload);
  return data.message;
}
