'use strict';
/**
 * Counters shared by every backend instance and kept across restarts (audit P-08). The request
 * limits and the guest identity-lookup caps used to live in each server's memory: a deploy reset
 * them, and two instances each allowed the full limit.
 *
 * One Firestore document per key, in `rate-limit-counters`:
 *   { count, resetAt (ms), expireAt (Timestamp, for a Firestore TTL policy) }
 * Keys are hashed, so no IP address or identity number is stored.
 *
 * A Firestore error or a slow answer never blocks a request: the counter falls back to this
 * server's memory for that hit (the old behaviour) and logs once a minute.
 */
const crypto = require('crypto');

const COLLECTION = 'rate-limit-counters';
const DEFAULT_TIMEOUT_MS = 1500;

function hashKey(key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex');
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`shared counter timed out after ${ms} ms`)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * @param {object} opts
 * @param {import('firebase-admin/firestore').Firestore | null} opts.db  null keeps everything in memory
 * @param {() => number} [opts.now]
 * @param {number} [opts.timeoutMs]
 * @param {(ms: number) => unknown} [opts.toTimestamp]  builds the TTL field (Firestore Timestamp)
 */
function createSharedCounters({ db, now = Date.now, timeoutMs = DEFAULT_TIMEOUT_MS, toTimestamp = (ms) => new Date(ms), logger = console } = {}) {
  const memory = new Map(); // fallback, and the only store when db is null
  let lastWarning = 0;

  const sweep = setInterval(() => {
    const t = now();
    for (const [k, v] of memory) if (v.resetAt <= t) memory.delete(k);
  }, 60 * 1000);
  if (sweep.unref) sweep.unref();

  function memoryHit(id, resetAtFor) {
    const t = now();
    const entry = memory.get(id);
    if (!entry || entry.resetAt <= t) {
      const fresh = { count: 1, resetAt: resetAtFor(t) };
      memory.set(id, fresh);
      return { ...fresh };
    }
    entry.count++;
    return { ...entry };
  }

  function warn(error) {
    const t = now();
    if (t - lastWarning < 60 * 1000) return;
    lastWarning = t;
    logger.warn(`⚠️  Shared counters unavailable, counting in this server's memory: ${error.message}`);
  }

  /**
   * Count one hit. Give either windowMs (the window starts at the first hit, like
   * express-rate-limit's memory store) or resetAt(nowMs) for a fixed boundary such as midnight.
   * @returns {Promise<{ count: number, resetAt: number }>}
   */
  async function hit(key, { windowMs, resetAt } = {}) {
    const resetAtFor = resetAt || ((t) => t + windowMs);
    const id = hashKey(key);
    if (!db) return memoryHit(id, resetAtFor);
    const ref = db.collection(COLLECTION).doc(id);
    try {
      return await withTimeout(db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const t = now();
        const data = snap.exists ? snap.data() : null;
        const next = data && data.resetAt > t
          ? { count: (data.count || 0) + 1, resetAt: data.resetAt }
          : { count: 1, resetAt: resetAtFor(t) };
        tx.set(ref, { ...next, expireAt: toTimestamp(next.resetAt + 60 * 1000) });
        return next;
      }), timeoutMs);
    } catch (error) {
      warn(error);
      return memoryHit(id, resetAtFor);
    }
  }

  /** Take one hit back (express-rate-limit's skipSuccessfulRequests). Never below zero. */
  async function decrement(key) {
    const id = hashKey(key);
    const local = memory.get(id);
    if (local && local.count > 0) local.count--;
    if (!db) return;
    const ref = db.collection(COLLECTION).doc(id);
    try {
      await withTimeout(db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const data = snap.data();
        if (data.resetAt > now() && data.count > 0) tx.update(ref, { count: data.count - 1 });
      }), timeoutMs);
    } catch (error) {
      warn(error);
    }
  }

  async function reset(key) {
    const id = hashKey(key);
    memory.delete(id);
    if (!db) return;
    try {
      await withTimeout(db.collection(COLLECTION).doc(id).delete(), timeoutMs);
    } catch (error) {
      warn(error);
    }
  }

  return { hit, decrement, reset, close: () => clearInterval(sweep) };
}

/**
 * An express-rate-limit (v7) store on top of shared counters. One store per limiter: `name`
 * keeps the limiters' keys apart.
 */
function createRateLimitStore(counters, name) {
  let windowMs = 60 * 1000;
  const keyOf = (key) => `limit:${name}:${key}`;
  return {
    localKeys: false,
    prefix: `${name}:`,
    init(options) { windowMs = options.windowMs; },
    async increment(key) {
      const { count, resetAt } = await counters.hit(keyOf(key), { windowMs });
      return { totalHits: count, resetTime: new Date(resetAt) };
    },
    async decrement(key) { await counters.decrement(keyOf(key)); },
    async resetKey(key) { await counters.reset(keyOf(key)); },
  };
}

/**
 * Where the counters live: SHARED_RATE_LIMITS=firestore|memory. Production defaults to Firestore;
 * everything else to memory, so unit tests and scripts never need a database.
 */
function sharedCountersEnabled(env = process.env) {
  const setting = String(env.SHARED_RATE_LIMITS || '').trim().toLowerCase();
  if (setting === 'firestore') return true;
  if (setting === 'memory') return false;
  return env.NODE_ENV === 'production';
}

module.exports = { createSharedCounters, createRateLimitStore, sharedCountersEnabled, hashKey, COLLECTION };
