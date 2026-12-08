'use strict';
/**
 * Drop-in for express-rate-limit (audit P-08). With shared counters on (SHARED_RATE_LIMITS, on by
 * default in production) each limiter counts in Firestore, so every instance sees the same counts
 * and a deploy does not reset them; otherwise it is express-rate-limit unchanged.
 *
 * Extra options, removed before express-rate-limit sees them:
 *   name    stable id of the limiter (keeps its counts apart from the others'); required when shared
 *   shared  false keeps a limiter in memory (the general API limiter: two writes per request)
 */
const expressRateLimit = require('express-rate-limit');
const { createSharedCounters, createRateLimitStore, sharedCountersEnabled } = require('./sharedCounters.cjs');

let counters = null;
function getSharedCounters() {
  if (!counters) {
    let db = null;
    let toTimestamp;
    if (sharedCountersEnabled()) {
      const { getFirestore, Timestamp } = require('firebase-admin/firestore');
      db = getFirestore();
      toTimestamp = (ms) => Timestamp.fromMillis(ms);
    }
    counters = createSharedCounters({ db, toTimestamp });
  }
  return counters;
}

// Resolved on first use, after firebase-admin has been initialised by server.js.
const lazyCounters = {
  hit: (...a) => getSharedCounters().hit(...a),
  decrement: (...a) => getSharedCounters().decrement(...a),
  reset: (...a) => getSharedCounters().reset(...a),
};

const names = new Set();
function rateLimit(options = {}) {
  const { name, shared = true, ...rest } = options;
  if (!shared || rest.store || !sharedCountersEnabled()) return expressRateLimit(rest);
  if (!name) throw new Error('A shared rate limiter needs a name');
  if (names.has(name)) throw new Error(`Two rate limiters are named "${name}"`);
  names.add(name);
  return expressRateLimit({ ...rest, store: createRateLimitStore(lazyCounters, name) });
}

module.exports = rateLimit;
module.exports.rateLimit = rateLimit;
module.exports.getSharedCounters = getSharedCounters;
// The same counters for code that counts by hand (guest identity-lookup caps).
module.exports.sharedCounters = lazyCounters;
