/**
 * Adding and looking after staff accounts (apps/backend/src/routes/users.cjs). Requests carry the
 * Firebase ID token, so they work where the browser blocks the session cookie.
 */
import { API_BASE_URL } from '../config/constants';
import { auth } from '../firebase/app';

export type StaffRole = 'claims' | 'compliance' | 'admin' | 'super admin';

export interface AddStaffRequest {
  fullName: string;
  email: string;
  role: StaffRole;
  department: string;
  claimAccessAll?: boolean;
  assignedClaimCollections?: string[];
  /** Give an existing customer or broker account the staff role instead of refusing. */
  convertExisting?: boolean;
}

export interface StaffApiResult {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  emailSent?: boolean;
  emailError?: string | null;
  converted?: boolean;
  existingRole?: string;
  existingName?: string;
  expiresAt?: number;
  user?: { uid: string; email: string; role: string; department?: string; expiresAt?: number };
}

async function send(path: string, method: string, body?: unknown): Promise<StaffApiResult> {
  const token = await auth.currentUser?.getIdToken().catch(() => undefined);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, code: 'NETWORK_ERROR', error: 'We could not reach the server. Check your connection and try again.' };
  }
  const data = await response.json().catch(() => ({}));
  return { ...data, ok: response.ok && data.success !== false, status: response.status };
}

export const addStaff = (request: AddStaffRequest) => send('/api/users/create', 'POST', request);

/** A new temporary password by email (a lost or expired invite, or a forgotten password). */
export const resendTemporaryPassword = (userId: string) => send(`/api/users/${encodeURIComponent(userId)}/resend-invite`, 'POST', {});

export const setAccountDisabled = (userId: string, disabled: boolean) =>
  send(`/api/users/${encodeURIComponent(userId)}/status`, 'PUT', { disabled });
