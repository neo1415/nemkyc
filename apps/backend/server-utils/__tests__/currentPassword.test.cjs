'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkCurrentPassword, signInUrl } = require('../currentPassword.cjs');

const reply = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });
const env = { VITE_FIREBASE_API_KEY: 'web-key' };
const who = { uid: 'u1', email: 'a@example.com', password: 'pw' };

test('uses the emulator when one is configured, Google otherwise', () => {
  assert.match(signInUrl({ FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' }), /^http:\/\/127\.0\.0\.1:9099\/identitytoolkit/);
  assert.match(signInUrl(env), /^https:\/\/identitytoolkit\.googleapis\.com\/v1\/accounts:signInWithPassword\?key=web-key$/);
  assert.equal(signInUrl({}), null);
});

test('a right password for the same account passes', async () => {
  assert.deepEqual(await checkCurrentPassword(who, { env, fetchImpl: reply(200, { localId: 'u1' }) }), { ok: true });
});

test('a two-step account answering with a pending second factor passes', async () => {
  assert.deepEqual(await checkCurrentPassword(who, { env, fetchImpl: reply(200, { mfaPendingCredential: 'x' }) }), { ok: true });
});

test('a password for a different account fails', async () => {
  assert.equal((await checkCurrentPassword(who, { env, fetchImpl: reply(200, { localId: 'other' }) })).reason, 'wrong');
});

test('Firebase error codes map to wrong / locked / unavailable', async () => {
  const r = (message) => checkCurrentPassword(who, { env, fetchImpl: reply(400, { error: { message } }) });
  assert.equal((await r('INVALID_PASSWORD')).reason, 'wrong');
  assert.equal((await r('INVALID_LOGIN_CREDENTIALS')).reason, 'wrong');
  assert.equal((await r('TOO_MANY_ATTEMPTS_TRY_LATER : Access disabled')).reason, 'locked');
  assert.equal((await r('USER_DISABLED')).reason, 'locked');
  assert.equal((await r('API key not valid')).reason, 'unavailable');
});

test('no key or no network means unavailable, never a pass', async () => {
  assert.equal((await checkCurrentPassword(who, { env: {}, fetchImpl: reply(200, { localId: 'u1' }) })).reason, 'unavailable');
  const boom = async () => { throw new Error('offline'); };
  assert.equal((await checkCurrentPassword(who, { env, fetchImpl: boom })).reason, 'unavailable');
});
