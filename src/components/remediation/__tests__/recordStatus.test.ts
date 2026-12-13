import { describe, expect, it } from 'vitest';
import { batchesSummary, countGroups, describeBatch, describeRecord } from '../recordStatus';

const now = new Date(2026, 11, 8, 12);
const day = (d: number) => new Date(2026, 11, d, 9);

describe('describeRecord', () => {
  it('gives every stored status one plain label and the right action', () => {
    const cases: Array<[string, string, string | null]> = [
      ['pending', 'Not sent yet', 'send'],
      ['email_failed', "Email didn't send", 'send'],
      ['email_sent', 'Waiting for customer', 'resend'],
      ['link_expired', 'Link expired', 'resend'],
      ['review_required', 'Needs review', 'review'],
      ['verified', 'Confirmed', null],
      ['approved', 'Confirmed', null],
      ['rejected', "Didn't match", 'resend'],
      ['verification_failed', "Didn't match", 'resend'],
    ];
    for (const [status, label, action] of cases) {
      const d = describeRecord({ status: status as never }, now);
      expect([status, d.label, d.action]).toEqual([status, label, action]);
    }
  });

  it('shows a sent link whose date has passed as expired, even before the server marks it', () => {
    const d = describeRecord({ status: 'email_sent', tokenExpiresAt: day(5) as never }, now);
    expect(d.label).toBe('Link expired');
    expect(d.detail).toBe('Expired 5 Dec without a reply');
  });

  it('says when the link went out, how often, and the tries used', () => {
    const d = describeRecord({ status: 'email_sent', emailSentAt: day(3), resendCount: 1, verificationAttempts: 2, tokenExpiresAt: day(20) as never }, now);
    expect(d.detail).toBe('Link sent 3 Dec (sent 2 times) · 2 of 3 tries used');
  });

  it('explains a review in words, with the similarity', () => {
    expect(describeRecord({ status: 'review_required', nameMatchScore: 62 }, now).detail).toBe('Name on the record is 62% similar to the policy');
  });

  it('says who decided an approved or rejected record', () => {
    expect(describeRecord({ status: 'approved', reviewedAt: day(4) }, now).detail).toBe('Approved by staff 4 Dec');
    expect(describeRecord({ status: 'rejected', reviewedAt: day(4) }, now).detail).toBe('Rejected by staff 4 Dec');
  });
});

describe('countGroups', () => {
  it('puts every record in exactly one group', () => {
    const counts = countGroups([{ status: 'verified' }, { status: 'approved' }, { status: 'review_required' }, { status: 'pending' }], now);
    expect(counts.Confirmed).toBe(2);
    expect(counts['Needs review']).toBe(1);
    expect(counts['Not sent yet']).toBe(1);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(4);
  });
});

describe('describeBatch', () => {
  const batch = { totalRecords: 10, verifiedCount: 0, failedCount: 0, pendingCount: 0, reviewRequiredCount: 0 };
  it('works the state out from the counters', () => {
    expect(describeBatch({ ...batch, totalRecords: 0 }).label).toBe('Empty');
    expect(describeBatch({ ...batch, pendingCount: 10 }).label).toBe('Not sent yet');
    expect(describeBatch({ ...batch, verifiedCount: 3 }).label).toBe('Waiting for customers');
    expect(describeBatch({ ...batch, verifiedCount: 3, reviewRequiredCount: 1 }).label).toBe('Needs review');
    expect(describeBatch({ ...batch, verifiedCount: 7, failedCount: 3 }).label).toBe('Finished');
  });
});

describe('batchesSummary', () => {
  it('reads as one line', () => {
    expect(batchesSummary([
      { totalRecords: 12, verifiedCount: 5, reviewRequiredCount: 0 },
      { totalRecords: 14, verifiedCount: 3, reviewRequiredCount: 1 },
    ])).toBe('2 batches · 26 customers · 8 confirmed (31%) · 1 needs review');
    expect(batchesSummary([])).toBe('0 batches · 0 customers · 0 confirmed');
  });
});
