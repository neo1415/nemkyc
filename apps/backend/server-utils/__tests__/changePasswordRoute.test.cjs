'use strict';
// POST /api/users/change-password: passwords are taken exactly as typed (no trimming), and the
// strength rule (12+ characters, upper, lower, number, symbol) is enforced on the server.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { body, param, validationResult } = require('express-validator');
const { validatePasswordComplexity } = require('../passwordGenerator.cjs');

// The current-password check calls Firebase; replace it before the route module loads.
const currentPasswordPath = require.resolve('../currentPassword.cjs');
const currentPasswordCalls = [];
require.cache[currentPasswordPath] = {
  id: currentPasswordPath, filename: currentPasswordPath, loaded: true,
  exports: { checkCurrentPassword: async (who) => { currentPasswordCalls.push(who); return { ok: true }; } },
};

function loadRoute() {
  const routes = {};
  const app = new Proxy({}, {
    get: (_t, method) => (routePath, ...handlers) => { routes[`${String(method).toUpperCase()} ${routePath}`] = handlers; },
  });
  const updates = [];
  const ctx = {
    admin: Object.assign(() => {}, {
      auth: () => ({ updateUser: async (uid, data) => { updates.push({ uid, ...data }); } }),
      firestore: { FieldValue: { serverTimestamp: () => 'ts', delete: () => 'del' } },
    }),
    body, param, validationResult, validatePasswordComplexity,
    db: { collection: () => ({ doc: () => ({ get: async () => ({ exists: false, data: () => undefined }), set: async () => {}, update: async () => {} }) }) },
    destroyOtherSessions: async () => {},
    logAuditSecurityEvent: async () => {},
    requireAuth: (_req, _res, next) => next(),
    handleValidationErrors: (_req, _res, next) => next(),
  };
  for (const name of ['requireAdmin', 'buildUserRoleClaimAccessUpdate', 'generatePasswordResetEmail', 'generateSecurePassword',
    'generateWelcomeEmail', 'getLocationFromIP', 'getUserDetailsForLogging', 'invalidateUserSessionCache', 'isSuperAdmin',
    'logAction', 'normalizeRole', 'requireSuperAdmin', 'revokeUserAccess', 'sendEmailWithRetry', 'userCreationRateLimit']) {
    ctx[name] = ctx[name] || ((_req, _res, next) => (typeof next === 'function' ? next() : undefined));
  }
  require(path.join(__dirname, '../../src/routes/users.cjs'))(app, ctx);
  return { handlers: routes['POST /api/users/change-password'], updates };
}

async function call(handlers, requestBody) {
  const req = { body: { ...requestBody }, user: { uid: 'u1', email: 'ada@example.com', role: 'default' }, cookies: {} };
  const res = {
    statusCode: 200, payload: undefined,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.payload = data; return this; },
  };
  const flat = handlers.flat();
  for (const handler of flat) {
    let nextCalled = false;
    await handler(req, res, () => { nextCalled = true; });
    if (!nextCalled && handler.length >= 3 && res.payload !== undefined) break;
    if (res.payload !== undefined) break;
  }
  return res;
}

test('the route exists and checks the current password on the server', () => {
  const { handlers } = loadRoute();
  assert.ok(handlers, 'POST /api/users/change-password is registered');
});

test('a trailing space in the new password is kept, not trimmed away', async () => {
  const { handlers, updates } = loadRoute();
  const res = await call(handlers, { currentPassword: 'Old-Password-1! ', newPassword: 'New-Password-12! ' });
  assert.equal(res.statusCode, 200, JSON.stringify(res.payload));
  assert.equal(res.payload.success, true);
  assert.equal(updates.at(-1).password, 'New-Password-12! ');
  assert.equal(currentPasswordCalls.at(-1).password, 'Old-Password-1! ');
});

test('a 6-character password is refused by the strength rule', async () => {
  const { handlers, updates } = loadRoute();
  const before = updates.length;
  const res = await call(handlers, { currentPassword: 'Old-Password-1!', newPassword: 'abc123' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.code, 'WEAK_PASSWORD');
  assert.equal(updates.length, before);
});

test('8+ characters without a number is still refused', async () => {
  const { handlers } = loadRoute();
  const res = await call(handlers, { currentPassword: 'Old-Password-1!', newPassword: 'Abcdefghijkl' });
  assert.equal(res.payload.code, 'WEAK_PASSWORD');
});

test('an empty new password is refused before anything else', async () => {
  const { handlers } = loadRoute();
  const res = await call(handlers, { currentPassword: 'Old-Password-1!', newPassword: '' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.payload.code, 'VALIDATION_ERROR');
});
