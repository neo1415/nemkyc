'use strict';
// Adding staff with a temporary password: generation, hashing, the 72-hour expiry, who may add which
// role, resend, the forced first change (enforced by the server), and that the password never
// reaches a log, a stored document or an API reply.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { body, param, validationResult } = require('express-validator');
const { validatePasswordComplexity } = require('../passwordGenerator.cjs');
const { buildUserRoleClaimAccessUpdate } = require('../customerFormPolicy.cjs');
const templates = require('../emailTemplates.cjs');
const inv = require('../staffInvites.cjs');
const { createAuthMiddleware, passwordChangeGate } = require('../../src/middleware/auth.cjs');

// The Firebase REST password check is not used for a forced change; fail loudly if it is.
const currentPasswordPath = require.resolve('../currentPassword.cjs');
let restChecks = 0;
require.cache[currentPasswordPath] = {
  id: currentPasswordPath, filename: currentPasswordPath, loaded: true,
  exports: { checkCurrentPassword: async () => { restChecks += 1; return { ok: true }; } },
};

const HOUR = 60 * 60 * 1000;

// ---------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------

test('temporary passwords are 12 random characters in three groups and pass the password rule', () => {
  const seen = new Set();
  for (let i = 0; i < 300; i += 1) {
    const pw = inv.generateTemporaryPassword();
    assert.match(pw, /^[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}$/);
    assert.ok(/[A-Z]/.test(pw) && /[a-z]/.test(pw) && /[0-9]/.test(pw), pw);
    assert.equal(validatePasswordComplexity(pw).valid, true);
    assert.doesNotMatch(pw, /[0O1lI]/, 'no characters that are easy to misread');
    seen.add(pw);
  }
  assert.equal(seen.size, 300, 'no repeats');
});

test('only a scrypt hash of the temporary password is kept, salted per password', () => {
  const pw = 'Hk7q-Pm4x-Tz9b';
  const a = inv.hashTemporaryPassword(pw);
  const b = inv.hashTemporaryPassword(pw);
  assert.equal(a.algo, 'scrypt');
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.hash, b.hash);
  assert.ok(!JSON.stringify(a).includes(pw) && !JSON.stringify(a).includes('Hk7q'));
  assert.equal(inv.verifyTemporaryPasswordHash(pw, a), true);
  assert.equal(inv.verifyTemporaryPasswordHash('Hk7q-Pm4x-Tz9c', a), false);
  assert.equal(inv.verifyTemporaryPasswordHash(pw, null), false);
});

test('a temporary password works for 72 hours, then is refused as expired before it is compared', () => {
  assert.equal(inv.TEMP_PASSWORD_TTL_MS, 72 * HOUR);
  const now = Date.UTC(2026, 11, 1, 9);
  const record = inv.buildTemporaryPasswordRecord('Hk7q-Pm4x-Tz9b', { now, issuedBy: 'admin1' });
  assert.equal(record.expiresAt - record.issuedAt, 72 * HOUR);
  assert.deepEqual(inv.checkTemporaryPassword('Hk7q-Pm4x-Tz9b', record, now + 71 * HOUR), { ok: true });
  assert.deepEqual(inv.checkTemporaryPassword('wrong', record, now + HOUR), { ok: false, reason: 'wrong' });
  assert.deepEqual(inv.checkTemporaryPassword('Hk7q-Pm4x-Tz9b', record, now + 72 * HOUR), { ok: false, reason: 'expired' });
  assert.deepEqual(inv.checkTemporaryPassword('anything', {}, now), { ok: false, reason: 'none' });
  assert.equal(inv.temporaryPasswordState({ ...record, expiresAt: { toMillis: () => now - 1 } }, now), 'expired');
});

test('only a super admin adds admins and super admins; admins add claims and compliance', () => {
  assert.deepEqual(inv.rolesManageableBy('super admin'), ['claims', 'compliance', 'admin', 'super admin']);
  assert.deepEqual(inv.rolesManageableBy('superAdmin'), ['claims', 'compliance', 'admin', 'super admin']);
  assert.deepEqual(inv.rolesManageableBy('admin'), ['claims', 'compliance']);
  for (const actor of ['compliance', 'claims', 'broker', 'default', undefined]) assert.deepEqual(inv.rolesManageableBy(actor), []);
  assert.equal(inv.canManageStaffRole('admin', 'super admin'), false);
  assert.equal(inv.canManageStaffRole('admin', 'admin'), false);
  assert.equal(inv.canManageStaffRole('admin', 'compliance'), true);
  assert.equal(inv.canManageStaffRole('super admin', 'default'), false, 'staff roles only');
});

test('departments come from the one shared list', () => {
  assert.deepEqual(inv.STAFF_DEPARTMENTS, ['Compliance', 'Claims', 'Underwriting', 'IT', 'Customer Service', 'Finance', 'Management', 'Other']);
  assert.equal(inv.normalizeDepartment('customer service'), 'Customer Service');
  assert.equal(inv.normalizeDepartment('Marketing'), null);
});

test('the invite email carries the password, the expiry, role and department, and the sign-in link', () => {
  const mail = templates.generateWelcomeEmail({
    fullName: 'Ada Obi', email: 'ada@example.com', temporaryPassword: 'Hk7q-Pm4x-Tz9b', loginUrl: 'https://forms.example/auth/signin',
    role: 'compliance', department: 'Compliance', invitedBy: 'Olu', expiresAtText: inv.formatExpiry(Date.UTC(2026, 11, 16, 13, 5)),
  });
  for (const part of ['Hk7q-Pm4x-Tz9b', 'Wednesday 16 December 2026 at 14:05', 'Compliance', 'https://forms.example/auth/signin', 'works once']) {
    assert.ok(mail.text.includes(part), part);
    assert.ok(mail.html.includes(part), part);
  }
});

// ---------------------------------------------------------------------------------------------
// Routes, against an in-memory Firestore and Auth
// ---------------------------------------------------------------------------------------------

const DELETE = Symbol('delete');
class Increment { constructor(n) { this.n = n; } }

function fakeFirestore() {
  const store = new Map();
  const coll = (name) => { if (!store.has(name)) store.set(name, new Map()); return store.get(name); };
  const apply = (current, data) => {
    const out = { ...current };
    for (const [k, v] of Object.entries(data)) {
      if (v === DELETE) delete out[k];
      else if (v instanceof Increment) out[k] = (out[k] || 0) + v.n;
      else out[k] = v;
    }
    return out;
  };
  const ref = (name, id) => ({
    id,
    async get() { const d = coll(name).get(id); return { id, exists: d !== undefined, data: () => (d ? { ...d } : undefined) }; },
    async set(data, opts = {}) { coll(name).set(id, apply(opts.merge ? coll(name).get(id) || {} : {}, data)); },
    async update(data) { if (!coll(name).has(id)) throw new Error('NOT_FOUND'); coll(name).set(id, apply(coll(name).get(id), data)); },
    async delete() { coll(name).delete(id); },
  });
  return {
    store,
    row: (name, id) => coll(name).get(id),
    collection: (name) => ({
      doc: (id) => ref(name, id),
      async get() { return { docs: [...coll(name).entries()].map(([id, d]) => ({ id, data: () => ({ ...d }) })) }; },
    }),
    batch() {
      const ops = [];
      return { set: (r, d, o) => ops.push(() => r.set(d, o)), commit: async () => { for (const op of ops) await op(); } };
    },
  };
}

function setup({ emailFails = false } = {}) {
  const db = fakeFirestore();
  const authUsers = new Map();
  const sent = [];
  const logs = [];
  const audit = [];
  const revoked = [];
  let seq = 0;
  const auth = {
    async getUserByEmail(email) {
      const u = [...authUsers.values()].find((x) => x.email === email);
      if (!u) throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
      return u;
    },
    async createUser(data) { const uid = `u${++seq}`; authUsers.set(uid, { uid, ...data }); return { uid, ...data }; },
    async updateUser(uid, data) { authUsers.set(uid, { ...authUsers.get(uid), ...data }); },
    async deleteUser(uid) { authUsers.delete(uid); },
    async listUsers() { return { users: [] }; },
  };
  const admin = Object.assign(() => {}, {
    auth: () => auth,
    firestore: {
      FieldValue: { serverTimestamp: () => 'ts', delete: () => DELETE, increment: (n) => new Increment(n) },
      Timestamp: { fromMillis: (ms) => ({ toMillis: () => ms }) },
    },
  });
  const routes = {};
  const app = new Proxy({}, { get: (_t, method) => (p, ...handlers) => { routes[`${String(method).toUpperCase()} ${p}`] = handlers.flat(); } });
  const normalizeRole = (r) => inv.normalizeStaffRole(r) || 'default';
  const ctx = {
    admin, db, body, param, validationResult, validatePasswordComplexity, buildUserRoleClaimAccessUpdate,
    generateWelcomeEmail: templates.generateWelcomeEmail,
    generatePasswordResetEmail: templates.generatePasswordResetEmail,
    generateSecurePassword: () => { throw new Error('not used'); },
    getLocationFromIP: async () => 'Lagos',
    getUserDetailsForLogging: async () => ({}),
    handleValidationErrors: (req, res, next) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
      return next();
    },
    invalidateUserSessionCache: () => {},
    isSuperAdmin: (r) => normalizeRole(r) === 'super admin',
    logAction: async (row) => { logs.push(row); },
    logAuditSecurityEvent: async (row) => { audit.push(row); },
    normalizeRole,
    destroyOtherSessions: async () => 0,
    requireAuth: (_req, _res, next) => next(),
    requireAdmin: (req, res, next) => (['admin', 'super admin'].includes(req.user.role) ? next() : res.status(403).json({ error: 'no' })),
    requireSuperAdmin: (req, res, next) => (req.user.role === 'super admin' ? next() : res.status(403).json({ error: 'no' })),
    revokeUserAccess: async (uid) => { revoked.push(uid); },
    sendEmailWithRetry: async (mail) => { sent.push(mail); return emailFails ? { success: false, error: 'connect ECONNREFUSED' } : { success: true }; },
    userCreationRateLimit: (_req, _res, next) => next(),
    buildNotificationRoleQuery: () => [],
  };
  delete require.cache[require.resolve('../../src/routes/users.cjs')];
  require(path.join(__dirname, '../../src/routes/users.cjs'))(app, ctx);

  async function call(key, { user, body: reqBody = {}, params = {} }) {
    const req = { body: reqBody, params, user, cookies: {}, headers: {}, originalUrl: key.split(' ')[1] };
    const res = {
      statusCode: 200, payload: undefined,
      status(c) { this.statusCode = c; return this; },
      json(d) { this.payload = d; return this; },
    };
    for (const handler of routes[key]) {
      let next = false;
      await handler(req, res, () => { next = true; });
      if (!next) break;
    }
    return { status: res.statusCode, body: res.payload };
  }
  return { db, authUsers, sent, logs, audit, revoked, call, routes };
}

const superAdmin = { uid: 'sa', email: 'olu@example.com', name: 'Olu Super', role: 'super admin' };
const anAdmin = { uid: 'ad', email: 'ife@example.com', name: 'Ife Admin', role: 'admin' };
const newStaff = { fullName: 'Ada Obi', email: 'Ada.Obi@Example.com', role: 'compliance', department: 'Compliance' };
const passwordIn = (mail) => /Temporary password: (\S+)/.exec(mail.text)[1];

test('a super admin adds a compliance officer: account, hashed invite, email with the password, events', async () => {
  const t = setup();
  const r = await t.call('POST /api/users/create', { user: superAdmin, body: newStaff });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.emailSent, true);
  const uid = r.body.user.uid;
  const pw = passwordIn(t.sent[0]);
  assert.equal(t.sent[0].to, 'ada.obi@example.com');
  assert.equal(t.authUsers.get(uid).password, pw, 'the temporary password is the Firebase password');
  assert.equal(t.db.row('userroles', uid).role, 'compliance');
  assert.equal(t.db.row('userroles', uid).department, 'Compliance');
  assert.equal(t.db.row('userroles', uid).mustChangePassword, true);
  assert.equal(t.db.row('users', uid).mustChangePassword, true);
  const invite = t.db.row('staffInvites', uid);
  assert.equal(invite.emailStatus, 'sent');
  assert.equal(invite.expiresAt - invite.issuedAt, 72 * HOUR);
  assert.equal(inv.verifyTemporaryPasswordHash(pw, invite.tempPassword), true);
  // The plain password is nowhere but the email.
  const everythingElse = JSON.stringify([[...t.db.store].map(([n, m]) => [n, [...m]]), t.logs, t.audit, r.body]);
  assert.ok(!everythingElse.includes(pw), 'temporary password leaked outside the email');
  const actions = t.logs.map((l) => l.action);
  assert.ok(actions.includes('staff-invite-created') && actions.includes('staff-invite-email-sent'), actions.join(','));
});

test('an admin cannot add a super admin or an admin, and the refusal is logged', async () => {
  const t = setup();
  for (const role of ['super admin', 'admin']) {
    const r = await t.call('POST /api/users/create', { user: anAdmin, body: { ...newStaff, role } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'ROLE_NOT_ALLOWED');
  }
  assert.equal(t.authUsers.size, 0);
  assert.equal(t.sent.length, 0);
  assert.equal(t.logs.filter((l) => l.action === 'staff-invite-refused').length, 2);
  const ok = await t.call('POST /api/users/create', { user: anAdmin, body: { ...newStaff, role: 'claims', department: 'Claims', claimAccessAll: true } });
  assert.equal(ok.status, 201);
});

test('customers, brokers and unknown departments are refused', async () => {
  const t = setup();
  assert.equal((await t.call('POST /api/users/create', { user: superAdmin, body: { ...newStaff, role: 'default' } })).status, 400);
  assert.equal((await t.call('POST /api/users/create', { user: superAdmin, body: { ...newStaff, role: 'broker' } })).status, 400);
  assert.equal((await t.call('POST /api/users/create', { user: superAdmin, body: { ...newStaff, department: 'Marketing' } })).status, 400);
});

test('an email that is already staff is refused; a customer becomes staff only when asked, keeping their password', async () => {
  const t = setup();
  await t.call('POST /api/users/create', { user: superAdmin, body: newStaff });
  const again = await t.call('POST /api/users/create', { user: superAdmin, body: newStaff });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'ALREADY_STAFF');

  t.authUsers.set('cust', { uid: 'cust', email: 'chidi@example.com', password: 'Customer-Pass-1' });
  await t.db.collection('userroles').doc('cust').set({ email: 'chidi@example.com', name: 'Chidi', role: 'default', brokerRequest: { status: 'pending' } });
  const body = { ...newStaff, email: 'chidi@example.com', fullName: 'Chidi' };
  const ask = await t.call('POST /api/users/create', { user: superAdmin, body });
  assert.equal(ask.status, 409);
  assert.equal(ask.body.code, 'EXISTING_ACCOUNT');
  assert.equal(t.db.row('userroles', 'cust').role, 'default');

  const sentBefore = t.sent.length;
  const convert = await t.call('POST /api/users/create', { user: superAdmin, body: { ...body, convertExisting: true } });
  assert.equal(convert.status, 200, JSON.stringify(convert.body));
  assert.equal(convert.body.converted, true);
  assert.equal(t.db.row('userroles', 'cust').role, 'compliance');
  assert.equal(t.db.row('userroles', 'cust').brokerRequest.status, 'declined');
  assert.equal(t.authUsers.get('cust').password, 'Customer-Pass-1', 'their password is left alone');
  assert.deepEqual(t.revoked, ['cust'], 'sessions under the old role end');
  assert.equal(t.sent.length, sentBefore + 1);
  assert.doesNotMatch(t.sent.at(-1).text, /Temporary password/);
  assert.ok(t.logs.some((l) => l.action === 'staff-access-granted'));
});

test('when the email cannot be sent the account stays, the reply says so, and resend works', async () => {
  const t = setup({ emailFails: true });
  const r = await t.call('POST /api/users/create', { user: superAdmin, body: newStaff });
  assert.equal(r.status, 201);
  assert.equal(r.body.emailSent, false);
  assert.ok(r.body.emailError);
  const uid = r.body.user.uid;
  assert.equal(t.db.row('staffInvites', uid).emailStatus, 'failed');
  assert.ok(t.logs.some((l) => l.action === 'staff-invite-email-failed'));
  assert.ok(!JSON.stringify(t.logs).includes(passwordIn(t.sent[0])));
});

test('resend gives a new temporary password, restarts the 72 hours and kills the old one', async () => {
  const t = setup();
  const r = await t.call('POST /api/users/create', { user: superAdmin, body: newStaff });
  const uid = r.body.user.uid;
  const first = passwordIn(t.sent[0]);
  const firstInvite = t.db.row('staffInvites', uid);
  await t.db.collection('staffInvites').doc(uid).set({ expiresAt: Date.now() - 1 }, { merge: true }); // it expired

  const again = await t.call('POST /api/users/:userId/resend-invite', { user: superAdmin, params: { userId: uid } });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.emailSent, true);
  const second = passwordIn(t.sent[1]);
  assert.notEqual(second, first);
  const invite = t.db.row('staffInvites', uid);
  assert.notEqual(invite.tempPassword.hash, firstInvite.tempPassword.hash);
  assert.ok(invite.expiresAt > Date.now() + 71 * HOUR);
  assert.equal(inv.checkTemporaryPassword(first, invite).ok, false);
  assert.equal(inv.checkTemporaryPassword(second, invite).ok, true);
  assert.equal(t.authUsers.get(uid).password, second);
  assert.equal(invite.emailCount, 2);
  assert.ok(t.logs.some((l) => l.action === 'staff-invite-resent'));
});

test('resend and deactivate follow the same role policy', async () => {
  const t = setup();
  const created = await t.call('POST /api/users/create', { user: superAdmin, body: { ...newStaff, role: 'admin', department: 'Management' } });
  const uid = created.body.user.uid;
  assert.equal((await t.call('POST /api/users/:userId/resend-invite', { user: anAdmin, params: { userId: uid } })).status, 403);
  assert.equal((await t.call('PUT /api/users/:userId/status', { user: anAdmin, params: { userId: uid }, body: { disabled: true } })).status, 403);
  assert.equal((await t.call('PUT /api/users/:userId/status', { user: superAdmin, params: { userId: superAdmin.uid }, body: { disabled: true } })).status, 400);

  const off = await t.call('PUT /api/users/:userId/status', { user: superAdmin, params: { userId: uid }, body: { disabled: true } });
  assert.equal(off.status, 200);
  assert.equal(t.db.row('userroles', uid).disabled, true);
  assert.equal(t.authUsers.get(uid).disabled, true);
  assert.ok(t.revoked.includes(uid));
  assert.ok(t.logs.some((l) => l.action === 'staff-deactivated'));
  assert.equal((await t.call('POST /api/users/:userId/resend-invite', { user: superAdmin, params: { userId: uid } })).body.code, 'ACCOUNT_DISABLED');
});

test('the forced first change checks the temporary password on the server and refuses it once expired', async () => {
  const t = setup();
  const r = await t.call('POST /api/users/create', { user: superAdmin, body: newStaff });
  const uid = r.body.user.uid;
  const pw = passwordIn(t.sent[0]);
  const staff = { uid, email: 'ada.obi@example.com', role: 'compliance' };
  const restBefore = restChecks;

  let c = await t.call('POST /api/users/change-password', { user: staff, body: { currentPassword: 'Hk7q-Pm4x-Tz9b', newPassword: 'Ada-own-pass-1' } });
  assert.equal(c.status, 400);
  assert.equal(c.body.code, 'CURRENT_PASSWORD_WRONG');

  await t.db.collection('staffInvites').doc(uid).set({ expiresAt: Date.now() - 1000 }, { merge: true });
  c = await t.call('POST /api/users/change-password', { user: staff, body: { currentPassword: pw, newPassword: 'Ada-own-pass-1' } });
  assert.equal(c.status, 403);
  assert.equal(c.body.code, 'TEMPORARY_PASSWORD_EXPIRED');
  assert.ok(t.logs.some((l) => l.action === 'staff-temp-password-expired'));

  await t.db.collection('staffInvites').doc(uid).set({ expiresAt: Date.now() + HOUR }, { merge: true });
  c = await t.call('POST /api/users/change-password', { user: staff, body: { currentPassword: pw, newPassword: 'short1' } });
  assert.equal(c.body.code, 'WEAK_PASSWORD');
  c = await t.call('POST /api/users/change-password', { user: staff, body: { currentPassword: pw, newPassword: 'Ada-own-pass-1' } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.redirectUrl, '/admin');
  assert.equal(restChecks, restBefore, 'checked against the stored hash, not the Firebase REST API');
  assert.equal(t.authUsers.get(uid).password, 'Ada-own-pass-1');
  assert.equal(t.authUsers.get(uid).emailVerified, true);
  assert.equal(t.db.row('users', uid).mustChangePassword, false);
  assert.equal('mustChangePassword' in t.db.row('userroles', uid), false);
  const invite = t.db.row('staffInvites', uid);
  assert.equal(invite.tempPassword, undefined, 'the hash is forgotten: the temporary password worked once');
  assert.equal(invite.status, 'active');
  assert.ok(t.logs.some((l) => l.action === 'staff-first-password-set'));
});

test('until the password is changed, the server answers only the password change', () => {
  assert.equal(passwordChangeGate({ mustChangePassword: true }, { originalUrl: '/api/users/change-password' }), 'allowed');
  assert.equal(passwordChangeGate({ mustChangePassword: true }, { originalUrl: '/api/auth/second-step/verify' }), 'allowed', 'the emailed code comes first');
  for (const url of ['/api/users', '/api/forms/motor-claims', '/api/staff-settings', '/api/users/change-password/../x']) {
    assert.equal(passwordChangeGate({ mustChangePassword: true }, { originalUrl: url }), 'blocked', url);
  }
  assert.equal(passwordChangeGate({ role: 'compliance' }, { originalUrl: '/api/users' }), 'none');
});

test('order on sign-in: the emailed code first, then the forced password change', async () => {
  const profile = { email: 'ada@example.com', role: 'compliance', mustChangePassword: true };
  const db = { collection: () => ({ doc: () => ({ get: async () => ({ exists: false, data: () => ({}) }), set: async () => {}, update: async () => {} }) }) };
  const realDb = { collection: (name) => (name === 'userroles' || name === 'users'
    ? { doc: () => ({ get: async () => ({ exists: true, data: () => ({ ...profile }) }) }) }
    : db.collection(name)) };
  const admin = { auth: () => ({ verifyIdToken: async () => ({ uid: 'u1', email: 'ada@example.com', auth_time: 1, firebase: {} }) }) };
  const { requireAuth } = createAuthMiddleware({
    db: realDb, admin, logger: console, logAuditSecurityEvent: async () => {}, logSecurityEvent: async () => {},
    sessions: { resolveSession: async () => null, destroyUserSessions: async () => 0 },
    env: {},
  });
  const run = async (url) => {
    const req = { cookies: {}, headers: { authorization: 'Bearer token' }, originalUrl: url };
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    let passed = false;
    await requireAuth(req, res, () => { passed = true; });
    return { passed, status: res.statusCode, code: res.body?.code };
  };
  assert.equal((await run('/api/forms/Individual-kyc-form')).code, 'SECOND_STEP_REQUIRED');
  assert.equal((await run('/api/users/change-password')).code, 'SECOND_STEP_REQUIRED', 'a staff member on a temporary password still gets the emailed code first');
});

test('requireAuth refuses a staff ID token still on a temporary password, but lets it change the password', async () => {
  const profile = { email: 'ada@example.com', role: 'compliance', mustChangePassword: true };
  const db = { collection: () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ ...profile }) }) }) }) };
  const admin = { auth: () => ({ verifyIdToken: async () => ({ uid: 'u1', email: 'ada@example.com', firebase: {} }) }) };
  const { requireAuth } = createAuthMiddleware({
    db, admin, logger: console, logAuditSecurityEvent: async () => {}, logSecurityEvent: async () => {},
    sessions: { resolveSession: async () => null, destroyUserSessions: async () => 0 },
    env: { MFA_REQUIRED_ROLES: 'compliance', STAFF_EMAIL_2FA: 'off' },
  });
  const run = async (url) => {
    const req = { cookies: {}, headers: { authorization: 'Bearer token' }, originalUrl: url };
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    let passed = false;
    await requireAuth(req, res, () => { passed = true; });
    return { passed, status: res.statusCode, code: res.body?.code };
  };
  const blocked = await run('/api/forms/Individual-kyc-form');
  assert.deepEqual(blocked, { passed: false, status: 403, code: 'PASSWORD_CHANGE_REQUIRED' });
  const allowed = await run('/api/users/change-password');
  assert.equal(allowed.passed, true, 'the password change is reachable before two-step sign-in is set up');
  delete profile.mustChangePassword;
  const mfa = await run('/api/forms/Individual-kyc-form');
  assert.equal(mfa.code, 'MFA_REQUIRED', 'after the change the two-step rule applies again');
});
