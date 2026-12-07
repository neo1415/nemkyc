import { describe, expect, it } from 'vitest';
import { daysAgo, formStatus, formTitle, summariseClaim } from '../claimSummary';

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

describe('wording helpers', () => {
  it('formats relative days, statuses and titles', () => {
    expect([daysAgo(0), daysAgo(1), daysAgo(5), daysAgo(null)]).toEqual(['today', 'yesterday', '5 days ago', '']);
    expect(formStatus('approved')).toEqual({ label: 'Accepted', tone: 'good' });
    expect(formStatus('pending').label).toBe('Received');
    expect(formTitle('NEM Home Protection Policy Claim')).toBe('NEM Home Protection Policy claim');
    expect(formTitle('Individual KYC')).toBe('Individual KYC');
  });
});
