/**
 * The emailed sign-in code for staff (apps/backend/src/routes/secondStep.cjs). After the password,
 * staff enter a 6-digit code sent to their account email; "Remember this device" skips it on this
 * browser for 30 days. Every call carries the Firebase ID token and the session/device cookies.
 */
import { API_BASE_URL } from '@/config/constants';
import { getCSRFToken } from '@/utils/csrfToken';
import { auth } from '@/firebase/app';

export interface EmailCodeState {
  /** e.g. "j***@nem-insurance.com" */
  emailHint: string;
  /** False when the email could not be sent; `error` then says so. */
  sent: boolean;
  /** Seconds until "Send a new code" may be pressed. */
  retryAfterSeconds: number;
  error?: string;
}

export interface EmailCodeResult {
  ok: boolean;
  /** Set when the step is over (code right, remembered device, or no longer needed). */
  done?: boolean;
  code?: string;
  error?: string;
  attemptsLeft?: number;
  state?: EmailCodeState;
}

export const EMAIL_CODE_MESSAGES = {
  incomplete: 'Enter the 6-digit code from the email.',
  notSent: 'We couldn’t send your code. Try again or contact IT.',
  network: 'We could not reach NEM Forms. Check your connection and try again.',
  wrong: 'That code is not right. Check the email and try again.',
};

async function call(path: string, method: 'GET' | 'POST', body?: unknown): Promise<{ status: number; data: Record<string, any> }> {
  const user = auth.currentUser;
  const token = user ? await user.getIdToken() : '';
  const csrfToken = method === 'POST' ? await getCSRFToken().catch(() => '') : '';
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    credentials: 'include',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      ...(csrfToken ? { 'CSRF-Token': csrfToken } : {}),
    },
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

function toState(data: Record<string, any>, fallbackHint = ''): EmailCodeState {
  return {
    emailHint: data.emailHint || fallbackHint,
    sent: data.sent !== false && !data.error,
    retryAfterSeconds: Number(data.retryAfterSeconds) || 0,
    error: data.error || undefined,
  };
}

/** From an /api/exchange-token answer that says `secondStepRequired`. */
export function stateFromExchange(step: Record<string, any> | undefined): EmailCodeState {
  return {
    emailHint: step?.emailHint || '',
    sent: step?.sent === true,
    retryAfterSeconds: Number(step?.retryAfterSeconds) || 0,
    error: step?.sent === true ? undefined : step?.error || EMAIL_CODE_MESSAGES.notSent,
  };
}

/** True when this signed-in staff user still owes the emailed code. */
export async function emailCodeRequired(): Promise<boolean> {
  try {
    const { status, data } = await call('/api/auth/second-step', 'GET');
    return status === 200 && data.required === true;
  } catch {
    return false; // Offline: the backend still refuses staff routes, and the watch brings the screen back.
  }
}

/** Sends a code unless one is waiting (or this browser is remembered). `force`: "Send a new code". */
export async function startEmailCode(force = false): Promise<EmailCodeResult> {
  try {
    const { status, data } = await call(force ? '/api/auth/second-step/resend' : '/api/auth/second-step/start', 'POST');
    if (status === 200 && data.required === false) return { ok: true, done: true };
    if (status === 200) return { ok: true, state: toState(data) };
    return { ok: false, code: data.code, error: data.error || EMAIL_CODE_MESSAGES.notSent, state: toState({ ...data, sent: false }) };
  } catch {
    return { ok: false, error: EMAIL_CODE_MESSAGES.network };
  }
}

export async function verifyEmailCode(code: string, remember: boolean): Promise<EmailCodeResult> {
  try {
    const { status, data } = await call('/api/auth/second-step/verify', 'POST', { code, remember });
    if (status === 200 && data.success) return { ok: true, done: true };
    return { ok: false, code: data.code, error: data.error || EMAIL_CODE_MESSAGES.wrong, attemptsLeft: data.attemptsLeft };
  } catch {
    return { ok: false, error: EMAIL_CODE_MESSAGES.network };
  }
}
