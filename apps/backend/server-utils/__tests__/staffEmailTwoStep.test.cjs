'use strict';

/**
 * Two-step sign-in for staff by emailed code (src/lib/staffEmailTwoStep.cjs, routes/secondStep.cjs):
 * codes (hash only, 10 minutes, once, 5 tries), send limits, audit log, the remembered-device
 * cookie, the requireAuth enforcement for both credential types, /api/exchange-token, the super
 * admin switch and the STAFF_EMAIL_2FA kill switch.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');

for (const k of ['log', 'info', 'warn']) console[k] = () => {};

const lib = require('../../src/lib/staffEmailTwoStep.cjs');
const { createAuthMiddleware } = require('../../src/middleware/auth.cjs');
const registerAuthRoutes = require('../../src/routes/auth.cjs');
const registerSecondStep = require('../../src/routes/secondStep.cjs');
const { createFakeFirestore } = require('./helpers/fakeFirestore.cjs');
const { loadApp } = require('./helpers/loadApp.cjs');

const ENV = { CSRF_SECRET: 'x'.repeat(64), NODE_ENV: 'test' };
const SESSION_ID = 'b'.repeat(64);
const AUTH_TIME = 1765600000;

function clock(start = 1_800_000_000_000) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

function harness({ env = ENV, sendFails = false, codes = ['123456'] } = {}) {
  const db = createFakeFirestore();
  const c = clock();
  const sent = [];
  const audit = [];
  const queue = [...codes];
  const twoStep = lib.createStaffEmailTwoStep({
    db,
    env,
    now: c.now,
    randomInt: () => Number(queue.length > 1 ? queue.shift() : queue[0]),
    logger: { warn() {}, error() {} },
    logAuditSecurityEvent: async (e) => { audit.push(e); },
    sendEmail: async (to, subject, content) => {
      if (sendFails) throw new Error('SMTP down');
      sent.push({ to, subject, ...content });
      return { messageId: 'm1' };
    },
  });
  return { db, twoStep, clock: c, sent, audit };
}

const who = { uid: 'staff1', email: 'jane.doe@nem-insurance.com', name: 'Jane', authTime: AUTH_TIME };

// ---------- pure helpers ----------

test('codes are 6 digits, hashed with a derived key, and emails are masked', () => {
  assert.equal(lib.generateCode(() => 42), '000042');
  assert.match(lib.generateCode(), /^\d{6}$/);
  const key = lib.deriveKey(ENV);
  assert.notEqual(key.toString('hex'), ENV.CSRF_SECRET);
  const h = lib.hashCode(key, { uid: 'u', authTime: 1, code: '123456' });
  assert.match(h, /^[a-f0-9]{64}$/);
  assert.notEqual(h, lib.hashCode(key, { uid: 'u', authTime: 2, code: '123456' }), 'bound to the sign-in');
  assert.equal(lib.maskEmail('jane.doe@nem-insurance.com'), 'j***@nem-insurance.com');
  assert.equal(lib.maskEmail('bad'), '');
  assert.throws(() => lib.deriveKey({ NODE_ENV: 'production' }), /CSRF_SECRET/);
});

test('STAFF_EMAIL_2FA is on unless switched off', () => {
  assert.equal(lib.isSwitchOn({}), true);
  assert.equal(lib.isSwitchOn({ STAFF_EMAIL_2FA: 'on' }), true);
  for (const off of ['off', 'OFF', 'false', '0', 'no']) assert.equal(lib.isSwitchOn({ STAFF_EMAIL_2FA: off }), false, off);
});

test('the code email uses the shared layout and the agreed subject', () => {
  const mail = lib.codeEmail({ code: '654321', name: 'Ada <b>' });
  assert.equal(mail.subject, 'Your NEM Forms sign-in code');
  assert.ok(mail.html.includes('654321') && mail.text.includes('654321'));
  assert.ok(mail.html.includes('NEM Insurance Plc · 199 Ikorodu Road'));
  assert.ok(!mail.html.includes('<b>'), 'names are escaped');
  assert.ok(mail.text.includes('10 minutes'));
});

// ---------- send and verify ----------

test('a code is emailed, only its HMAC is stored, and it works once', async () => {
  const h = harness();
  const out = await h.twoStep.sendCode(who);
  assert.equal(out.sent, true);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].to, who.email);
  assert.equal(h.sent[0].subject, 'Your NEM Forms sign-in code');
  assert.ok(h.sent[0].text.includes('123456'));
  const stored = JSON.stringify(h.db.rows(lib.COLLECTIONS.codes));
  assert.ok(!stored.includes('123456'), 'the plain code is never stored');
  assert.match(h.db.rows(lib.COLLECTIONS.codes)[0].codeHash, /^[a-f0-9]{64}$/);

  assert.equal(await h.twoStep.hasPass(who.uid, AUTH_TIME), false);
  assert.deepEqual(await h.twoStep.verifyCode({ ...who, code: '123 456' }), { ok: true });
  assert.equal(await h.twoStep.hasPass(who.uid, AUTH_TIME), true);
  assert.equal(await h.twoStep.hasPass(who.uid, AUTH_TIME + 1), false, 'a new sign-in needs its own code');
  assert.equal((await h.twoStep.verifyCode({ ...who, code: '123456' })).reason, 'none', 'used once only');
  const events = h.audit.map((e) => e.eventType);
  assert.deepEqual(events, ['STAFF_2FA_CODE_SENT', 'STAFF_2FA_CODE_VERIFIED', 'STAFF_2FA_CODE_FAILED']);
});

test('a code expires after 10 minutes', async () => {
  const h = harness();
  await h.twoStep.sendCode(who);
  h.clock.advance(lib.CODE_TTL_MS + 1);
  assert.equal((await h.twoStep.verifyCode({ ...who, code: '123456' })).reason, 'expired');
  assert.equal(await h.twoStep.hasPass(who.uid, AUTH_TIME), false);
});

test('at most 5 tries per code; the right code is refused after that', async () => {
  const h = harness();
  await h.twoStep.sendCode(who);
  for (let i = 1; i <= 4; i++) {
    const r = await h.twoStep.verifyCode({ ...who, code: '000000' });
    assert.equal(r.reason, 'wrong');
    assert.equal(r.attemptsLeft, 5 - i);
  }
  assert.equal((await h.twoStep.verifyCode({ ...who, code: '000000' })).reason, 'too-many');
  assert.equal((await h.twoStep.verifyCode({ ...who, code: '123456' })).reason, 'too-many');
  assert.equal(await h.twoStep.hasPass(who.uid, AUTH_TIME), false);
});

test('a code from another sign-in does not work for this one', async () => {
  const h = harness();
  await h.twoStep.sendCode(who);
  assert.equal((await h.twoStep.verifyCode({ ...who, authTime: AUTH_TIME + 5, code: '123456' })).reason, 'none');
});

test('sends are limited to 1 per 30 seconds and 5 per 15 minutes', async () => {
  const h = harness({ codes: ['111111', '222222', '333333', '444444', '555555', '666666', '777777'] });
  assert.equal((await h.twoStep.sendCode(who)).sent, true);
  // Without force, a live code is not sent again.
  const again = await h.twoStep.sendCode(who);
  assert.equal(again.alreadySent, true);
  const quick = await h.twoStep.sendCode({ ...who, force: true });
  assert.equal(quick.reason, 'rate-limited');
  assert.ok(quick.retryAfterSeconds > 0 && quick.retryAfterSeconds <= 30);
  for (let i = 0; i < 4; i++) {
    h.clock.advance(31 * 1000);
    assert.equal((await h.twoStep.sendCode({ ...who, force: true })).sent, true, `send ${i + 2}`);
  }
  h.clock.advance(31 * 1000);
  const sixth = await h.twoStep.sendCode({ ...who, force: true });
  assert.equal(sixth.reason, 'rate-limited');
  assert.ok(sixth.retryAfterSeconds > 30);
  assert.equal(h.sent.length, 5);
  // The newest code replaces the old ones.
  assert.equal((await h.twoStep.verifyCode({ ...who, code: '111111' })).reason, 'wrong');
  assert.deepEqual(await h.twoStep.verifyCode({ ...who, code: '555555' }), { ok: true });
  assert.ok(h.audit.some((e) => e.eventType === 'STAFF_2FA_SEND_RATE_LIMITED'));
});

test('a failed email is reported, audit-logged loudly and not counted against the limit', async () => {
  const h = harness({ sendFails: true });
  const errors = [];
  const original = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try {
    const out = await h.twoStep.sendCode(who);
    assert.equal(out.reason, 'send-failed');
  } finally {
    console.error = original;
  }
  assert.ok(errors.some((line) => /SIGN-IN CODE EMAIL FAILED/.test(line)));
  const failed = h.audit.find((e) => e.eventType === 'STAFF_2FA_CODE_SEND_FAILED');
  assert.equal(failed.severity, 'high');
  assert.deepEqual(h.db.rows(lib.COLLECTIONS.codes)[0].sends, []);
});

test('the code is printed to the console outside production only', async () => {
  for (const [nodeEnv, expectLogged] of [['development', true], ['production', false]]) {
    const lines = [];
    const original = console.log;
    console.log = (...a) => lines.push(a.join(' '));
    try {
      const h = harness({ env: { ...ENV, NODE_ENV: nodeEnv } });
      await h.twoStep.sendCode(who);
    } finally {
      console.log = original;
    }
    assert.equal(lines.some((l) => l.includes('123456')), expectLogged, nodeEnv);
  }
});

// ---------- remembered devices ----------

test('device cookies are signed, bound to the uid, expire, and can be revoked', async () => {
  const h = harness();
  const key = lib.deriveKey(ENV);
  const cookie = await h.twoStep.rememberDevice({ uid: 'staff1', userAgent: 'test' });
  assert.equal(await h.twoStep.checkDevice(cookie, 'staff1'), true);
  assert.equal(await h.twoStep.checkDevice(cookie, 'staff2'), false, 'another user');
  const parts = cookie.split('.');
  const tampered = [parts[0], parts[1], 'staff2', parts[3], parts[4]].join('.');
  assert.equal(lib.parseDeviceCookie(key, tampered), null, 'uid swapped');
  assert.equal(await h.twoStep.checkDevice(cookie.slice(0, -2) + 'xx', 'staff1'), false, 'bad signature');
  assert.equal(await h.twoStep.checkDevice(cookie, 'staff1', { validAfter: h.clock.now() + 1 }), false, 'password changed since');
  assert.equal(await h.twoStep.countDevices('staff1'), 1);
  assert.equal(await h.twoStep.forgetDevices('staff1'), 1);
  assert.equal(await h.twoStep.checkDevice(cookie, 'staff1'), false, 'revoked');

  const later = await h.twoStep.rememberDevice({ uid: 'staff1' });
  h.clock.advance(lib.DEVICE_TTL_MS + 1);
  assert.equal(await h.twoStep.checkDevice(later, 'staff1'), false, 'after 30 days');

  const opts = lib.deviceCookieOptions({ NODE_ENV: 'production' });
  assert.deepEqual([opts.httpOnly, opts.secure, opts.sameSite, opts.maxAge], [true, true, 'none', lib.DEVICE_TTL_MS]);
});

test('turning two-step off for a user forgets their devices and is audit-logged', async () => {
  const h = harness();
  const cookie = await h.twoStep.rememberDevice({ uid: 'staff1' });
  await h.twoStep.setEmailTwoStep('staff1', false, { by: 'boss', targetEmail: who.email });
  assert.equal(await h.twoStep.isExempt('staff1'), true);
  assert.equal(await h.twoStep.checkDevice(cookie, 'staff1'), false);
  assert.ok(h.audit.some((e) => e.eventType === 'STAFF_2FA_TURNED_OFF_BY_ADMIN' && e.metadata.performedBy === 'boss'));
  await h.twoStep.setEmailTwoStep('staff1', true, { by: 'boss' });
  assert.equal(await h.twoStep.isExempt('staff1'), false);
});

// ---------- requireAuth enforcement ----------

/** Express app with the real middleware on a sample of staff routes and the second-step routes. */
async function stack({ env = ENV, role = 'claims', decoded = {}, session = undefined, sendFails = false, profile = {} } = {}) {
  const db = createFakeFirestore();
  await db.collection('userroles').doc('staff1').set({ role, email: who.email, name: 'Jane', lastActivity: Date.now(), ...profile });
  const sent = [];
  const audit = [];
  const events = [];
  const admin = {
    auth: () => ({
      verifyIdToken: async (token) => {
        if (token !== 'id-token') throw new Error('not an ID token');
        return { uid: 'staff1', email: who.email, auth_time: AUTH_TIME, firebase: {}, ...decoded };
      },
      getUser: async () => ({ tokensValidAfterTime: new Date(0).toUTCString() }),
    }),
    firestore: { FieldValue: { serverTimestamp: () => 'now' } },
  };
  const sessionRecord = session === undefined ? { uid: 'staff1', secondFactor: null, authTime: AUTH_TIME } : session;
  const sessionsMade = [];
  const passedSessions = [];
  const auth = createAuthMiddleware({
    db, admin, env,
    logger: { info() {}, warn() {}, error() {} },
    logAuditSecurityEvent: async (e) => { audit.push(e); },
    logSecurityEvent: async () => {},
    sessions: { resolveSession: async (id) => (id === SESSION_ID ? sessionRecord : null) },
    sendEmail: async (to, subject, content) => {
      if (sendFails) throw new Error('SMTP down');
      sent.push({ to, subject, ...content });
      return {};
    },
  });
  const ctx = {
    admin, db,
    createSession: async (uid, _req, options) => { sessionsMade.push({ uid, ...options }); return SESSION_ID; },
    destroySession: async () => {},
    getLocationFromIP: async () => null,
    guestSubmissions: { claimForVerifiedEmail: async () => {} },
    invalidateSessionCache: () => {},
    isAdminOrCompliance: auth.isAdminOrCompliance,
    isMfaMissingFor: auth.isMfaMissingFor,
    logAction: async () => {},
    logAuditSecurityEvent: async (e) => { audit.push(e); },
    logAction: async (e) => { events.push(e); },
    logger: { error() {} },
    markSecondStepPassed: async (id) => { passedSessions.push(id); },
    normalizeRole: auth.normalizeRole,
    requireAuth: auth.requireAuth,
    requireAuthPendingSecondStep: auth.requireAuthPendingSecondStep,
    requireClaims: auth.requireClaims,
    requireSuperAdmin: auth.requireSuperAdmin,
    resolveAssignedClaimCollections: () => null,
    sensitiveOperationLimiter: (_req, _res, next) => next(),
    staffEmailTwoStep: auth.staffEmailTwoStep,
  };
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  registerAuthRoutes(app, ctx);
  registerSecondStep(app, ctx);
  const ok = (_req, res) => res.json({ ok: true });
  // A sample of staff routes, guarded exactly as server.js guards them.
  app.get('/api/users', auth.requireAuth, auth.requireSuperAdmin, ok);
  app.get('/api/staff/settings', auth.requireAuth, auth.requireClaims, ok);
  app.put('/api/forms/:collection/:id/status', auth.requireAuth, auth.requireClaims, ok);
  app.post('/api/users/change-password', auth.requireAuth, ok);
  app.get('/api/dashboard/summary', auth.requireAuth, ok);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { json, cookie, bearer = true } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (bearer) headers.Authorization = 'Bearer id-token';
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(url + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
    return { status: res.status, body: await res.json().catch(() => ({})), setCookie: res.headers.get('set-cookie') || '' };
  };
  return { call, db, sent, audit, events, sessionsMade, passedSessions, twoStep: auth.staffEmailTwoStep, close: () => new Promise((r) => server.close(r)) };
}

const SAMPLE = [
  ['GET', '/api/staff/settings'],
  ['PUT', '/api/forms/Motor-claims/abc/status'],
  ['POST', '/api/users/change-password'],
  ['GET', '/api/dashboard/summary'],
];

for (const credential of ['idToken', 'session']) {
  test(`${credential}: staff are refused with SECOND_STEP_REQUIRED until the code is right`, async () => {
    const s = await stack();
    const opts = credential === 'idToken' ? {} : { bearer: false, cookie: `__session=${SESSION_ID}` };
    try {
      for (const [method, path] of SAMPLE) {
        const res = await s.call(method, path, { ...opts, json: method === 'GET' ? undefined : {} });
        assert.equal(res.status, 403, `${method} ${path}`);
        assert.equal(res.body.code, 'SECOND_STEP_REQUIRED');
      }
      const status = await s.call('GET', '/api/auth/second-step', opts);
      assert.equal(status.status, 200);
      assert.equal(status.body.required, true);
      assert.equal(status.body.emailHint, 'j***@nem-insurance.com');

      const start = await s.call('POST', '/api/auth/second-step/start', opts);
      assert.equal(start.status, 200);
      assert.equal(start.body.sent, true);
      const code = s.sent[0].text.match(/\b(\d{6})\b/)[1];

      const wrong = await s.call('POST', '/api/auth/second-step/verify', { ...opts, json: { code: code === '000000' ? '111111' : '000000' } });
      assert.equal(wrong.status, 400);
      assert.equal(wrong.body.code, 'CODE_WRONG');
      assert.equal(wrong.body.attemptsLeft, 4);

      const right = await s.call('POST', '/api/auth/second-step/verify', { ...opts, json: { code, remember: false } });
      assert.equal(right.status, 200);
      assert.ok(!right.setCookie.includes(lib.DEVICE_COOKIE), 'not remembered when unticked');
      if (credential === 'session') assert.deepEqual(s.passedSessions, [SESSION_ID]);

      for (const [method, path] of SAMPLE) {
        const res = await s.call(method, path, { ...opts, json: method === 'GET' ? undefined : {} });
        assert.equal(res.status, 200, `${method} ${path} after the code`);
      }
    } finally {
      await s.close();
    }
  });
}

test('every staff role is asked; brokers and customers never are', async () => {
  for (const role of ['claims', 'compliance', 'admin', 'super admin', 'superadmin']) {
    const s = await stack({ role });
    try {
      assert.equal((await s.call('GET', '/api/dashboard/summary')).body.code, 'SECOND_STEP_REQUIRED', role);
    } finally { await s.close(); }
  }
  for (const role of ['broker', 'default']) {
    const s = await stack({ role });
    try {
      assert.equal((await s.call('GET', '/api/dashboard/summary')).status, 200, role);
      assert.equal((await s.call('GET', '/api/auth/second-step')).body.required, false, role);
    } finally { await s.close(); }
  }
});

test('the kill switch, a TOTP factor and a super admin\'s per-user choice each skip the code', async () => {
  const off = await stack({ env: { ...ENV, STAFF_EMAIL_2FA: 'off' } });
  try {
    assert.equal((await off.call('GET', '/api/staff/settings')).status, 200);
    const ex = await off.call('POST', '/api/exchange-token', { bearer: false, json: { idToken: 'id-token' } });
    assert.equal(ex.status, 200);
    assert.equal(ex.body.secondStepRequired, undefined);
    assert.equal(off.sent.length, 0);
  } finally { await off.close(); }

  const totp = await stack({ decoded: { firebase: { sign_in_second_factor: 'totp' } } });
  try {
    assert.equal((await totp.call('GET', '/api/staff/settings')).status, 200);
  } finally { await totp.close(); }

  const exempt = await stack();
  try {
    await exempt.db.collection('staff-settings').doc('staff1').set({ twoStep: { emailOff: true } });
    assert.equal((await exempt.call('GET', '/api/staff/settings')).status, 200);
  } finally { await exempt.close(); }
});

test('exchange-token mints a pending session and emails the code; a remembered device skips it next time', async () => {
  const s = await stack();
  try {
    const ex = await s.call('POST', '/api/exchange-token', { bearer: false, json: { idToken: 'id-token' } });
    assert.equal(ex.status, 200);
    assert.equal(ex.body.secondStepRequired, true);
    const { retryAfterSeconds, ...step } = ex.body.secondStep;
    assert.deepEqual(step, { method: 'email', emailHint: 'j***@nem-insurance.com', sent: true });
    assert.equal(retryAfterSeconds, 30);
    assert.deepEqual(s.sessionsMade, [{ uid: 'staff1', secondFactor: null, authTime: AUTH_TIME, secondStep: 'pending' }]);
    assert.equal(s.sent.length, 1);
    const code = s.sent[0].text.match(/\b(\d{6})\b/)[1];

    const right = await s.call('POST', '/api/auth/second-step/verify', { json: { code } });
    assert.equal(right.status, 200);
    const device = right.setCookie.match(new RegExp(`${lib.DEVICE_COOKIE}=([^;]+)`))[1];
    assert.match(right.setCookie, /HttpOnly/i);
    assert.match(right.setCookie, /SameSite=Lax/i);
    assert.match(right.setCookie, /Path=\/api/);

    // Next password sign-in (a new auth_time) on the same browser: no code.
    const nextSignIn = await stack();
    try {
      // Share the device record by copying it across (each stack has its own fake Firestore).
      for (const row of s.db.rows(lib.COLLECTIONS.devices)) {
        const id = require('node:crypto').createHash('sha256').update(`device:${device.split('.')[1]}`).digest('hex');
        await nextSignIn.db.collection(lib.COLLECTIONS.devices).doc(id).set(row);
      }
      const ex2 = await nextSignIn.call('POST', '/api/exchange-token', { bearer: false, cookie: `${lib.DEVICE_COOKIE}=${device}`, json: { idToken: 'id-token' } });
      assert.equal(ex2.status, 200);
      assert.equal(ex2.body.secondStepRequired, undefined);
      assert.equal(nextSignIn.sent.length, 0);
      assert.equal(nextSignIn.sessionsMade[0].secondStep, null);
      assert.equal((await nextSignIn.call('GET', '/api/staff/settings')).status, 200);
      assert.ok(nextSignIn.audit.some((e) => e.eventType === 'STAFF_2FA_DEVICE_USED'));
    } finally { await nextSignIn.close(); }
  } finally { await s.close(); }
});

test('exchange-token: a failed email says so plainly, and customers are unaffected', async () => {
  const s = await stack({ sendFails: true });
  const original = console.error;
  console.error = () => {};
  try {
    const ex = await s.call('POST', '/api/exchange-token', { bearer: false, json: { idToken: 'id-token' } });
    assert.equal(ex.status, 200);
    assert.equal(ex.body.secondStep.sent, false);
    assert.equal(ex.body.secondStep.error, 'We couldn’t send your code. Try again or contact IT.');
    const resend = await s.call('POST', '/api/auth/second-step/resend');
    assert.equal(resend.status, 503);
    assert.equal(resend.body.code, 'CODE_NOT_SENT');
  } finally {
    console.error = original;
    await s.close();
  }

  const customer = await stack({ role: 'default' });
  try {
    const ex = await customer.call('POST', '/api/exchange-token', { bearer: false, json: { idToken: 'id-token' } });
    assert.equal(ex.status, 200);
    assert.equal(ex.body.secondStepRequired, undefined);
    assert.equal(customer.sent.length, 0);
  } finally { await customer.close(); }
});

test('forget remembered devices revokes them and clears the cookie', async () => {
  const s = await stack({ profile: {} });
  try {
    await s.db.collection('staff-settings').doc('staff1').set({ twoStep: { emailOff: false } });
    await s.twoStep.grantPass('staff1', AUTH_TIME, 'email');
    const cookie = await s.twoStep.rememberDevice({ uid: 'staff1' });
    const res = await s.call('POST', '/api/staff/settings/two-step/forget-devices', { cookie: `${lib.DEVICE_COOKIE}=${cookie}` });
    assert.equal(res.status, 200);
    assert.equal(res.body.forgotten, 1);
    assert.match(res.setCookie, new RegExp(`${lib.DEVICE_COOKIE}=;`));
    assert.equal(await s.twoStep.checkDevice(cookie, 'staff1'), false);
  } finally { await s.close(); }
});

test('staff turn the emailed code off and on for themselves; each change is in the audit and events logs', async () => {
  const s = await stack({ role: 'compliance' });
  try {
    await s.twoStep.grantPass('staff1', AUTH_TIME, 'email');
    const cookie = await s.twoStep.rememberDevice({ uid: 'staff1' });
    assert.equal((await s.call('PUT', '/api/staff/settings/two-step', { json: { enabled: 'no' } })).status, 400);
    const off = await s.call('PUT', '/api/staff/settings/two-step', { json: { enabled: false } });
    assert.equal(off.status, 200);
    assert.equal(off.body.emailTwoStepOff, true);
    assert.equal(await s.twoStep.isExempt('staff1'), true);
    assert.equal(await s.twoStep.checkDevice(cookie, 'staff1'), false, 'turning off forgets devices');
    const auditOff = s.audit.find((e) => e.eventType === 'STAFF_2FA_TURNED_OFF_BY_USER');
    assert.ok(auditOff && auditOff.userId === 'staff1' && auditOff.metadata.performedBy === 'staff1' && auditOff.metadata.changedAt);
    assert.equal(s.db.rows('staff-settings')[0].twoStep.changedBySelf, true);
    assert.deepEqual(
      { action: s.events[0].action, actor: s.events[0].actorUid, target: s.events[0].targetId, changedBy: s.events[0].details.changedBy },
      { action: 'staff-two-step-off', actor: 'staff1', target: 'staff1', changedBy: 'self' },
    );
    assert.ok(s.events[0].meta.changedAt);
    const on = await s.call('PUT', '/api/staff/settings/two-step', { json: { enabled: true } });
    assert.equal(on.status, 200);
    assert.equal(await s.twoStep.isExempt('staff1'), false);
    assert.ok(s.audit.some((e) => e.eventType === 'STAFF_2FA_TURNED_ON_BY_USER'));
    assert.equal(s.events[1].action, 'staff-two-step-on');
  } finally { await s.close(); }

  const customer = await stack({ role: 'default' });
  try {
    assert.equal((await customer.call('PUT', '/api/staff/settings/two-step', { json: { enabled: false } })).status, 403, 'staff only');
  } finally { await customer.close(); }
});

test('a pending sign-in cannot turn its own code off', async () => {
  const s = await stack();
  try {
    const res = await s.call('PUT', '/api/staff/settings/two-step', { json: { enabled: false } });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'SECOND_STEP_REQUIRED');
    assert.equal(await s.twoStep.isExempt('staff1'), false);
  } finally { await s.close(); }
});

test('a super admin can turn email two-step off for another staff user from the users table', async () => {
  const s = await stack({ role: 'super admin' });
  try {
    await s.twoStep.grantPass('staff1', AUTH_TIME, 'email');
    await s.db.collection('userroles').doc('claims1').set({ role: 'claims', email: 'c@nem-insurance.com' });
    await s.db.collection('userroles').doc('cust1').set({ role: 'default', email: 'cust@example.com' });
    const self = await s.call('PUT', '/api/users/staff1/email-two-step', { json: { enabled: false } });
    assert.equal(self.status, 400);
    assert.equal(self.body.code, 'USE_SETTINGS_PAGE');
    assert.equal((await s.call('PUT', '/api/users/cust1/email-two-step', { json: { enabled: false } })).body.code, 'NOT_STAFF');
    assert.equal((await s.call('PUT', '/api/users/nobody/email-two-step', { json: { enabled: false } })).status, 404);
    const off = await s.call('PUT', '/api/users/claims1/email-two-step', { json: { enabled: false } });
    assert.equal(off.status, 200);
    assert.equal(await s.twoStep.isExempt('claims1'), true);
    assert.ok(s.audit.some((e) => e.eventType === 'STAFF_2FA_TURNED_OFF_BY_ADMIN' && e.userId === 'claims1' && e.metadata.performedBy === 'staff1'));
    const event = s.events.find((e) => e.targetId === 'claims1');
    assert.equal(event.action, 'staff-two-step-off');
    assert.equal(event.actorUid, 'staff1');
    assert.equal(event.details.changedBy, 'super admin');
  } finally { await s.close(); }
});

// ---------- the live route table ----------

test('only the four sign-in code routes let a pending sign-in through; staff routes use requireAuth', () => {
  const { routes, find } = loadApp();
  const pending = routes.filter((r) => r.names.includes('requireAuthPendingSecondStep')).map((r) => `${r.methods.join(',')} ${r.path}`).sort();
  assert.deepEqual(pending, [
    'GET /api/auth/second-step',
    'POST /api/auth/second-step/resend',
    'POST /api/auth/second-step/start',
    'POST /api/auth/second-step/verify',
  ]);
  for (const [method, path] of [['GET', '/api/users'], ['GET', '/api/staff/settings'], ['PUT', '/api/forms/:collection/:id/status'],
    ['POST', '/api/users/change-password'], ['POST', '/api/claims/:collection/:id/transition'], ['PUT', '/api/users/:userId/email-two-step'],
    ['POST', '/api/staff/settings/two-step/forget-devices'], ['PUT', '/api/staff/settings/two-step']]) {
    const route = find(method, path);
    assert.ok(route, `${method} ${path}`);
    assert.ok(route.names.includes('requireAuth'), `${method} ${path}: ${route.names.join(', ')}`);
  }
  assert.ok(find('PUT', '/api/users/:userId/email-two-step').roles.includes('super admin'));
  assert.ok(!find('POST', '/api/logout').names.includes('requireAuth'), 'logout always works');
});
