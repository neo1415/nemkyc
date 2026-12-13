import { describe, expect, it } from 'vitest';
import { daysAgo, formStatus, formTitle, summariseClaim } from '../claimSummary';
import type { ClaimHistoryEntry, ClaimOffer, ClaimStep } from '@/lib/claimLifecycle';

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 7);
const base = { history: [], outstandingDocuments: [], offers: [], decision: null, payment: null };

describe('summariseClaim', () => {
  it('turns an open offer into "Review offer" with the amount', () => {
    const s = summariseClaim({ status: 'approved', submittedAt: new Date(now - 10 * DAY), claim: { ...base, step: 'offer_issued', notifiedAt: now - 3 * DAY,
      offers: [{ version: 1, amount: 1250000, currency: 'NGN', basis: '', excess: null, deductions: [], issuedAt: now - 3 * DAY, issuedByUid: null, status: 'offered', dvUrl: null, queryReason: null }] } }, now);
    expect(s.needsYou).toBe(true);
    expect(s.action).toBe('Review offer');
    expect(s.headline).toMatch(/^Offer of .*1,250,000 ready$/);
    expect(s.daysSince).toBe(3);
    expect(s.progress).toBe(3);
  });

  it('names the documents still needed', () => {
    const s = summariseClaim({ status: 'processing', submittedAt: new Date(now), claim: { ...base, step: 'docs_requested', notifiedAt: now,
      outstandingDocuments: [
        { key: 'police', label: 'Police report', required: true, receivedAt: null, url: null },
        { key: 'photo', label: 'Photos', required: true, receivedAt: now, url: null },
      ] } }, now);
    expect(s.action).toBe('Send documents');
    expect(s.headline).toBe('1 document needed');
    expect(s.missingDocuments).toEqual(['Police report']);
  });

  it('handles legacy claims with only a status', () => {
    const s = summariseClaim({ status: 'processing', submittedAt: new Date(now - DAY), claim: null }, now);
    expect(s.needsYou).toBe(false);
    expect(s.finished).toBe(false);
    expect(s.headline).toMatch(/^With NEM/);
    const declined = summariseClaim({ status: 'rejected', submittedAt: new Date(now), claim: null }, now);
    expect(declined.finished && declined.declined).toBe(true);
  });
});

describe('"Sent N days ago" counts from when the customer was told, not the claim age', () => {
  const history = (step: ClaimStep, at: number): ClaimHistoryEntry => ({ step, stage: 'submit', at, byUid: null, byName: 'Staff', note: '', customerVisible: true });
  const offer = (issuedAt: number, status: ClaimOffer['status'] = 'offered'): ClaimOffer => ({ version: 1, amount: 500000, currency: 'NGN', basis: '', excess: null, deductions: [], issuedAt, issuedByUid: null, status, dvUrl: null, queryReason: null });

  it('uses the open offer issue time on a 40-day-old claim', () => {
    const s = summariseClaim({ status: 'approved', submittedAt: new Date(now - 40 * DAY), claim: { ...base, step: 'offer_issued', notifiedAt: now - 40 * DAY,
      history: [history('registered', now - 40 * DAY), history('offer_issued', now - 2 * DAY)], offers: [offer(now - 2 * DAY)] } }, now);
    expect(s.daysSince).toBe(2);
  });

  it('uses the latest revised offer, not the superseded one', () => {
    const s = summariseClaim({ status: 'approved', submittedAt: new Date(now - 30 * DAY), claim: { ...base, step: 'offer_revised', notifiedAt: now - 30 * DAY,
      offers: [offer(now - 10 * DAY, 'superseded'), offer(now - DAY)] } }, now);
    expect(s.daysSince).toBe(1);
  });

  it('uses the document request time', () => {
    const s = summariseClaim({ status: 'processing', submittedAt: new Date(now - 20 * DAY), claim: { ...base, step: 'docs_requested', notifiedAt: now - 20 * DAY,
      outstandingDocuments: [{ key: 'police', label: 'Police report', required: true, receivedAt: null, url: null, requestedAt: now - 5 * DAY }] } }, now);
    expect(s.daysSince).toBe(5);
  });

  it('falls back to the history entry for the current step when documents carry no request time', () => {
    const s = summariseClaim({ status: 'processing', submittedAt: new Date(now - 20 * DAY), claim: { ...base, step: 'docs_requested', notifiedAt: now - 20 * DAY,
      history: [history('registered', now - 20 * DAY), history('docs_requested', now - 4 * DAY)],
      outstandingDocuments: [{ key: 'police', label: 'Police report', required: true, receivedAt: null, url: null }] } }, now);
    expect(s.daysSince).toBe(4);
  });

  it('falls back to notifiedAt when there is nothing newer', () => {
    const s = summariseClaim({ status: 'processing', submittedAt: new Date(now - 6 * DAY), claim: { ...base, step: 'registered', notifiedAt: now - 6 * DAY } }, now);
    expect(s.daysSince).toBe(6);
  });
});

describe('wording helpers', () => {
  it('formats relative days, statuses and titles', () => {
    expect([daysAgo(0), daysAgo(1), daysAgo(5), daysAgo(null)]).toEqual(['today', 'yesterday', '5 days ago', '']);
    expect(formStatus('approved')).toEqual({ label: 'Accepted', tone: 'good' });
    expect(formStatus('pending').label).toBe('Received');
    expect(formTitle('NEM Home Protection Policy Claim')).toBe('NEM Home Protection Policy claim');
    expect(formTitle('Individual KYC')).toBe('Individual KYC');
  });
});
