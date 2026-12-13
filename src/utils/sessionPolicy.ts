/**
 * When a signed-in person is signed out for being away, and how they get back to what they were doing.
 *
 * - Away means no key press, typing, tap, click, scroll or pointer movement in ANY open tab of
 *   the site. The last activity time is shared through localStorage, so a tab left open in the
 *   background never signs out someone who is busy in another tab.
 * - Staff are signed out after 30 minutes away; customers and brokers after 60.
 * - A warning with a countdown appears 2 minutes before. "Stay signed in" keeps them signed in.
 * - Before signing out, open forms are saved (encrypted on the device) and the page is noted, so
 *   signing back in returns them to the same form and step with their answers.
 *
 * The backend has its own, longer limits (src/lib/sessions.cjs: 2 hours idle, 12 hours in all),
 * and Firebase keeps a signed-in tab signed in until it is closed, so this timer is what decides.
 */
import { isAdminRole } from './roleNormalization';

export const STAFF_IDLE_LIMIT_MS = 30 * 60 * 1000;
export const CUSTOMER_IDLE_LIMIT_MS = 60 * 60 * 1000;
export const IDLE_WARNING_MS = 2 * 60 * 1000;

/** localStorage key holding the last activity time (ms) across tabs. */
export const LAST_ACTIVITY_KEY = 'nem_last_activity';
/** sessionStorage key for where to go after signing back in. */
export const RETURN_AFTER_SIGN_IN_KEY = 'nem_return_after_sign_in';
const RETURN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function idleLimitFor(role: string | null | undefined): number {
  return isAdminRole(role ?? undefined) ? STAFF_IDLE_LIMIT_MS : CUSTOMER_IDLE_LIMIT_MS;
}

export type IdleState = 'active' | 'warning' | 'expired';

/** Where the session stands `now`, given the last activity anywhere and the limit. */
export function idleState(lastActivity: number, now: number, limit: number): IdleState {
  const idle = now - lastActivity;
  if (idle >= limit) return 'expired';
  if (idle >= limit - IDLE_WARNING_MS) return 'warning';
  return 'active';
}

export function readSharedActivity(): number {
  try {
    const value = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

export function writeSharedActivity(at: number): void {
  try {
    localStorage.setItem(LAST_ACTIVITY_KEY, String(at));
  } catch {
    /* private mode: this tab still keeps its own time */
  }
}

export interface ReturnAfterSignIn {
  path: string;
  /** The form whose draft should be opened straight away (useFormDraft's form type). */
  formType?: string;
  at: number;
}

export function saveReturnAfterSignIn(target: Omit<ReturnAfterSignIn, 'at'>, now = Date.now()): void {
  try {
    sessionStorage.setItem(RETURN_AFTER_SIGN_IN_KEY, JSON.stringify({ ...target, at: now }));
  } catch {
    /* nothing to restore later; the draft is still on the device */
  }
}

/** The page to return to (once), if it is recent and on this site. */
export function takeReturnAfterSignIn(now = Date.now()): ReturnAfterSignIn | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(RETURN_AFTER_SIGN_IN_KEY);
    sessionStorage.removeItem(RETURN_AFTER_SIGN_IN_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ReturnAfterSignIn;
    if (typeof parsed?.path !== 'string' || !parsed.path.startsWith('/') || parsed.path.startsWith('//')) return null;
    if (typeof parsed.at !== 'number' || now - parsed.at > RETURN_MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** "1:45" for the countdown. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
