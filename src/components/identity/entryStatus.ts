import type { IdentityEntry } from '@/types/remediation';
import { toDateSafe } from '@/utils/toDateSafe';

/**
 * One plain status per person on an identity list, for staff and brokers. Replaces two columns
 * ("Status" and "Verification details") that disagreed with each other and showed "0 fields
 * matched" next to confirmed people. Pure, so it is unit-tested.
 */
export type EntryTone = 'neutral' | 'waiting' | 'good' | 'bad' | 'warn';
export type EntryAction = 'resend' | null;

export interface EntryDescription {
  /** Short label, e.g. "Waiting for customer". Also the filter group. */
  label: string;
  tone: EntryTone;
  /** One line of plain detail, e.g. "Link sent 3 Dec · 1 of 3 tries used". */
  detail: string;
  /** Row action: send a new link (also gives the customer fresh tries). */
  action: EntryAction;
  actionLabel: string | null;
}

export const MAX_TRIES = 3;

export const STATUS_GROUPS = ['Not sent yet', 'Waiting for customer', 'Link expired', 'Confirmed', "Didn't match", "Email didn't send"] as const;

type DateLike = Date | string | number | { toDate: () => Date } | { _seconds: number } | { seconds: number } | null | undefined;

export function toDate(value: DateLike): Date | null {
  return toDateSafe(value);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "3 Dec", or "3 Dec 2025" when not this year. */
export function shortDate(d: Date | null, now: Date = new Date()): string {
  if (!d) return '';
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

export function describeEntry(entry: Pick<IdentityEntry, 'status'> & Partial<IdentityEntry>, now = new Date()): EntryDescription {
  const sent = toDate(entry.linkSentAt as DateLike);
  const expires = toDate(entry.tokenExpiresAt as DateLike);
  const tries = Number(entry.verificationAttempts) || 0;
  const resends = Number(entry.resendCount) || 0;
  const sentText = sent ? `Link sent ${shortDate(sent, now)}${resends > 0 ? ` (sent ${resends + 1} times)` : ''}` : 'Link sent';

  switch (entry.status) {
    case 'pending':
      return { label: 'Not sent yet', tone: 'neutral', detail: 'No link sent to this person yet', action: null, actionLabel: null };
    case 'verified': {
      const at = toDate(entry.verifiedAt as DateLike);
      return { label: 'Confirmed', tone: 'good', detail: at ? `Confirmed ${shortDate(at, now)}` : 'Confirmed', action: null, actionLabel: null };
    }
    case 'email_failed':
      return { label: "Email didn't send", tone: 'warn', detail: 'Check the email address, then try again', action: 'resend', actionLabel: 'Try again' };
    case 'verification_failed':
    case 'failed':
      if (entry.status === 'verification_failed' && tries < MAX_TRIES) {
        // Entries the old code closed after one failed try; the customer can still use the link.
        return { label: 'Waiting for customer', tone: 'waiting', detail: `${sentText} · ${tries} of ${MAX_TRIES} tries used`, action: 'resend', actionLabel: 'Resend link' };
      }
      return {
        label: "Didn't match", tone: 'bad',
        detail: `All ${MAX_TRIES} tries used. See why`,
        action: 'resend', actionLabel: 'Send new link',
      };
    case 'link_sent':
    default:
      if (expires && expires.getTime() < now.getTime()) {
        return { label: 'Link expired', tone: 'warn', detail: `Expired ${shortDate(expires, now)} without a reply`, action: 'resend', actionLabel: 'Send new link' };
      }
      return {
        label: 'Waiting for customer', tone: 'waiting',
        detail: tries > 0 ? `${sentText} · ${tries} of ${MAX_TRIES} tries used` : sentText,
        action: 'resend', actionLabel: 'Resend link',
      };
  }
}

export const TONE_CLASSES: Record<EntryTone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  waiting: 'bg-warning-soft text-warning-strong',
  good: 'bg-success-soft text-success',
  bad: 'bg-destructive-soft text-destructive-strong',
  warn: 'bg-warning-soft text-warning-strong',
};
