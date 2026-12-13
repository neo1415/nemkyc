import { API_BASE_URL } from '@/config/constants';
import { getGuestSessionHeaders } from '@/utils/guestSession';
import type { GuestIdentity } from '@/components/auth/GuestIdentityDialog';

/**
 * The optional account for a guest (audit L-01). A guest's form is sent without an account. If they
 * want one, we email a one-time link; the account is created only when they open it.
 */

const post = async (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

/** Emails the "create your account" link to the address the guest sent their form with. */
export async function requestGuestAccountLink(guest: GuestIdentity): Promise<void> {
  const response = await post('/api/public/guest-account', guest, await getGuestSessionHeaders());
  if (!response.ok) throw new Error('We could not send the link. Please try again.');
}

export type AccountLinkOutcome =
  /** New account (or one that never chose a password): go and choose a password. */
  | { next: 'set-password'; setPasswordUrl: string }
  /** The email already had an account: the forms are now in it. */
  | { next: 'sign-in' };

/** Uses the token from the emailed link. Throws with a plain message when the link is no good. */
export async function confirmGuestAccountLink(token: string): Promise<AccountLinkOutcome> {
  const response = await post('/api/public/guest-account/confirm', { token });
  const body = await response.json().catch(() => null);
  if (response.ok && body?.next === 'set-password' && typeof body.setPasswordUrl === 'string') {
    return { next: 'set-password', setPasswordUrl: body.setPasswordUrl };
  }
  if (response.ok && body?.next === 'sign-in') return { next: 'sign-in' };
  throw new Error(
    body?.code === 'LINK_INVALID'
      ? 'This link has expired or was already used.'
      : 'We could not set up your account right now. Please try again later.',
  );
}
