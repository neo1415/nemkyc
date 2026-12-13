'use strict';
// Shared counters and bulk job store (audit P-08), against a small in-memory stand-in for Firestore.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSharedCounters, createRateLimitStore, sharedCountersEnabled, hashKey } = require('../sharedCounters.cjs');
const { createBulkJobStore, STALE_AFTER_MS, MAX_STORED_DETAILS } = require('../bulkJobStore.cjs');

function fakeDb({ failing = false } = {}) {
  const data = new Map(); // "collection/id" -> object
  const docRef = (col, id) => {
    const key = `${col}/${id}`;
    const snap = () => ({ exists: data.has(key), data: () => (data.has(key) ? structuredClone(data.get(key)) : undefined) });
    return {
      key,
      async get() { if (failing) throw new Error('unavailable'); return snap(); },
      async set(v, opts) { if (failing) throw new Error('unavailable'); data.set(key, opts?.merge ? { ...(data.get(key) || {}), ...v } : { ...v }); },
      async update(v) { data.set(key, { ...data.get(key), ...v }); },
      async delete() { if (failing) throw new Error('unavailable'); data.delete(key); },
      _snap: snap,
    };
  };
  return {
    data,
    collection: (col) => ({ doc: (id) => docRef(col, id) }),
    async runTransaction(fn) {
      if (failing) throw new Error('unavailable');
      return fn({
        get: async (ref) => ref._snap(),
        set: (ref, v) => data.set(ref.key, { ...v }),
        update: (ref, v) => data.set(ref.key, { ...data.get(ref.key), ...v }),
      });
    },
  };
}

test('a counter is shared by two servers using the same database', async () => {
  const db = fakeDb();
  let t = 1000;
  const a = createSharedCounters({ db, now: () => t });
  const b = createSharedCounters({ db, now: () => t });
  assert.equal((await a.hit('k', { windowMs: 100 })).count, 1);
  assert.equal((await b.hit('k', { windowMs: 100 })).count, 2);
  assert.equal((await a.hit('k', { windowMs: 100 })).count, 3);
  t = 1101; // window over
  const fresh = await b.hit('k', { windowMs: 100 });
  assert.deepEqual(fresh, { count: 1, resetAt: 1201 });
  a.close(); b.close();
});

test('keys are hashed: no IP address is stored', async () => {
  const db = fakeDb();
  const c = createSharedCounters({ db });
  await c.hit('limit:auth:203.0.113.9', { windowMs: 1000 });
  const [key] = [...db.data.keys()];
  assert.equal(key, `rate-limit-counters/${hashKey('limit:auth:203.0.113.9')}`);
  assert.ok(!JSON.stringify([...db.data]).includes('203.0.113.9'));
  c.close();
});

test('decrement takes a hit back and never goes below zero; reset clears the key', async () => {
  const c = createSharedCounters({ db: fakeDb() });
  await c.hit('k', { windowMs: 1000 });
  await c.hit('k', { windowMs: 1000 });
  await c.decrement('k');
  assert.equal((await c.hit('k', { windowMs: 1000 })).count, 2);
  await c.decrement('k'); await c.decrement('k'); await c.decrement('k');
  assert.equal((await c.hit('k', { windowMs: 1000 })).count, 1);
  await c.reset('k');
  assert.equal((await c.hit('k', { windowMs: 1000 })).count, 1);
  c.close();
});

test('a fixed boundary (midnight) is kept for the whole window', async () => {
  let t = 10;
  const c = createSharedCounters({ db: fakeDb(), now: () => t });
  const first = await c.hit('day', { resetAt: () => 50 });
  t = 40;
  const second = await c.hit('day', { resetAt: () => 999 });
  assert.deepEqual([first, second], [{ count: 1, resetAt: 50 }, { count: 2, resetAt: 50 }]);
  c.close();
});

test('when Firestore fails, counting carries on in memory instead of blocking the request', async () => {
  const warnings = [];
  const c = createSharedCounters({ db: fakeDb({ failing: true }), logger: { warn: (m) => warnings.push(m) } });
  assert.equal((await c.hit('k', { windowMs: 1000 })).count, 1);
  assert.equal((await c.hit('k', { windowMs: 1000 })).count, 2);
  assert.equal(warnings.length, 1, 'warns once, not on every request');
  c.close();
});

test('a slow Firestore answer times out to memory', async () => {
  const db = fakeDb();
  db.runTransaction = () => new Promise(() => {});
  const c = createSharedCounters({ db, timeoutMs: 20, logger: { warn() {} } });
  const started = Date.now();
  assert.equal((await c.hit('k', { windowMs: 1000 })).count, 1);
  assert.ok(Date.now() - started < 1000);
  c.close();
});

test('the express-rate-limit store keeps each limiter apart and reports the reset time', async () => {
  const counters = createSharedCounters({ db: fakeDb(), now: () => 0 });
  const auth = createRateLimitStore(counters, 'auth');
  const upload = createRateLimitStore(counters, 'upload');
  auth.init({ windowMs: 900 });
  upload.init({ windowMs: 60 });
  assert.deepEqual(await auth.increment('1.2.3.4'), { totalHits: 1, resetTime: new Date(900) });
  assert.equal((await auth.increment('1.2.3.4')).totalHits, 2);
  assert.equal((await upload.increment('1.2.3.4')).totalHits, 1);
  await auth.decrement('1.2.3.4');
  assert.equal((await auth.increment('1.2.3.4')).totalHits, 2);
  counters.close();
});

test('shared counters are on in production unless turned off, and off elsewhere unless turned on', () => {
  assert.equal(sharedCountersEnabled({ NODE_ENV: 'production' }), true);
  assert.equal(sharedCountersEnabled({ NODE_ENV: 'production', SHARED_RATE_LIMITS: 'memory' }), false);
  assert.equal(sharedCountersEnabled({ NODE_ENV: 'development' }), false);
  assert.equal(sharedCountersEnabled({ SHARED_RATE_LIMITS: 'firestore' }), true);
});

test('the shared rateLimit wrapper needs a unique name only when sharing', () => {
  const saved = process.env.SHARED_RATE_LIMITS;
  try {
    delete require.cache[require.resolve('../sharedRateLimit.cjs')];
    process.env.SHARED_RATE_LIMITS = 'memory';
    const rl = require('../sharedRateLimit.cjs');
    assert.equal(typeof rl({ windowMs: 1000, max: 1 }), 'function');
    delete require.cache[require.resolve('../sharedRateLimit.cjs')];
    process.env.SHARED_RATE_LIMITS = 'firestore';
    const shared = require('../sharedRateLimit.cjs');
    assert.throws(() => shared({ windowMs: 1000, max: 1 }), /needs a name/);
    shared({ name: 'one', windowMs: 1000, max: 1 });
    assert.throws(() => shared({ name: 'one', windowMs: 1000, max: 1 }), /Two rate limiters/);
    assert.equal(typeof shared({ shared: false, windowMs: 1000, max: 1 }), 'function');
  } finally {
    if (saved === undefined) delete process.env.SHARED_RATE_LIMITS; else process.env.SHARED_RATE_LIMITS = saved;
    delete require.cache[require.resolve('../sharedRateLimit.cjs')];
  }
});

const job = (over = {}) => ({ jobId: 'j1', listId: 'L', userId: 'u1', status: 'running', processed: 0, details: [], paused: false, ...over });

test('another instance sees a running job and its progress', async () => {
  const db = fakeDb();
  const runner = createBulkJobStore({ db });
  const other = createBulkJobStore({ db });
  await runner.set('j1', job({ processed: 3 }));
  const seen = await other.load('j1');
  assert.equal(seen.status, 'running');
  assert.equal(seen.processed, 3);
  assert.equal(await other.load('missing'), undefined);
});

test('a pause asked on another instance reaches the runner and is not undone by its next save', async () => {
  const db = fakeDb();
  const runner = createBulkJobStore({ db });
  const other = createBulkJobStore({ db });
  await runner.set('j1', job());
  assert.equal(await runner.pauseRequested('j1'), false);
  await other.requestPause('j1');
  await runner.set('j1', job({ processed: 5 })); // runner keeps saving progress
  await runner.flush('j1');
  assert.equal(await runner.pauseRequested('j1'), true);
});

test('resuming clears the pause request and moves the job to the resuming server', async () => {
  const db = fakeDb();
  const first = createBulkJobStore({ db });
  const second = createBulkJobStore({ db });
  await first.set('j1', job({ status: 'paused' }));
  await second.requestPause('j1');
  const loaded = await second.load('j1');
  await second.adopt('j1', { ...loaded, status: 'running' });
  assert.equal(await second.pauseRequested('j1'), false);
  assert.equal(second.get('j1').status, 'running');
});

test('a running job whose server stopped reads as paused and interrupted, so it can be resumed', async () => {
  const db = fakeDb();
  let t = 1_000_000;
  const runner = createBulkJobStore({ db, now: () => t });
  await runner.set('j1', job());
  const other = createBulkJobStore({ db, now: () => t });
  assert.equal((await other.load('j1')).status, 'running');
  t += STALE_AFTER_MS + 1;
  const stale = await other.load('j1');
  assert.equal(stale.status, 'paused');
  assert.equal(stale.interrupted, true);
});

test('stored details are capped and the pause flag is not part of the saved job', async () => {
  const db = fakeDb();
  const store = createBulkJobStore({ db });
  const details = Array.from({ length: MAX_STORED_DETAILS + 5 }, (_, i) => ({ entryId: `e${i}` }));
  await store.set('j1', job({ details, paused: true }));
  const saved = db.data.get('bulk-verification-jobs/j1');
  assert.equal(saved.details.length, MAX_STORED_DETAILS);
  assert.equal(saved.details[0].entryId, 'e5', 'keeps the latest');
  assert.equal(saved.detailsTruncated, true);
  assert.equal('paused' in saved, false);
  assert.equal(store.get('j1').details.length, MAX_STORED_DETAILS + 5, 'the runner keeps them all');
});

test('without a database the store behaves as the old in-memory map', async () => {
  const store = createBulkJobStore({ db: null });
  await store.set('j1', job());
  assert.equal((await store.load('j1')).jobId, 'j1');
  await store.requestPause('j1');
  assert.equal(await store.pauseRequested('j1'), true);
  store.delete('j1');
  assert.equal(await store.load('j1'), undefined);
});
