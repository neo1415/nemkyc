'use strict';

/**
 * What a sign-in writes to the staff events log. A normal sign-in writes one "login" row and
 * nothing that looks like an error; a wrong password, a refused session, a sign-out and password
 * events each write one plain row. The two-step status check answers 200, not a 403 that the
 * request log used to record as a warning on every such sign-in.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');

const { createAuthMiddleware } = require('../../src/middleware/auth.cjs');
const registerAuthRoutes = require('../../src/routes/auth.cjs');
const { authEvent, cleanEmail, failedSignInReason, AUTH_ACTIONS } = require('../authEvents.cjs');

for (const k of ['log', 'info', 'warn', 'error']) console[k] = () => {};

const SESSION_ID = 'b'.repeat(64);
const REQUIRED = { MFA_REQUIRED_ROLES: 'super admin,admin' };

function fakeDb(collections) {
  return {
    collection: (name) => ({
      doc: (id) => ({
        get: async () => {
          const data = collections[name]?.[id];
          return { exists: Boolean(data), data: () => data };
        },
        set: async () => {},
        update: async () => {},
      }),
    }),
  };
}

function fakeAdmin(decodedToken) {
  return {
    auth: () => ({
      verifyIdToken: async () => {
        if (!decodedToken) throw Object.assign(new Error('bad token'), { code: 'auth/argument-error' });
        return decodedToken;
      },
      getUser: async (uid) => ({ uid, multiFactor: { enrolledFactors: [] } }),
    }),
    firestore: { FieldValue: { serverTimestamp: () => 'now' } },
  };
}

async function serve(build) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  // What the real request logger would record for a refused request.
  const general = [];
  app.use((req, res, next) => {
    res.on('finish', () => { if (!req.skipGeneralLogging && res.statusCode >= 400) general.push(`${res.statusCode} ${req.method} ${req.path}`); });
    next();
  });
  build(app);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { url: `http://127.0.0.1:${server.address().port}`, general, close: () => new Promise((r) => server.close(r)) };
}

async function call(url, { method = 'GET', headers = {}, json } = {}) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: json === undefined ? undefined : JSON.stringify(json) });
  return { status: res.status, body: await res.json() };
}

/** The auth routes over in-memory Firestore; `events` collects every logAction() call. */
async function authApp({ role = 'default', secondFactor = null, env = {}, decodedToken, session = null, userroles } = {}) {
  const token = decodedToken === undefined
    ? { uid: 'u1', email: 'u1@example.com', firebase: { sign_in_provider: 'password', ...(secondFactor ? { sign_in_second_factor: secondFactor } : {}) } }
    : decodedToken;
  const db = fakeDb({ userroles: userroles || { u1: { role, name: 'User One', email: 'u1@example.com', lastActivity: Date.now() } } });
  const admin = fakeAdmin(token);
  // The emailed staff sign-in code has its own tests (staffEmailTwoStep.test.cjs).
  env = { STAFF_EMAIL_2FA: 'off', ...env };
  const auth = createAuthMiddleware({
    db, admin, env,
    logger: { info() {}, warn() {}, error() {} },
    logAuditSecurityEvent: async () => {},
    logSecurityEvent: async () => {},
    sessions: { resolveSession: async (id) => (id === SESSION_ID ? session : null) },
  });
  const events = [];
  const ctx = {
    admin, db,
    allowMissingSecondFactor: auth.allowMissingSecondFactor,
    createSession: async () => SESSION_ID,
    destroySession: async () => {},
    getLocationFromIP: async () => 'Local/Unknown',
    invalidateSessionCache: () => {},
    isAdminOrCompliance: auth.isAdminOrCompliance,
    isMfaMissingFor: auth.isMfaMissingFor,
    logAction: async (event) => { events.push(event); },
    logger: { error() {} },
    normalizeRole: auth.normalizeRole,
    requireAuth: auth.requireAuth,
    requireAuthPendingSecondStep: auth.requireAuthPendingSecondStep,
    staffEmailTwoStep: auth.staffEmailTwoStep,
    resolveAssignedClaimCollections: () => null,
    resolveSession: async (id) => (id === SESSION_ID ? session : null),
  };
  const server = await serve((app) => registerAuthRoutes(app, ctx));
  return { ...server, events };
}

const notErrorLike = (event) => event.severity === 'info' && event.details?.success !== false;

// ---------- helpers ----------

test('failed sign-in reasons are plain words; unknown codes are not copied into the log', () => {
  assert.deepEqual(failedSignInReason('auth/wrong-password'), { code: 'auth/wrong-password', text: 'Wrong password' });
  assert.deepEqual(failedSignInReason('auth/invalid-credential'), { code: 'auth/invalid-credential', text: 'Wrong email or password' });
  assert.deepEqual(failedSignInReason('<script>'), { code: 'other', text: 'Sign-in did not work' });
  assert.equal(cleanEmail('  Ada@Example.COM '), 'ada@example.com');
  assert.equal(cleanEmail('not an email'), null);
  assert.equal(cleanEmail(`${'a'.repeat(250)}@example.com`), null);
});

test('an auth event carries who, what and why, with warning only for failures', () => {
  const req = { method: 'POST', path: '/x', headers: { 'user-agent': 'UA' }, ipData: { masked: '1.2.x.x' } };
  const ok = authEvent({ action: AUTH_ACTIONS.LOGIN, req, user: { uid: 'u1', email: 'a@b.co', name: 'Ada', role: 'admin' } });
  assert.equal(ok.severity, 'info');
  assert.equal(ok.actorDisplayName, 'Ada');
  assert.equal(ok.details.success, true);
  const bad = authEvent({ action: AUTH_ACTIONS.FAILED_LOGIN, req, email: 'a@b.co', reason: failedSignInReason('auth/wrong-password') });
  assert.equal(bad.severity, 'warning');
  assert.equal(bad.details.reasonText, 'Wrong password');
  assert.equal(bad.details.success, false);
});

// ---------- a normal sign-in ----------

test('a normal sign-in writes exactly one "login" row and nothing error-like', async () => {
  for (const role of ['default', 'broker', 'admin', 'super admin']) {
    const app = await authApp({ role });
    try {
      const res = await call(`${app.url}/api/exchange-token`, { method: 'POST', json: { idToken: 'x' } });
      assert.equal(res.status, 200, role);
      // The browser's two-step check for staff right after sign-in.
      const status = await call(`${app.url}/api/auth/mfa-status/u1`, { headers: { Authorization: 'Bearer x' } });
      assert.equal(status.status, 200, role);
      assert.equal(status.body.mfaRequired, false);
      assert.deepEqual(app.events.map((e) => e.action), ['login'], role);
      assert.ok(app.events.every(notErrorLike), role);
      assert.equal(app.events[0].actorEmail, 'u1@example.com');
      assert.equal(app.events[0].details.loginMethod, 'password');
      assert.deepEqual(app.general, [], `${role}: no refused request for the general log`);
    } finally {
      await app.close();
    }
  }
});

test('with two-step sign-in required, the status check answers 200 "set it up" instead of a 403', async () => {
  const app = await authApp({ role: 'admin', env: REQUIRED });
  try {
    const exchange = await call(`${app.url}/api/exchange-token`, { method: 'POST', json: { idToken: 'x' } });
    assert.equal(exchange.status, 403);
    assert.equal(exchange.body.code, 'MFA_REQUIRED');
    const status = await call(`${app.url}/api/auth/mfa-status/u1`, { headers: { Authorization: 'Bearer x' } });
    assert.equal(status.status, 200);
    assert.equal(status.body.mfaRequired, true);
    assert.equal(status.body.code, 'MFA_REQUIRED');
    // One clear row says why; the request log has nothing to add.
    assert.deepEqual(app.events.map((e) => [e.action, e.details.reason]), [['login-blocked', 'MFA_REQUIRED']]);
    assert.equal(app.events[0].details.reasonText, 'Two-step sign-in must be set up first');
    assert.deepEqual(app.general, []);

    // Until it is set up, the check answers only about the caller, not other accounts.
    const other = await call(`${app.url}/api/auth/mfa-status/someone-else`, { headers: { Authorization: 'Bearer x' } });
    assert.equal(other.status, 403);
  } finally {
    await app.close();
  }
});

test('with the second factor passed, the sign-in row records it', async () => {
  const app = await authApp({ role: 'admin', env: REQUIRED, secondFactor: 'totp' });
  try {
    const res = await call(`${app.url}/api/exchange-token`, { method: 'POST', json: { idToken: 'x' } });
    assert.equal(res.status, 200);
    assert.equal(app.events.length, 1);
    assert.equal(app.events[0].details.secondFactor, 'totp');
  } finally {
    await app.close();
  }
});

test('a disabled account and an unusable token each write one "login-blocked" row', async () => {
  const disabled = await authApp({ userroles: { u1: { role: 'default', email: 'u1@example.com', disabled: true } } });
  try {
    assert.equal((await call(`${disabled.url}/api/exchange-token`, { method: 'POST', json: { idToken: 'x' } })).status, 403);
    assert.deepEqual(disabled.events.map((e) => [e.action, e.details.reason]), [['login-blocked', 'ACCOUNT_DISABLED']]);
  } finally {
    await disabled.close();
  }
  const revoked = await authApp({ decodedToken: null });
  try {
    assert.equal((await call(`${revoked.url}/api/exchange-token`, { method: 'POST', json: { idToken: 'x' } })).status, 401);
    assert.deepEqual(revoked.events.map((e) => [e.action, e.details.reason]), [['login-blocked', 'INVALID_TOKEN']]);
  } finally {
    await revoked.close();
  }
});

// ---------- failed sign-in and password reset reported by the browser ----------

test('a wrong password is logged once as "failed-login" with the reason, and a password is never kept', async () => {
  const app = await authApp();
  try {
    const res = await call(`${app.url}/api/public/auth-events`, {
      method: 'POST',
      json: { type: 'sign-in-failed', email: 'Ada@Example.com', code: 'auth/wrong-password', password: 'Secret-pass-1' },
    });
    assert.equal(res.status, 202);
    assert.equal(app.events.length, 1);
    const [event] = app.events;
    assert.equal(event.action, 'failed-login');
    assert.equal(event.severity, 'warning');
    assert.equal(event.actorEmail, 'ada@example.com');
    assert.equal(event.details.reasonText, 'Wrong password');
    assert.ok(!JSON.stringify(event).includes('Secret-pass-1'));
  } finally {
    await app.close();
  }
});

test('the browser can report a finished password reset; anything else is refused and not logged', async () => {
  const app = await authApp();
  try {
    assert.equal((await call(`${app.url}/api/public/auth-events`, { method: 'POST', json: { type: 'password-reset-completed', email: 'ada@example.com' } })).status, 202);
    assert.equal((await call(`${app.url}/api/public/auth-events`, { method: 'POST', json: { type: 'login', email: 'ada@example.com' } })).status, 400);
    assert.equal((await call(`${app.url}/api/public/auth-events`, { method: 'POST', json: { type: 'sign-in-failed', email: 'nope' } })).status, 400);
    assert.deepEqual(app.events.map((e) => e.action), ['password-reset-completed']);
  } finally {
    await app.close();
  }
});

// ---------- sign-out ----------

test('a sign-out is logged with the person\'s name; one with no session left writes nothing', async () => {
  const app = await authApp({ session: { uid: 'u1' }, decodedToken: null });
  try {
    const res = await call(`${app.url}/api/logout`, { method: 'POST', headers: { Cookie: `__session=${SESSION_ID}` } });
    assert.equal(res.status, 200);
    assert.deepEqual(app.events.map((e) => [e.action, e.actorEmail, e.actorDisplayName]), [['logout', 'u1@example.com', 'User One']]);
    await call(`${app.url}/api/logout`, { method: 'POST' });
    assert.equal(app.events.length, 1);
  } finally {
    await app.close();
  }
});
