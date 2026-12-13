const test = require('node:test');
const assert = require('node:assert/strict');
const prefs = require('../staffNotificationPrefs.cjs');
const { checkProfileUpdate, systemSettingsSummary } = require('../../src/routes/staffSettings.cjs');

test('each role sees only the emails it can get', () => {
  assert.deepEqual(prefs.notificationKeysFor('claims'), ['newClaim']);
  assert.deepEqual(prefs.notificationKeysFor('compliance'), ['newComplianceSubmission']);
  assert.deepEqual(prefs.notificationKeysFor('super admin'), ['newClaim', 'newComplianceSubmission']);
  assert.deepEqual(prefs.notificationKeysFor('default'), []);
});

test('everything is on until a staff member turns it off', () => {
  assert.deepEqual(prefs.withDefaults(undefined), { newClaim: true, newComplianceSubmission: true });
  assert.deepEqual(prefs.withDefaults({ newClaim: false }), { newClaim: false, newComplianceSubmission: true });
});

test('only known settings for the role, and only true or false, are accepted', () => {
  assert.equal(prefs.checkNotificationUpdate({ newClaim: false }, 'claims').ok, true);
  assert.equal(prefs.checkNotificationUpdate({ newComplianceSubmission: false }, 'claims').ok, false);
  assert.equal(prefs.checkNotificationUpdate({ newClaim: 'no' }, 'claims').ok, false);
  assert.equal(prefs.checkNotificationUpdate({}, 'claims').ok, false);
  assert.equal(prefs.checkNotificationUpdate({ email: 'x@example.com' }, 'admin').ok, false);
  assert.equal(prefs.checkNotificationUpdate(null, 'admin').ok, false);
});

function fakeDb(rows) {
  return {
    collection: (name) => ({
      where: (field, op, value) => ({
        get: async () => {
          assert.equal(name, 'staff-settings');
          assert.equal(op, '==');
          const key = field.split('.')[1];
          return { docs: rows.filter((r) => r.notifications?.[key] === value).map((r) => ({ data: () => r })) };
        },
      }),
    }),
  };
}

test('staff who turned an email off are left out; others and shared mailboxes stay', async () => {
  const db = fakeDb([{ email: 'Ngozi@Example.com', notifications: { newClaim: false } }, { email: 'kunle@example.com', notifications: { newClaim: true } }]);
  const out = await prefs.withoutOptedOut(db, ['ngozi@example.com', 'kunle@example.com', 'motorclaimunit@nem-insurance.com'], 'newClaim');
  assert.deepEqual(out, ['kunle@example.com', 'motorclaimunit@nem-insurance.com']);
  const compliance = await prefs.withoutOptedOut(db, ['ngozi@example.com'], 'newComplianceSubmission');
  assert.deepEqual(compliance, ['ngozi@example.com']);
});

test('if the preferences cannot be read, everyone still gets the email', async () => {
  const db = { collection: () => ({ where: () => ({ get: async () => { throw new Error('offline'); } }) }) };
  assert.deepEqual(await prefs.withoutOptedOut(db, ['a@example.com'], 'newClaim'), ['a@example.com']);
});

test('profile: a real name, and an optional phone in a phone-like format', () => {
  assert.deepEqual(checkProfileUpdate({ name: '  Ngozi   Adeyemi ', phone: '' }), { ok: true, name: 'Ngozi Adeyemi', phone: '' });
  assert.equal(checkProfileUpdate({ name: "Ọlá O'Brien-Okafor", phone: '+234 803 123 4567' }).ok, true);
  assert.equal(checkProfileUpdate({ name: 'N' }).ok, false);
  assert.equal(checkProfileUpdate({ name: '<script>' }).ok, false);
  assert.equal(checkProfileUpdate({ name: 'Ngozi', phone: 'call me' }).field, 'phone');
  assert.equal(checkProfileUpdate({}).field, 'name');
});

test('the system view says yes or no, and never repeats a secret', () => {
  const env = {
    NODE_ENV: 'production', EMAIL_USER: 'noreply@nem.example', EMAIL_PASS: 'hunter2-secret', VERIFICATION_MODE: 'datapro',
    DATAPRO_SERVICE_ID: 'svc-123-secret', VERIFYDATA_SECRET_KEY: 'vd-secret', PAYSTACK_SECRET_KEY: 'sk_live_secret',
    TURNSTILE_SECRET_KEY: 'ts-secret', MFA_REQUIRED_ROLES: 'admin,super admin', ENCRYPTION_KEY: 'a'.repeat(64),
    FIRESTORE_EMULATOR_HOST: '', ENABLE_EVENTS_LOGGING: 'true',
  };
  const summary = systemSettingsSummary(env);
  assert.equal(summary.environment, 'production');
  assert.deepEqual(summary.email, { configured: true, sending: true, someAddressesHeldBack: false });
  assert.deepEqual(summary.verification, { mode: 'live', mockProviders: false });
  assert.deepEqual(summary.providers, { ninLookup: true, cacLookup: true, paystack: true, documentReading: false, humanCheck: true });
  assert.deepEqual(summary.twoStepSignInRoles, ['admin', 'super admin']);
  const text = JSON.stringify(summary);
  for (const value of Object.values(env)) if (String(value).length > 6 && !['production', 'datapro'].includes(value)) assert.ok(!text.includes(value), value);
});

test('mail held back for every address counts as not sending', () => {
  const summary = systemSettingsSummary({ EMAIL_USER: 'a@b.c', EMAIL_PASS: 'x', EMAIL_SUPPRESS_PATTERN: '@' });
  assert.equal(summary.email.sending, false);
  assert.equal(summary.verification.mode, 'mock');
  assert.equal(summary.environment, 'development');
});
