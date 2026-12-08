import type { BatchSummary, RemediationRecord } from '@/types/remediation';
import { MAX_TRIES, shortDate, toDate, type EntryTone } from '@/components/identity/entryStatus';

/**
 * One plain status per customer in a remediation batch, and one per batch, for staff.
 * Same words and colours as the identity lists (entryStatus.ts). Pure, so it is unit-tested.
 */
export type RecordAction = 'send' | 'resend' | 'review' | null;

export interface RecordDescription {
  /** Short label, e.g. "Needs review". Also the filter group. */
  label: RecordGroup;
  tone: EntryTone;
  /** One line of plain detail, e.g. "Link sent 3 Dec · 1 of 3 tries used". */
  detail: string;
  action: RecordAction;
  actionLabel: string | null;
}

/** Filter groups, in the order staff work through them. */
export const RECORD_GROUPS = [
  'Needs review', 'Waiting for customer', 'Link expired', 'Not sent yet', "Email didn't send", 'Confirmed', "Didn't match",
] as const;
export type RecordGroup = typeof RECORD_GROUPS[number];

type DateValue = Parameters<typeof toDate>[0];
const dateOf = (value: unknown) => toDate(value as DateValue);

export function describeRecord(
  record: Pick<RemediationRecord, 'status'> & Partial<RemediationRecord>,
  now: Date = new Date(),
): RecordDescription {
  const tries = Number(record.verificationAttempts) || 0;
  const resends = Number(record.resendCount) || 0;
  const sent = dateOf(record.emailSentAt);
  const expires = dateOf(record.tokenExpiresAt);
  const reviewed = dateOf(record.reviewedAt);
  const score = typeof record.nameMatchScore === 'number' ? record.nameMatchScore : null;
  const sentText = `${sent ? `Link sent ${shortDate(sent, now)}` : 'Link sent'}${resends > 0 ? ` (sent ${resends + 1} times)` : ''}`;
  const expired = { label: 'Link expired' as const, tone: 'warn' as const, action: 'resend' as const, actionLabel: 'Send new link' };

  switch (record.status) {
    case 'pending':
      return { label: 'Not sent yet', tone: 'neutral', detail: 'No email sent to this customer yet', action: 'send', actionLabel: 'Send link' };
    case 'email_failed':
      return { label: "Email didn't send", tone: 'warn', detail: 'Check the email address, then try again', action: 'send', actionLabel: 'Try again' };
    case 'link_expired':
      return { ...expired, detail: expires ? `Expired ${shortDate(expires, now)} without a reply` : 'Expired without a reply' };
    case 'review_required':
      return {
        label: 'Needs review', tone: 'warn',
        detail: score === null ? 'The name on the record differs from the policy' : `Name on the record is ${score}% similar to the policy`,
        action: 'review', actionLabel: 'Review',
      };
    case 'verified': {
      const at = dateOf(record.verifiedAt);
      return { label: 'Confirmed', tone: 'good', detail: at ? `Confirmed ${shortDate(at, now)}` : 'Confirmed', action: null, actionLabel: null };
    }
    case 'approved':
      return { label: 'Confirmed', tone: 'good', detail: reviewed ? `Approved by staff ${shortDate(reviewed, now)}` : 'Approved by staff', action: null, actionLabel: null };
    case 'rejected':
      return {
        label: "Didn't match", tone: 'bad',
        detail: reviewed ? `Rejected by staff ${shortDate(reviewed, now)}` : 'Rejected by staff',
        action: 'resend', actionLabel: 'Send new link',
      };
    case 'verification_failed':
      return { label: "Didn't match", tone: 'bad', detail: `All ${MAX_TRIES} tries used`, action: 'resend', actionLabel: 'Send new link' };
    case 'email_sent':
    default:
      if (expires && expires.getTime() < now.getTime()) {
        return { ...expired, detail: `Expired ${shortDate(expires, now)} without a reply` };
      }
      return {
        label: 'Waiting for customer', tone: 'waiting',
        detail: tries > 0 ? `${sentText} · ${tries} of ${MAX_TRIES} tries used` : sentText,
        action: 'resend', actionLabel: 'Resend link',
      };
  }
}

/** How many customers fall in each group, for the filter chips. */
export function countGroups(records: Array<Pick<RemediationRecord, 'status'> & Partial<RemediationRecord>>, now = new Date()) {
  const counts = Object.fromEntries(RECORD_GROUPS.map((group) => [group, 0])) as Record<RecordGroup, number>;
  for (const record of records) counts[describeRecord(record, now).label] += 1;
  return counts;
}

export interface BatchDescription {
  label: 'Empty' | 'Needs review' | 'Finished' | 'Not sent yet' | 'Waiting for customers';
  tone: EntryTone;
}

/** The batch's state, worked out from its counters (the stored status can be out of date). */
export function describeBatch(batch: Pick<BatchSummary, 'totalRecords' | 'verifiedCount' | 'failedCount' | 'pendingCount'> & { reviewRequiredCount?: number }): BatchDescription {
  const total = batch.totalRecords || 0;
  const review = batch.reviewRequiredCount || 0;
  if (total === 0) return { label: 'Empty', tone: 'neutral' };
  if (review > 0) return { label: 'Needs review', tone: 'warn' };
  if ((batch.verifiedCount || 0) + (batch.failedCount || 0) >= total) return { label: 'Finished', tone: 'good' };
  if ((batch.pendingCount || 0) >= total) return { label: 'Not sent yet', tone: 'neutral' };
  return { label: 'Waiting for customers', tone: 'waiting' };
}

/** "3 batches · 26 customers · 8 confirmed (31%) · 1 needs review" */
export function batchesSummary(batches: Array<Pick<BatchSummary, 'totalRecords' | 'verifiedCount'> & { reviewRequiredCount?: number }>): string {
  const customers = batches.reduce((sum, b) => sum + (b.totalRecords || 0), 0);
  const confirmed = batches.reduce((sum, b) => sum + (b.verifiedCount || 0), 0);
  const review = batches.reduce((sum, b) => sum + (b.reviewRequiredCount || 0), 0);
  const parts = [
    `${batches.length} ${batches.length === 1 ? 'batch' : 'batches'}`,
    `${customers.toLocaleString()} ${customers === 1 ? 'customer' : 'customers'}`,
    `${confirmed.toLocaleString()} confirmed${customers > 0 ? ` (${Math.round((confirmed / customers) * 100)}%)` : ''}`,
  ];
  if (review > 0) parts.push(`${review.toLocaleString()} ${review === 1 ? 'needs' : 'need'} review`);
  return parts.join(' · ');
}
