import { describe, expect, it } from 'vitest';
import { describeEntry } from '../entryStatus';

const now = new Date('2026-12-07T12:00:00Z');
const future = new Date('2026-12-20T00:00:00Z');

describe('identity list status wording', () => {
  it('one plain label per state', () => {
    expect(describeEntry({ status: 'pending' }, now).label).toBe('Not sent yet');
    expect(describeEntry({ status: 'link_sent', tokenExpiresAt: future }, now).label).toBe('Waiting for customer');
    expect(describeEntry({ status: 'verified', verifiedAt: new Date('2026-12-03') }, now)).toMatchObject({ label: 'Confirmed', detail: 'Confirmed 3 Dec', action: null });
    expect(describeEntry({ status: 'email_failed' }, now)).toMatchObject({ label: "Email didn't send", actionLabel: 'Try again' });
  });

  it('shows tries used and resends while waiting', () => {
    const d = describeEntry({ status: 'link_sent', linkSentAt: new Date('2026-12-01'), resendCount: 1, verificationAttempts: 2, tokenExpiresAt: future }, now);
    expect(d.detail).toBe('Link sent 1 Dec (sent 2 times) · 2 of 3 tries used');
    expect(d.actionLabel).toBe('Resend link');
  });

  it('says when a link expired, with Firestore-style timestamps', () => {
    const d = describeEntry({ status: 'link_sent', tokenExpiresAt: { _seconds: Date.parse('2026-12-01T00:00:00Z') / 1000 } as never }, now);
    expect(d).toMatchObject({ label: 'Link expired', actionLabel: 'Send new link' });
  });

  it('only calls it a mismatch when all tries are used; older one-try lock-outs show as waiting', () => {
    expect(describeEntry({ status: 'verification_failed', verificationAttempts: 3 }, now)).toMatchObject({ label: "Didn't match", tone: 'bad', actionLabel: 'Send new link' });
    expect(describeEntry({ status: 'failed' }, now).label).toBe("Didn't match");
    expect(describeEntry({ status: 'verification_failed', verificationAttempts: 1 }, now).label).toBe('Waiting for customer');
  });

  it('adds the year only for other years', () => {
    expect(describeEntry({ status: 'verified', verifiedAt: new Date('2025-03-02') }, now).detail).toBe('Confirmed 2 Mar 2025');
  });
});
