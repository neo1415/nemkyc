import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import {
  claimBucket,
  dashboardCollectionsForRole,
  summariseSubmissions,
  type SubmissionRecord,
} from '../utils/submissionStats';
import { SUBMISSION_COLLECTIONS } from '../config/submissionCatalog';

// "Now" is 8 Dec 2026, 10:00 Lagos time (09:00 UTC). The chart covers Jul..Dec 2026.
const NOW = new Date('2026-12-08T09:00:00Z');
const at = (iso: string) => Timestamp.fromDate(new Date(iso));
const claim = (step: string) => ({ claim: { step } });

/**
 * Ten submissions. The right answers, worked out by hand:
 *   KYC 2 (Individual-kyc-form, corporate-kyc-form); CDD 2 (agentsCDD, brokers-kyc);
 *   NFIU 1 (individual-nfiu-form); claims 5 (incl. livestock and smart-motorist, which the old
 *   hand-written lists missed). Total 10.
 *   Claims: pending = registered, offer_issued (offer not yet accepted), legacy 'processing' = 3;
 *   approved = payment_confirmed = 1; declined = 1 (counted in neither).
 *   Months (Lagos): Dec 4 (incl. 00:30 WAT on 1 Dec, which is 30 Nov in UTC), Nov 3, Oct 1,
 *   Jul 1; one record in May 2026 is outside the six months. Dates are read from Timestamps,
 *   ISO strings and the old "dd/mm/yyyy" text.
 */
const records: SubmissionRecord[] = [
  { id: 'k1', collection: 'Individual-kyc-form', data: { submittedAt: at('2026-12-05T10:00:00Z') } },
  { id: 'k2', collection: 'corporate-kyc-form', data: { createdAt: '02/11/2026' } }, // 2 Nov, not 11 Feb
  { id: 'c1', collection: 'agentsCDD', data: { timestamp: at('2026-11-20T10:00:00Z') } },
  { id: 'c2', collection: 'brokers-kyc', data: { timestamp: '2026-10-03T10:00:00.000Z' } },
  { id: 'n1', collection: 'individual-nfiu-form', data: { submittedAt: at('2026-11-30T23:30:00Z') } }, // 1 Dec 00:30 WAT
  { id: 'm1', collection: 'motor-claims', data: { ...claim('registered'), status: 'pending', submittedAt: at('2026-12-07T08:00:00Z') } },
  { id: 'l1', collection: 'livestock-claims', data: { ...claim('offer_issued'), status: 'approved', submittedAt: at('2026-12-01T12:00:00Z') } },
  { id: 's1', collection: 'smart-motorist-protection-claims', data: { status: 'processing', submittedAt: at('2026-11-15T12:00:00Z') } },
  { id: 'f1', collection: 'fire-special-perils-claims', data: { ...claim('payment_confirmed'), status: 'approved', submittedAt: at('2026-07-01T12:00:00Z') } },
  { id: 'b1', collection: 'burglary-claims', data: { ...claim('declined'), status: 'rejected', submittedAt: at('2026-05-01T12:00:00Z') } },
];

describe('admin dashboard submission numbers', () => {
  const stats = summariseSubmissions(records, NOW);

  it('counts every form family, including NFIU and the claim types the old lists missed', () => {
    expect(stats).toMatchObject({ kycForms: 2, cddForms: 2, nfiuForms: 1, claimsForms: 5, totalSubmissions: 10 });
  });

  it('pending and approved follow the claim lifecycle (an offer is not an approval)', () => {
    expect(stats.pendingClaims).toBe(3);
    expect(stats.approvedClaims).toBe(1);
  });

  it('buckets months in Lagos time over the last six months', () => {
    expect(stats.monthlyData).toEqual([
      { month: 'Jul', submissions: 1 },
      { month: 'Aug', submissions: 0 },
      { month: 'Sep', submissions: 0 },
      { month: 'Oct', submissions: 1 },
      { month: 'Nov', submissions: 3 },
      { month: 'Dec', submissions: 4 },
    ]);
  });

  it('recent submissions are the five newest across all collections', () => {
    expect(stats.recentSubmissions.map(r => r.id)).toEqual(['m1', 'k1', 'l1', 'n1', 'c1']);
  });

  it('legacy claims without a lifecycle block keep their old meaning', () => {
    expect(claimBucket({ status: 'approved' })).toBe('approved');
    expect(claimBucket({ status: 'rejected' })).toBe('declined');
    expect(claimBucket({ status: 'awaiting_info' })).toBe('pending');
  });

  it('a submission with no readable date is still counted, just not charted', () => {
    const s = summariseSubmissions([{ id: 'x', collection: 'motor-claims', data: { createdAt: {} } }], NOW);
    expect(s.claimsForms).toBe(1);
    expect(s.monthlyData.reduce((n, m) => n + m.submissions, 0)).toBe(0);
    expect(s.recentSubmissions).toEqual([]);
  });
});

describe('which collections each role counts', () => {
  const claims = SUBMISSION_COLLECTIONS.filter(c => c.category === 'claim').length;
  const compliance = SUBMISSION_COLLECTIONS.length - claims;

  it('admin counts the whole catalog; claims and compliance their own half', () => {
    expect(dashboardCollectionsForRole('admin')).toHaveLength(SUBMISSION_COLLECTIONS.length);
    expect(dashboardCollectionsForRole('claims')).toHaveLength(claims);
    expect(dashboardCollectionsForRole('compliance')).toHaveLength(compliance);
    expect(dashboardCollectionsForRole('compliance')).toContain('corporate-nfiu-form');
  });

  it('claims staff limited to some claim types count only those', () => {
    expect(dashboardCollectionsForRole('claims', ['motor-claims'])).toEqual(['motor-claims']);
  });
});
