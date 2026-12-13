'use strict';

/**
 * The admin dashboard's numbers (audit P-02). The browser used to download every submission in
 * full (names, addresses, ID numbers) to count them. Now the server reads only the fields the
 * counting uses, from only the collections the staff member may see, and the browser counts them
 * with the same tested rules as before (src/utils/submissionStats.ts).
 *
 * GET /api/dashboard/submission-records
 *   → { records: [{ id, collection, data }], failedCollections: [], totalUsers }
 * `totalUsers` is a Firestore count, for super admins only. Answers are cached per scope for a
 * minute, so several staff opening the dashboard share one read.
 */
const { staffCanAccessCollection, COMPLIANCE_COLLECTIONS } = require('../lib/formAccess.cjs');
const { getAllClaimCollections } = require('../../server-utils/customerFormPolicy.cjs');

/** Exactly what summariseSubmissions reads; nothing else leaves Firestore. */
const FIELDS = ['claim.step', 'status', 'submittedAt', 'timestamp', 'createdAt', 'formType', 'submittedBy', 'guestEmail', 'email'];
const SUBMISSION_COLLECTIONS = [...new Set([...getAllClaimCollections(), ...COMPLIANCE_COLLECTIONS])];
const CACHE_MS = 60 * 1000;

/** Firestore Timestamps become ISO strings; other stored date formats pass through as they are. */
function plain(value) {
  if (value && typeof value.toDate === 'function') return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, plain(inner)]));
  }
  return value;
}

function createDashboardRecords({ db, now = () => Date.now() }) {
  const cache = new Map();

  return async function dashboardRecords(user) {
    const collections = SUBMISSION_COLLECTIONS.filter((name) => staffCanAccessCollection(user, name));
    const countUsers = user.role === 'super admin';
    const key = `${countUsers ? 'users|' : ''}${collections.join(',')}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < CACHE_MS) return hit.payload;

    const failedCollections = [];
    const perCollection = await Promise.all(collections.map(async (name) => {
      try {
        const snapshot = await db.collection(name).select(...FIELDS).get();
        return snapshot.docs.map((doc) => ({ id: doc.id, collection: name, data: plain(doc.data()) }));
      } catch (error) {
        console.warn(`Dashboard could not read ${name}:`, error.message);
        failedCollections.push(name);
        return [];
      }
    }));
    let totalUsers = 0;
    if (countUsers) {
      try {
        totalUsers = (await db.collection('userroles').count().get()).data().count;
      } catch (error) {
        console.warn('Dashboard could not count users:', error.message);
        failedCollections.push('userroles');
      }
    }

    const payload = { records: perCollection.flat(), failedCollections, totalUsers };
    // A failed read is not cached, so the next visit tries again.
    if (!failedCollections.length) cache.set(key, { at: now(), payload });
    return payload;
  };
}

module.exports = function register(app, ctx) {
  const { db, requireAuth, requireClaims } = ctx;
  const dashboardRecords = createDashboardRecords({ db });

  app.get('/api/dashboard/submission-records', requireAuth, requireClaims, async (req, res) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      res.json(await dashboardRecords(req.user));
    } catch (error) {
      console.error('Dashboard records failed:', error);
      res.status(500).json({ error: 'The dashboard numbers could not be loaded' });
    }
  });
};

module.exports.createDashboardRecords = createDashboardRecords;
module.exports.FIELDS = FIELDS;
module.exports.SUBMISSION_COLLECTIONS = SUBMISSION_COLLECTIONS;
