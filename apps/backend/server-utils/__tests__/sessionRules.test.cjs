'use strict';
// Server sessions slide: 2 hours without a request ends one, 12 hours after sign-in ends it anyway.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createSessionStore, slidingExpiry, SESSION_TTL_MS, SESSION_MAX_AGE_MS } = require('../../src/lib/sessions.cjs');

const HOUR = 60 * 60 * 1000;

test('the rules are 2 hours idle and 12 hours in all', () => {
  assert.equal(SESSION_TTL_MS, 2 * HOUR);
  assert.equal(SESSION_MAX_AGE_MS, 12 * HOUR);
});

test('a session used with less than an hour left is moved to 2 hours from now, never past 12 hours', () => {
  const t0 = Date.UTC(2026, 11, 1, 8);
  assert.equal(slidingExpiry({ createdAt: t0, expiresAt: t0 + 2 * HOUR }, t0 + 30 * 60e3), null, 'plenty left: no write');
  assert.equal(slidingExpiry({ createdAt: t0, expiresAt: t0 + 2 * HOUR }, t0 + 90 * 60e3), t0 + 90 * 60e3 + 2 * HOUR);
  const late = t0 + 11 * HOUR;
  assert.equal(slidingExpiry({ createdAt: t0, expiresAt: late + 20 * 60e3 }, late), t0 + 12 * HOUR, 'capped at 12 hours');
  assert.equal(slidingExpiry({ createdAt: t0, expiresAt: t0 + 12 * HOUR }, t0 + 11.5 * HOUR), null, 'already at the cap');
});

test('resolveSession extends a session that is in use and refuses one that ran out', async () => {
  const docs = new Map();
  const ref = (id) => ({
    async get() { const d = docs.get(id); return { exists: !!d, data: () => d, ref: ref(id) }; },
    async set(d) { docs.set(id, { ...d }); },
    async update(d) { docs.set(id, { ...docs.get(id), ...d }); },
    async delete() { docs.delete(id); },
  });
  const db = { collection: () => ({ doc: ref }) };
  const store = createSessionStore({ db, crypto });
  const id = await store.createSession('u1', { headers: {} });
  const key = store.hashSessionId(id);
  const created = docs.get(key);
  docs.set(key, { ...created, expiresAt: Date.now() + 10 * 60e3 }); // 10 minutes left
  assert.equal((await store.resolveSession(id)).uid, 'u1');
  await new Promise((r) => setImmediate(r));
  assert.ok(docs.get(key).expiresAt > Date.now() + 110 * 60e3, 'moved to about 2 hours from now');
  docs.set(key, { ...docs.get(key), expiresAt: Date.now() - 1 });
  assert.equal(await store.resolveSession(id), null);
});
