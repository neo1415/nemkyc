'use strict';

// One provider call = one usage row, credited to a real person where we know one.
// Drives the real /api/autofill/verify-nin and verify-cac routes (src/routes/verification.cjs) with
// stand-in provider functions and an in-memory Firestore. Nothing leaves this process.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const admin = require('../firebaseAdminCompat.cjs');
const tracker = require('../apiUsageTracker.cjs');
const usage = require('../usageMetrics.cjs');
const attribution = require('../usageAttribution.cjs');
const { createLogVerificationComplete } = require('../verificationLogging.cjs');
const { createGuestProtection } = require('../../src/middleware/guestProtection.cjs');
const registerVerification = require('../../src/routes/verification.cjs');
const { createFakeFirestore } = require('./helpers/fakeFirestore.cjs');

for (const key of ['MOCK_IDENTITY_PROVIDERS', 'NIN_VERIFICATION_COST', 'CAC_VERIFICATION_COST', 'TURNSTILE_SECRET_KEY']) delete process.env[key];

const NIN_RECORD = { firstName: 'Ada', lastName: 'Obi', dateOfBirth: '1990-01-01', gender: 'Female' };
const CAC_RECORD = { name: 'Obi Traders Ltd', registrationNumber: 'RC123456', registrationDate: '2010-01-01' };
const pass = (req, res, next) => next();
const quiet = async (fn) => {
  const saved = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = () => {};
  try { return await fn(); } finally { Object.assign(console, saved); }
};

/** A stand-in provider that records every call and answers with `answer(number)`. */
function provider(answer) {
  const calls = [];
  const fn = async (number) => {
    calls.push(number);
    return answer(number);
  };
  fn.calls = calls;
  return fn;
}

const found = (data, httpCalls = 1) => () => ({ success: true, data, httpCalls, reachedProvider: true });

async function startApp({ nin = provider(found(NIN_RECORD)), cac = provider(found(CAC_RECORD)) } = {}) {
  const db = createFakeFirestore();
  const audit = [];
  const logVerificationAttempt = async (row) => { audit.push(row); };
  const guestProtection = createGuestProtection({ rateLimit: () => pass, secret: 'test-secret', logVerificationAttempt });
  const app = express();
  app.use(express.json());
  const optionalAuth = (req, res, next) => {
    if (req.headers['x-test-user']) req.user = JSON.parse(req.headers['x-test-user']);
    next();
  };
  registerVerification(app, {
    admin,
    applyVerifydataRateLimit: async () => {},
    dataproGetUserFriendlyError: () => 'Verification failed',
    dataproVerifyNIN: nin,
    db,
    encryptData: () => ({ encrypted: 'enc', iv: 'iv' }),
    guestProtection,
    hashForCacheLookup: (value) => `hash:${value}`,
    logVerificationAttempt,
    logVerificationComplete: createLogVerificationComplete({
      trackDataproAPICall: tracker.trackDataproAPICall,
      trackVerifydataAPICall: tracker.trackVerifydataAPICall,
      logVerificationAttempt,
    }),
    optionalAuth,
    requireAdmin: pass,
    requireAuth: pass,
    verificationRateLimiter: pass,
    verifydataGetUserFriendlyError: () => 'Verification failed',
    verifydataVerifyCAC: cac,
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, headers = {}) => quiet(async () => {
    const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  });
  return {
    db, audit, guestProtection, nin, cac, post,
    usageRows: () => db.rows('api-usage-logs'),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const guestCheck = (nin, extra = {}) => ({
  nin,
  match: { firstName: 'Ada', lastName: 'Obi', dateOfBirth: '1990-01-01', gender: 'Female' },
  contact: { email: 'Ada@Example.com' },
  formId: 'submission-check',
  ...extra,
});

test('a guest NIN check: one provider call, one row, credited to the guest by session, name and email', async () => {
  const t = await startApp();
  try {
    const { token } = t.guestProtection.issueGuestSession();
    const res = await t.post('/api/autofill/verify-nin', guestCheck('12345678901'), { 'x-guest-session': token });
    assert.equal(res.status, 200);
    assert.equal(t.nin.calls.length, 1);
    const rows = t.usageRows();
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.equal(row.apiProvider, 'datapro');
    assert.equal(row.source, 'provider');
    assert.equal(row.billable, true);
    assert.equal(row.cost, 100);
    assert.equal(row.httpCalls, 1);
    assert.equal(row.userId, 'unknown');
    assert.equal(row.actorType, 'guest');
    assert.equal(row.guestSessionId, t.guestProtection.guestSessionIdOf({ headers: { 'x-guest-session': token } }));
    assert.ok(row.guestSessionId);
    assert.equal(row.subjectName, 'Ada Obi');
    assert.equal(row.subjectEmail, 'ada@example.com');
    assert.equal(attribution.usageDisplayName(row), 'Ada Obi');
    // The audit row names the guest too, never "Anonymous".
    const auditRow = t.audit.find((a) => a.result === 'success');
    assert.equal(auditRow.userName, 'Ada Obi');
  } finally { await t.close(); }
});

test('the same number again is answered from the cache: no provider call, no extra billed row', async () => {
  const t = await startApp();
  try {
    await t.post('/api/autofill/verify-nin', guestCheck('12345678902'));
    await t.post('/api/autofill/verify-nin', guestCheck('12345678902'));
    assert.equal(t.nin.calls.length, 1);
    const summary = usage.summariseUsage(t.usageRows());
    assert.equal(summary.totalCalls, 1);
    assert.equal(summary.cacheHits, 1);
    assert.equal(summary.totalCost, 100);
    const cacheRow = t.usageRows().find((r) => r.source === 'cache');
    assert.equal(cacheRow.cost, 0);
    assert.equal(cacheRow.httpCalls, 0);
    assert.equal(cacheRow.subjectName, 'Ada Obi');
  } finally { await t.close(); }
});

test('requests refused before the provider is called write no usage row', async () => {
  const notConfigured = provider(() => ({ success: false, errorCode: 'NOT_CONFIGURED', httpCalls: 0, reachedProvider: false }));
  const t = await startApp({ nin: notConfigured });
  try {
    // Our own validation: 10 digits. The provider function is never called.
    assert.equal((await t.post('/api/autofill/verify-nin', guestCheck('1234567890'))).status, 400);
    // Guest without the typed details the match needs.
    assert.equal((await t.post('/api/autofill/verify-nin', { nin: '12345678903' })).status, 400);
    assert.equal(notConfigured.calls.length, 0);
    // The client refused it locally (not configured): called, but nothing was sent.
    assert.equal((await t.post('/api/autofill/verify-nin', guestCheck('12345678903'))).status, 503);
    assert.equal(notConfigured.calls.length, 1);
    assert.equal(t.usageRows().length, 0);
    // The attempt is still in the audit log, at no cost.
    const failure = t.audit.find((a) => a.result === 'failure');
    assert.equal(failure.errorCode, 'NOT_CONFIGURED');
    assert.equal(failure.cost, 0);
  } finally { await t.close(); }
});

test('"not found" and outages reached the provider: one row each, not billed', async () => {
  const answers = {
    '12345678904': { success: false, errorCode: 'NIN_NOT_FOUND', httpCalls: 1, reachedProvider: true },
    '12345678905': { success: false, errorCode: 'NETWORK_ERROR', httpCalls: 3, reachedProvider: true },
  };
  const t = await startApp({ nin: provider((n) => answers[n]) });
  try {
    await t.post('/api/autofill/verify-nin', guestCheck('12345678904'));
    await t.post('/api/autofill/verify-nin', guestCheck('12345678905'));
    const rows = t.usageRows();
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((r) => [r.errorCode, r.billable, r.cost, r.providerStatus, r.httpCalls]), [
      ['NIN_NOT_FOUND', false, 0, 'error', 1],
      // Three HTTP attempts (two retries) are still one lookup and one row.
      ['NETWORK_ERROR', false, 0, 'error', 3],
    ]);
  } finally { await t.close(); }
});

test('a lookup that needed retries is one row that records the attempts', async () => {
  const t = await startApp({ nin: provider(found(NIN_RECORD, 2)) });
  try {
    await t.post('/api/autofill/verify-nin', guestCheck('12345678906'));
    const rows = t.usageRows();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].httpCalls, 2);
    assert.equal(rows[0].cost, 100);
  } finally { await t.close(); }
});

test('signed in: the row is credited to the account, with its name', async () => {
  const t = await startApp();
  try {
    const user = { uid: 'u-42', email: 'staff@nem.example', name: 'Staff Member', role: 'admin' };
    await t.post('/api/autofill/verify-nin', { nin: '12345678907' }, { 'x-test-user': JSON.stringify(user) });
    const [row] = t.usageRows();
    assert.deepEqual([row.userId, row.userName, row.userEmail, row.actorType], ['u-42', 'Staff Member', 'staff@nem.example', 'user']);
  } finally { await t.close(); }
});

test('CAC check by a guest: credited to the company they typed; the price comes from the tariff', async () => {
  process.env.CAC_VERIFICATION_COST = '120';
  const t = await startApp();
  try {
    await t.post('/api/autofill/verify-cac', { rc_number: 'RC123456', match: { companyName: 'Obi Traders Ltd' } });
    assert.equal(t.cac.calls.length, 1);
    const [row] = t.usageRows();
    assert.equal(row.apiProvider, 'verifydata');
    assert.equal(row.cost, 120);
    assert.equal(row.subjectCompany, 'Obi Traders Ltd');
    assert.equal(attribution.usageDisplayName(row), 'Obi Traders Ltd');
  } finally {
    delete process.env.CAC_VERIFICATION_COST;
    await t.close();
  }
});

test('mock lookups are one row each, tagged mock and free', async () => {
  process.env.MOCK_IDENTITY_PROVIDERS = 'true';
  const { mockVerifyNIN } = require('../../src/lib/mockIdentityProviders.cjs');
  const t = await startApp({ nin: provider(mockVerifyNIN) });
  try {
    await t.post('/api/autofill/verify-nin', {
      nin: '12345678908',
      match: { firstName: 'Test', lastName: 'Customer' },
    });
    const rows = t.usageRows();
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].mock, rows[0].cost, rows[0].httpCalls], [true, 0, 0]);
  } finally {
    delete process.env.MOCK_IDENTITY_PROVIDERS;
    await t.close();
  }
});

test('a guest who submits, then proves their email, gets their earlier rows', async () => {
  const t = await startApp();
  try {
    const { token } = t.guestProtection.issueGuestSession();
    const sessionId = t.guestProtection.guestSessionIdOf({ headers: { 'x-guest-session': token } });
    // A check where the guest typed only the match details (no email).
    await t.post('/api/autofill/verify-nin', { nin: '12345678909', match: { firstName: 'Ada', lastName: 'Obi' } }, { 'x-guest-session': token });
    // A guest with nothing typed and no session stays in the "no details" bucket.
    const bare = tracker.buildUsageRow(
      { apiProvider: 'datapro', apiType: 'nin_verification', maskedField: 'ninMasked', maskedValue: '0000*******' },
      { success: true },
      { userId: 'unknown' },
    );
    assert.equal(attribution.usageDisplayName(bare), attribution.GUEST_NO_DETAILS);

    // The submission (same guest session) fills in the email they typed on the form.
    await quiet(() => attribution.linkGuestUsage(t.db, {
      guestSessionId: sessionId,
      subject: { subjectName: 'Ada Obi', subjectEmail: 'ada@example.com' },
    }));
    let [row] = t.usageRows();
    assert.equal(row.userId, 'unknown');
    assert.equal(row.subjectEmail, 'ada@example.com');

    // An unproven email links nothing.
    assert.equal(await attribution.linkGuestUsage(t.db, { email: 'ada@example.com', uid: 'u-ada' }), 0);
    // A verified sign-in (or the emailed account link) does.
    assert.equal(await quiet(() => attribution.linkGuestUsage(t.db, { email: 'ada@example.com', emailVerified: true, uid: 'u-ada', userEmail: 'ada@example.com' })), 1);
    [row] = t.usageRows();
    assert.deepEqual([row.userId, row.userEmail, row.linkedVia], ['u-ada', 'ada@example.com', 'verified-email']);
    // Counts and cost are unchanged by linking.
    assert.deepEqual([row.cost, row.billable], [100, true]);
  } finally { await t.close(); }
});
