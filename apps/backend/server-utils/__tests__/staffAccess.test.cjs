'use strict';

/**
 * Audit findings S-05, S-06, S-07, S-11 and S-19: who may use a session, which staff may see which
 * submissions, and which routes are gone or locked down. Each test fails on the code before the fix.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const { staffCanAccessCollection } = require('../../src/lib/formAccess.cjs');
const { createAuthMiddleware } = require('../../src/middleware/auth.cjs');
const { loadApp } = require('./helpers/loadApp.cjs');

const claims = (extra = {}) => ({ uid: 'c1', email: 'officer@nem-insurance.com', role: 'claims', ...extra });

// ---------------------------------------------------------------------------------------------
// S-06: role and assignment scope
// ---------------------------------------------------------------------------------------------

test('claims officers never see KYC, CDD or NFIU submissions', () => {
  for (const user of [claims(), claims({ claimAccessAll: true })]) {
    for (const collection of ['Individual-kyc-form', 'corporate-kyc-form', 'individual-nfiu-form', 'agentsCDD', 'brokers-kyc', 'formSubmissions']) {
      assert.equal(staffCanAccessCollection(user, collection), false, collection);
    }
  }
});

test('claims officers see only the claim types they are assigned to', () => {
  const motorOnly = claims({ assignedClaimCollections: ['motor-claims'] });
  assert.equal(staffCanAccessCollection(motorOnly, 'motor-claims'), true);
  assert.equal(staffCanAccessCollection(motorOnly, 'burglary-claims'), false);
  assert.equal(staffCanAccessCollection(claims({ claimAccessAll: true }), 'burglary-claims'), true);
  // Unit routing by email (customerFormPolicy) narrows a unit admin even without profile fields.
  const motorUnitAdmin = claims({ email: 'folahanoluwadaisi@nem-insurance.com' });
  assert.equal(staffCanAccessCollection(motorUnitAdmin, 'motor-claims'), true);
  assert.equal(staffCanAccessCollection(motorUnitAdmin, 'burglary-claims'), false);
  // Existing policy (claimAccessPolicy.test.ts): a claims user with no assignment at all keeps every claim type.
  assert.equal(staffCanAccessCollection(claims(), 'burglary-claims'), true);
});

test('compliance sees KYC, CDD and NFIU but not claims; admins see everything; others nothing', () => {
  const compliance = { uid: 'k', role: 'compliance' };
  assert.equal(staffCanAccessCollection(compliance, 'Individual-kyc-form'), true);
  assert.equal(staffCanAccessCollection(compliance, 'corporate-nfiu-form'), true);
  assert.equal(staffCanAccessCollection(compliance, 'motor-claims'), false);
  // Older Agents and Partners CDD collections, which the agents/partners viewers still read.
  assert.equal(staffCanAccessCollection(compliance, 'agents-kyc'), true);
  assert.equal(staffCanAccessCollection(compliance, 'partners-kyc'), true);
  assert.equal(staffCanAccessCollection({ uid: 'c', role: 'claims' }, 'agents-kyc'), false);
  for (const role of ['admin', 'super admin']) {
    assert.equal(staffCanAccessCollection({ role }, 'motor-claims'), true);
    assert.equal(staffCanAccessCollection({ role }, 'Individual-kyc-form'), true);
  }
  for (const role of ['broker', 'default', undefined]) {
    assert.equal(staffCanAccessCollection({ role }, 'motor-claims'), false);
  }
});

/** Calls a route's final handler with a fake request; returns { status, body }. */
async function callRoute(method, path, req) {
  const route = loadApp().find(method, path);
  assert.ok(route, `${method} ${path} is registered`);
  const handler = route.handlers[route.handlers.length - 1];
  let status = 200;
  let body;
  const res = {
    status(code) { status = code; return this; },
    json(payload) { body = payload; return this; },
  };
  const silenced = ['log', 'warn', 'error'];
  const original = silenced.map((k) => console[k]);
  silenced.forEach((k) => { console[k] = () => {}; });
  try {
    await handler({ params: {}, query: {}, body: {}, headers: {}, ...req }, res);
  } finally {
    silenced.forEach((k, i) => { console[k] = original[i]; });
  }
  return { status, body };
}

test('/api/forms routes refuse collections outside the caller\'s scope before reading anything', async () => {
  const motorOfficer = claims({ assignedClaimCollections: ['motor-claims'] });
  const list = await callRoute('GET', '/api/forms/:collection', { user: motorOfficer, params: { collection: 'Individual-kyc-form' } });
  assert.equal(list.status, 403);
  const otherUnit = await callRoute('GET', '/api/forms/:collection', { user: motorOfficer, params: { collection: 'burglary-claims' } });
  assert.equal(otherUnit.status, 403);
  const status = await callRoute('PUT', '/api/forms/:collection/:id/status', { user: motorOfficer, params: { collection: 'burglary-claims', id: 'x' }, body: { status: 'approved' } });
  assert.equal(status.status, 403);
  const multiple = await callRoute('POST', '/api/forms/multiple', { user: motorOfficer, body: { collections: ['motor-claims', 'Individual-kyc-form'] } });
  assert.equal(multiple.status, 403);
  const compliance = await callRoute('GET', '/api/forms/:collection', { user: { uid: 'k', role: 'compliance' }, params: { collection: 'motor-claims' } });
  assert.equal(compliance.status, 403);
});

test('only admins and super admins can hard-delete a submission', () => {
  const route = loadApp().find('DELETE', '/api/forms/:collectionName/:formId');
  assert.deepEqual([...route.roles].sort(), ['admin', 'super admin']);
});

// ---------------------------------------------------------------------------------------------
// S-07, S-11, S-19: removed and locked-down routes
// ---------------------------------------------------------------------------------------------

test('/api/update-claim-status is gone; claims move through the lifecycle API', () => {
  const { routes, find } = loadApp();
  assert.equal(routes.some((r) => r.path === '/api/update-claim-status'), false);
  assert.ok(find('POST', '/api/claims/:collection/:id/transition'));
});

test('every /api/audit route requires a signed-in caller; admin actions require staff', () => {
  const { routes, find } = loadApp();
  const auditRoutes = routes.filter((r) => r.path.startsWith('/api/audit/'));
  assert.ok(auditRoutes.length >= 6);
  for (const r of auditRoutes) assert.ok(r.names.includes('requireAuth'), `${r.path} lacks requireAuth`);
  assert.ok(find('POST', '/api/audit/admin_action').roles.includes('claims'));
  assert.ok(!find('POST', '/api/audit/admin_action').roles.includes('default'));
});

test('audit entries take the actor from the session, not the request body', async () => {
  const route = loadApp().find('POST', '/api/audit/form_view');
  const handler = route.handlers[route.handlers.length - 1];
  const source = handler.toString();
  assert.ok(!/req\.body[^;]*userId/.test(source) && !source.includes("headers['x-forwarded-for']"), source);
});

test('the advanced events log (raw IPs) is for super admins only', async () => {
  for (const role of ['claims', 'compliance', 'admin']) {
    const res = await callRoute('GET', '/api/events-logs', { user: { uid: 'u', role }, query: { advanced: 'true' } });
    assert.equal(res.status, 403, role);
  }
});

// ---------------------------------------------------------------------------------------------
// S-05: revoked tokens, disabled accounts, ending every session
// ---------------------------------------------------------------------------------------------

function fakeAuthDeps({ profile = { role: 'claims', email: 'a@b.c' }, sessionStore = { uid: 'u1' } } = {}) {
  const calls = { verifyIdToken: [], revoked: [], destroyed: [] };
  const admin = {
    auth: () => ({
      verifyIdToken: async (token, checkRevoked) => {
        calls.verifyIdToken.push({ token, checkRevoked });
        if (token !== 'good-id-token') throw Object.assign(new Error('bad'), { code: 'auth/argument-error' });
        return { uid: 'u1', email: 'a@b.c' };
      },
      revokeRefreshTokens: async (uid) => { calls.revoked.push(uid); },
    }),
  };
  const db = {
    collection: () => ({
      doc: () => ({
        get: async () => ({ exists: true, data: () => ({ ...profile }) }),
        update: async () => {},
      }),
    }),
  };
  const middleware = createAuthMiddleware({
    db,
    admin,
    // These tests are about credentials (S-05); the emailed staff code has its own tests
    // (staffEmailTwoStep.test.cjs).
    env: { STAFF_EMAIL_2FA: 'off' },
    logger: { info() {}, warn() {}, error() {} },
    logAuditSecurityEvent: async () => {},
    logSecurityEvent: async () => {},
    sessions: {
      resolveSession: async () => (sessionStore.uid ? { uid: sessionStore.uid, secondFactor: null } : null),
      destroyUserSessions: async (uid) => { calls.destroyed.push(uid); return 1; },
    },
  });
  return { middleware, calls };
}

async function runAuth(middleware, req) {
  let status = null;
  let nextCalled = false;
  const res = {
    status(code) { status = code; return this; },
    json() { return this; },
    clearCookie() {},
  };
  const original = console.log;
  console.log = () => {};
  try {
    await middleware.requireAuth({ cookies: {}, headers: {}, path: '/x', method: 'GET', ...req }, res, () => { nextCalled = true; });
  } finally {
    console.log = original;
  }
  return { status, nextCalled };
}

test('ID tokens are checked for revocation', async () => {
  const { middleware, calls } = fakeAuthDeps();
  const result = await runAuth(middleware, { headers: { authorization: 'Bearer good-id-token' } });
  assert.equal(result.nextCalled, true);
  assert.equal(calls.verifyIdToken[0].checkRevoked, true);
});

test('a userroles profile marked disabled is refused on both sign-in paths', async () => {
  const { middleware } = fakeAuthDeps({ profile: { role: 'admin', email: 'a@b.c', disabled: true, lastActivity: Date.now() } });
  const bearer = await runAuth(middleware, { headers: { authorization: 'Bearer good-id-token' } });
  assert.equal(bearer.status, 403);
  assert.equal(bearer.nextCalled, false);
  const cookie = await runAuth(middleware, { cookies: { __session: 'a'.repeat(64) } });
  assert.equal(cookie.status, 403);
  assert.equal(cookie.nextCalled, false);
});

test('cookie sessions carry the claim scope, so assignment checks work on that path too', async () => {
  const { middleware } = fakeAuthDeps({ profile: { role: 'claims', email: 'a@b.c', assignedClaimCollections: ['motor-claims'], lastActivity: Date.now() } });
  const req = { cookies: { __session: 'b'.repeat(64) }, headers: {}, path: '/x', method: 'GET' };
  const res = { status() { return this; }, json() { return this; }, clearCookie() {} };
  const original = console.log;
  console.log = () => {};
  await middleware.requireAuth(req, res, () => {});
  console.log = original;
  assert.deepEqual(req.user.assignedClaimCollections, ['motor-claims']);
  assert.equal(staffCanAccessCollection(req.user, 'burglary-claims'), false);
});

test('revokeUserAccess revokes refresh tokens, deletes sessions and forgets cached sessions', async () => {
  const store = { uid: 'u1' };
  const { middleware, calls } = fakeAuthDeps({ profile: { role: 'admin', email: 'a@b.c', lastActivity: Date.now() }, sessionStore: store });
  const token = 'c'.repeat(64);
  assert.equal((await runAuth(middleware, { cookies: { __session: token } })).nextCalled, true);
  store.uid = null; // the session document is deleted...
  assert.ok(await middleware.getCachedSession(token), '...but this instance still serves it from its cache');
  await middleware.revokeUserAccess('u1');
  assert.deepEqual(calls.revoked, ['u1']);
  assert.deepEqual(calls.destroyed, ['u1']);
  assert.equal(await middleware.getCachedSession(token), null, 'the cached session is forgotten');
});

test('user management ends sessions when an account is disabled, deleted or changes role', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../../src/routes/users.cjs'), 'utf8');
  const status = source.slice(source.indexOf("app.put('/api/users/:userId/status'"), source.indexOf("Reset a staff member's password"));
  assert.match(status, /await revokeUserAccess\(userId\)/);
  assert.match(status, /collection\('userroles'\)\.doc\(userId\)\.set\(\{ disabled \}, \{ merge: true \}\)/);
  const role = source.slice(source.indexOf('async function updateUserRole'), source.indexOf("app.put('/api/users/:userId/role'"));
  assert.match(role, /await revokeUserAccess\(userId\)/);
  const del = source.slice(source.indexOf("app.delete('/api/users/:userId'"));
  assert.ok(del.indexOf('revokeUserAccess(userId)') < del.indexOf('deleteUser(userId)'));
});

// Audit S-13: only server-set fields decide who owns a submission.
{
  const { customerOwnsSubmission } = require('../../src/lib/formAccess.cjs');
  const ada = { uid: 'ada-uid', email: 'Ada@Example.com' };

  test('S-13 the account that sent it owns it, by uid or by the server-set submittedBy', () => {
    assert.equal(customerOwnsSubmission(ada, { submittedByUid: 'ada-uid' }), true);
    assert.equal(customerOwnsSubmission(ada, { userUid: 'ada-uid' }), true);
    assert.equal(customerOwnsSubmission(ada, { submittedBy: 'ada@example.com ' }), true);
  });

  test('S-13 an email typed into the form grants nothing', () => {
    const brokerFiled = { submittedBy: 'broker@example.com', submittedByUid: 'broker-uid', email: 'ada@example.com', emailAddress: 'ada@example.com', userEmail: 'ada@example.com', submittedByEmail: 'ada@example.com' };
    assert.equal(customerOwnsSubmission(ada, brokerFiled), false);
    assert.equal(customerOwnsSubmission({ uid: 'broker-uid', email: 'broker@example.com' }, brokerFiled), true);
  });

  test('S-13 an unclaimed guest submission has no owner yet', () => {
    assert.equal(customerOwnsSubmission(ada, { guestEmail: 'ada@example.com', submittedBy: 'ada@example.com', submittedByUid: null }), false);
    assert.equal(customerOwnsSubmission(ada, { guestEmail: 'ada@example.com', submittedBy: 'ada@example.com', submittedByUid: 'ada-uid' }), true);
  });

  test('S-13 no user, no data or no email never matches', () => {
    assert.equal(customerOwnsSubmission(null, { submittedBy: 'x@example.com' }), false);
    assert.equal(customerOwnsSubmission(ada, null), false);
    assert.equal(customerOwnsSubmission({ uid: 'u' }, { submittedBy: '' }), false);
  });
}
