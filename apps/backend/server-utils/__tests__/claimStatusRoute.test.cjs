'use strict';
/**
 * Claim status changes (src/routes/claims.cjs): a second click or a stale page changes nothing and
 * sends no second email; the customer email result is reported, not swallowed; Form CMS claims
 * move through the same steps.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const register = require('../../src/routes/claims.cjs');
const lifecycle = require('../../src/lib/claimLifecycle.cjs');
const { createFakeFirestore } = require('./helpers/fakeFirestore.cjs');

async function harness({ failEmail = false } = {}) {
  const db = createFakeFirestore();
  const sent = [];
  const logs = [];
  const app = express();
  app.use(express.json());
  const user = { uid: 'officer', email: 'claims@example.com', role: 'claims', claimAccessAll: true };
  register(app, {
    db, admin: { firestore: { FieldValue: { serverTimestamp: () => 'server-time' } } },
    requireAuth: (req, res, next) => { req.user = user; next(); },
    requireClaims: (req, res, next) => next(),
    normalizeRole: (r) => r,
    validateCollectionName: () => {},
    isClaimFormType: (formType, collection) => /-claims$/.test(collection),
    resolveClaimFormConfig: () => null,
    normalizeNotificationEmails: (list) => list.filter(Boolean),
    getClaimStaffEmails: async () => [],
    buildAdminSubmissionDeepLink: () => 'https://x/admin',
    buildCustomerDashboardLink: () => 'https://x/dashboard',
    sendEmail: async (to, subject) => { if (failEmail) throw new Error('smtp down'); sent.push({ to, subject }); return {}; },
    logAction: async (entry) => { logs.push(entry); },
    getUserDetailsForLogging: async () => ({ displayName: 'Officer Bisi' }),
    generateClaimStageEmail: () => ({ html: '<p>x</p>', text: 'x' }),
    sensitiveOperationLimiter: (req, res, next) => next(),
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  return { db, sent, logs, post, close: () => new Promise((resolve) => server.close(resolve)) };
}

const newClaim = () => ({ status: 'pending', submittedBy: 'customer@example.com', formType: 'Motor Claim', ticketId: 'MTR-9', claim: lifecycle.initialClaimBlock(1000) });

test('a double click moves the claim once and emails the customer once', async (t) => {
  const h = await harness();
  t.after(h.close);
  await h.db.collection('motor-claims').doc('c1').set(newClaim());
  const body = { step: 'docs_requested', outstandingDocuments: [{ label: 'Police report' }], expectedStep: 'registered', expectedHistory: 1 };
  const [a, b] = await Promise.all([h.post('/api/claims/motor-claims/c1/transition', body), h.post('/api/claims/motor-claims/c1/transition', body)]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 409]);
  const stale = a.status === 409 ? a : b;
  assert.equal(stale.body.code, 'STALE_CLAIM');
  const claim = h.db.row('motor-claims', 'c1').claim;
  assert.equal(claim.history.length, 2);
  assert.equal(h.sent.length, 1);
  // Asking for documents again from the same page (history now 2 lines) is refused too.
  const again = await h.post('/api/claims/motor-claims/c1/transition', { ...body, expectedStep: 'docs_requested', expectedHistory: 1 });
  assert.equal(again.status, 409);
  const fresh = await h.post('/api/claims/motor-claims/c1/transition', { ...body, expectedStep: 'docs_requested', expectedHistory: 2 });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.emailSent, true);
});

test('the reply says when the customer email did not go; the step is still saved', async (t) => {
  const h = await harness({ failEmail: true });
  t.after(h.close);
  await h.db.collection('motor-claims').doc('c2').set(newClaim());
  const r = await h.post('/api/claims/motor-claims/c2/transition', { step: 'coverage_confirmed', note: 'Policy in force.', expectedStep: 'registered' });
  assert.equal(r.status, 200);
  assert.equal(r.body.emailSent, false);
  assert.equal(h.db.row('motor-claims', 'c2').claim.step, 'coverage_confirmed');
  assert.ok(h.logs.some((l) => l.action === 'email-failed'));
});

test('a decline needs a reason; a claim with no address reports no email due', async (t) => {
  const h = await harness();
  t.after(h.close);
  await h.db.collection('motor-claims').doc('c3').set({ ...newClaim(), submittedBy: null });
  let r = await h.post('/api/claims/motor-claims/c3/transition', { step: 'declined', expectedStep: 'registered' });
  assert.equal(r.status, 400);
  r = await h.post('/api/claims/motor-claims/c3/transition', { step: 'declined', reason: 'The loss is not covered by this policy.', expectedStep: 'registered' });
  assert.equal(r.status, 200);
  assert.equal(r.body.emailSent, null);
  assert.equal(r.body.status, 'rejected');
});

test('Form CMS claims move through the same claim steps', async (t) => {
  const h = await harness();
  t.after(h.close);
  await h.db.collection('cms-claim-submissions').doc('k1').set({ ...newClaim(), email: 'customer@example.com', submittedBy: null, formTitle: 'Pet claim' });
  const r = await h.post('/api/claims/cms-claim-submissions/k1/transition', { step: 'coverage_confirmed', expectedStep: 'registered' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(h.db.row('cms-claim-submissions', 'k1').status, 'processing');
  assert.equal(h.sent[0].to, 'customer@example.com');
});
