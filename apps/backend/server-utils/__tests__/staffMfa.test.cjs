'use strict';

/**
 * Two-step sign-in for staff (audit S-04): the MFA_REQUIRED_ROLES policy, the auth middleware
 * check for both credential types (Firebase ID token and server session), the token exchange,
 * and the super-admin "turn off two-step sign-in" endpoint.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const { body, param, validationResult } = require('express-validator');

const { parseRequiredRoles, isMfaMissing } = require('../../src/lib/mfaPolicy.cjs');
const { createAuthMiddleware } = require('../../src/middleware/auth.cjs');
const registerAuthRoutes = require('../../src/routes/auth.cjs');
const registerUserRoutes = require('../../src/routes/users.cjs');

const SESSION_ID = 'a'.repeat(64);

// The middleware and routes log every request. Under `node --test` a child's stdout carries the
// test protocol, and stray emoji lines corrupt it, so this file stays quiet.
for (const k of ['log', 'info', 'warn']) console[k] = () => {};

/** In-memory stand-in for the few Firestore calls these routes make. */
function fakeDb(collections) {
  return {
    collection: (name) => ({
      doc: (id) => ({
        get: async () => {
          const data = collections[name]?.[id];
          return { exists: Boolean(data), data: () => data, ref: { delete: async () => {} } };
        },
        set: async () => {},
        update: async () => {},
      }),
    }),
  };
}

function fakeAdmin({ decodedToken = null, authUsers = {} } = {}) {
  const calls = { updateUser: [] };
  const admin = {
    auth: () => ({
      verifyIdToken: async () => {
        if (!decodedToken) throw new Error('not an ID token');
        return decodedToken;
      },
      getUser: async (uid) => {
        if (!authUsers[uid]) throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
        return authUsers[uid];
      },
      updateUser: async (uid, update) => { calls.updateUser.push({ uid, update }); },
    }),
    firestore: { FieldValue: { serverTimestamp: () => 'now' } },
  };
  return { admin, calls };
}

function middleware({ env, admin, db, session = null }) {
  return createAuthMiddleware({
    db,
    admin,
    env,
    logger: { info() {}, warn() {}, error() {} },
    logAuditSecurityEvent: async () => {},
    logSecurityEvent: async () => {},
    sessions: { resolveSession: async (id) => (id === SESSION_ID ? session : null) },
  });
}

/** Starts an app on an ephemeral port; returns { url, close }. */
async function serve(build) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  build(app);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

async function call(url, { method = 'GET', headers = {}, json } = {}) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  return { status: res.status, body: await res.json() };
}

/** GET /staff behind requireAuth, for one user record and one credential. */
async function staffRequest({ role, env, secondFactor, credential }) {
  const db = fakeDb({ userroles: { u1: { role, email: 'u1@example.com', lastActivity: Date.now() } } });
  const decodedToken = credential === 'idToken'
    ? { uid: 'u1', email: 'u1@example.com', firebase: secondFactor ? { sign_in_second_factor: secondFactor } : {} }
    : null;
  const { admin } = fakeAdmin({ decodedToken });
  const { requireAuth } = middleware({ env, admin, db, session: { uid: 'u1', secondFactor: secondFactor || null } });
  const server = await serve((app) => app.get('/staff', requireAuth, (_req, res) => res.json({ ok: true })));
  try {
    const headers = credential === 'idToken'
      ? { Authorization: 'Bearer some-id-token' }
      : { Cookie: `__session=${SESSION_ID}` };
    return await call(`${server.url}/staff`, { headers });
  } finally {
    await server.close();
  }
}

// The TOTP policy on its own: the emailed staff code is switched off here and tested in
// staffEmailTwoStep.test.cjs.
const NO_EMAIL_CODE = { STAFF_EMAIL_2FA: 'off' };
const REQUIRED = { MFA_REQUIRED_ROLES: 'super admin,admin', ...NO_EMAIL_CODE };

// ---------- policy ----------

test('MFA_REQUIRED_ROLES: empty forces nobody; only staff roles can be listed', () => {
  const normalize = (r) => (r.trim().toLowerCase() === 'superadmin' ? 'super admin' : r.trim().toLowerCase());
  assert.deepEqual([...parseRequiredRoles('', normalize)], []);
  assert.deepEqual([...parseRequiredRoles(undefined, normalize)], []);
  assert.deepEqual([...parseRequiredRoles(' SuperAdmin , Admin ,, claims', normalize)], ['super admin', 'admin', 'claims']);
  assert.deepEqual([...parseRequiredRoles('broker,default,admin', normalize)], ['admin']);
  const roles = new Set(['admin']);
  assert.equal(isMfaMissing('admin', null, roles), true);
  assert.equal(isMfaMissing('admin', 'totp', roles), false);
  assert.equal(isMfaMissing('claims', null, roles), false);
});

// ---------- middleware ----------

for (const credential of ['idToken', 'session']) {
  test(`${credential}: a required staff role without a second factor gets 403 MFA_REQUIRED`, async () => {
    for (const role of ['admin', 'super admin', 'superadmin']) {
      const res = await staffRequest({ role, env: REQUIRED, credential });
      assert.equal(res.status, 403, role);
      assert.equal(res.body.code, 'MFA_REQUIRED');
    }
  });

  test(`${credential}: a required staff role with a second factor gets through`, async () => {
    const res = await staffRequest({ role: 'admin', env: REQUIRED, secondFactor: 'totp', credential });
    assert.equal(res.status, 200);
  });

  test(`${credential}: roles outside the list, brokers and customers are never forced`, async () => {
    for (const role of ['claims', 'compliance', 'broker', 'default']) {
      const res = await staffRequest({ role, env: REQUIRED, credential });
      assert.equal(res.status, 200, role);
    }
  });

  test(`${credential}: with MFA_REQUIRED_ROLES unset nobody is forced`, async () => {
    const res = await staffRequest({ role: 'super admin', env: NO_EMAIL_CODE, credential });
    assert.equal(res.status, 200);
  });
}

// ---------- token exchange ----------

async function exchange({ role, secondFactor, env = REQUIRED }) {
  const db = fakeDb({ userroles: { u1: { role, name: 'U One', email: 'u1@example.com' } } });
  const decodedToken = { uid: 'u1', email: 'u1@example.com', firebase: secondFactor ? { sign_in_second_factor: secondFactor } : {} };
  const { admin } = fakeAdmin({ decodedToken });
  const auth = middleware({ env, admin, db });
  const sessions = [];
  const ctx = {
    admin,
    db,
    createSession: async (uid, _req, options) => { sessions.push({ uid, ...options }); return SESSION_ID; },
    destroySession: async () => {},
    getLocationFromIP: async () => null,
    invalidateSessionCache: () => {},
    isAdminOrCompliance: auth.isAdminOrCompliance,
    isMfaMissingFor: auth.isMfaMissingFor,
    logAction: async () => {},
    logger: { error() {} },
    normalizeRole: auth.normalizeRole,
    requireAuth: auth.requireAuth,
    resolveAssignedClaimCollections: () => null,
    staffEmailTwoStep: auth.staffEmailTwoStep,
  };
  const server = await serve((app) => registerAuthRoutes(app, ctx));
  try {
    const res = await call(`${server.url}/api/exchange-token`, { method: 'POST', json: { idToken: 'x' } });
    return { ...res, sessions };
  } finally {
    await server.close();
  }
}

test('exchange-token refuses a session to a required staff role without a second factor', async () => {
  const res = await exchange({ role: 'super admin' });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'MFA_REQUIRED');
  assert.equal(res.body.requireMFAEnrollment, true);
  assert.deepEqual(res.sessions, []);
});

test('exchange-token records the second factor in the session it mints', async () => {
  const res = await exchange({ role: 'super admin', secondFactor: 'totp' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.sessions, [{ uid: 'u1', secondFactor: 'totp', authTime: null, secondStep: null }]);
});

test('exchange-token still serves customers and brokers without a second factor', async () => {
  for (const role of ['default', 'broker']) {
    const res = await exchange({ role });
    assert.equal(res.status, 200, role);
    assert.deepEqual(res.sessions, [{ uid: 'u1', secondFactor: null, authTime: null, secondStep: null }]);
  }
});

// ---------- turning off a user's two-step sign-in ----------

async function resetMfa(targetUid) {
  const { admin, calls } = fakeAdmin({
    authUsers: { staff1: { uid: 'staff1', email: 'staff1@example.com', multiFactor: { enrolledFactors: [{ factorId: 'totp' }] } } },
  });
  const audit = [];
  const signedIn = (req, _res, next) => { req.user = { uid: 'boss', email: 'boss@example.com', role: 'super admin' }; next(); };
  const ctx = new Proxy({
    admin, body, param, validationResult,
    db: fakeDb({}),
    requireAuth: signedIn,
    requireSuperAdmin: (_req, _res, next) => next(),
    logAuditSecurityEvent: async (event) => { audit.push(event); },
    userCreationRateLimit: (_req, _res, next) => next(),
  }, { get: (target, key) => (key in target ? target[key] : () => {}) });
  const server = await serve((app) => registerUserRoutes(app, ctx));
  try {
    const res = await call(`${server.url}/api/users/${targetUid}/mfa`, { method: 'DELETE' });
    return { ...res, calls, audit };
  } finally {
    await server.close();
  }
}

test('a super admin can turn off another user\'s two-step sign-in, and it is audit-logged', async () => {
  const res = await resetMfa('staff1');
  assert.equal(res.status, 200);
  assert.deepEqual(res.calls.updateUser, [{ uid: 'staff1', update: { multiFactor: { enrolledFactors: [] } } }]);
  assert.equal(res.audit.length, 1);
  assert.equal(res.audit[0].eventType, 'MFA_RESET_BY_ADMIN');
  assert.equal(res.audit[0].userId, 'staff1');
  assert.equal(res.audit[0].metadata.performedBy, 'boss');
  assert.deepEqual(res.audit[0].metadata.removedFactors, ['totp']);
});

test('a super admin cannot turn off their own two-step sign-in; unknown users get 404', async () => {
  const self = await resetMfa('boss');
  assert.equal(self.status, 400);
  assert.equal(self.body.code, 'CANNOT_RESET_OWN_MFA');
  assert.deepEqual(self.calls.updateUser, []);

  const missing = await resetMfa('nobody');
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.calls.updateUser, []);
});
