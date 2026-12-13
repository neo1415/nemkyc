/** Plain words for the events log: what happened, its colour, and a one-line "what". */

type Tone = 'success' | 'danger' | 'warning' | 'neutral';

export interface EventLike {
  action: string;
  targetType?: string;
  targetId?: string;
  targetName?: string | null;
  responseStatus?: number | null;
  details?: Record<string, unknown> | null;
}

const LABELS: Record<string, string> = {
  login: 'Signed in',
  'failed-login': 'Sign-in failed',
  'login-blocked': 'Sign-in stopped',
  logout: 'Signed out',
  register: 'Account created',
  'password-change': 'Password changed',
  'password-reset-by-admin': 'Password reset by admin',
  'password-reset-requested': 'Password reset email',
  'password-reset-completed': 'Password reset',
};

const TONES: Record<string, Tone> = {
  approve: 'success',
  reject: 'danger',
  delete: 'danger',
  'failed-login': 'danger',
  'login-blocked': 'warning',
};

/** True when the server refused the request the row records. */
export const wasRefused = (event: EventLike) => typeof event.responseStatus === 'number' && event.responseStatus >= 400;

export function eventLabel(event: EventLike): string {
  const known = LABELS[event.action];
  const text = known ?? String(event.action || '').replace(/[-_]+/g, ' ');
  const label = text ? text.charAt(0).toUpperCase() + text.slice(1) : '—';
  return wasRefused(event) && event.action !== 'failed-login' && event.action !== 'login-blocked' ? `${label} (refused)` : label;
}

export function eventTone(event: EventLike): Tone {
  if (TONES[event.action]) return TONES[event.action];
  return wasRefused(event) ? 'warning' : 'neutral';
}

const METHODS: Record<string, string> = {
  password: 'with email and password',
  'google.com': 'with Google',
};

/** The "What" column: for sign-in rows, how or why; otherwise the target as before. */
export function eventSummary(event: EventLike): string {
  const details = event.details || {};
  const reasonText = typeof details.reasonText === 'string' ? details.reasonText : '';
  switch (event.action) {
    case 'login': {
      const method = METHODS[String(details.loginMethod)] ?? '';
      const twoStep = details.secondFactor ? ' and two-step code' : '';
      return method ? `Signed in ${method}${twoStep}` : 'Signed in';
    }
    case 'failed-login':
      return reasonText || 'Sign-in did not work';
    case 'login-blocked':
      return reasonText || 'Sign-in refused';
    case 'logout':
      return 'Signed out';
    case 'password-reset-by-admin':
      return event.targetName ? `Temporary password sent to ${event.targetName}` : 'Temporary password sent';
    case 'password-reset-completed':
      return 'New password set from the emailed link';
    case 'password-change':
      return wasRefused(event) ? 'Password not changed' : 'Changed their own password';
    default:
      break;
  }
  if (event.targetType === 'email') return `Email to ${event.targetId}`;
  if (typeof details.formType === 'string' && details.formType) return details.formType;
  const id = String(event.targetId || '');
  return `${event.targetType || 'item'}: ${id.length > 12 ? `${id.substring(0, 12)}...` : id}`;
}
