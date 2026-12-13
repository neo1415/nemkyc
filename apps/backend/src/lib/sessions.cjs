'use strict';

/**
 * Opaque server-side sessions (Firestore 'sessions' collection), moved verbatim from server.js.
 * `crypto` is the Node module (createHash/randomBytes), not the WebCrypto global.
 */
// A session ends after 2 hours without a request, and 12 hours after sign-in whatever happens.
// Each request that finds less than half the idle window left moves the end forward (one write
// per hour at most), so someone working steadily is never cut off at the 2-hour mark. The
// cookie lives for the 12 hours; the server decides when the session is over.
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** The new end of a session that was just used, or null when it does not need moving yet. */
function slidingExpiry({ createdAt, expiresAt }, now = Date.now()) {
  const cap = (createdAt || now) + SESSION_MAX_AGE_MS;
  const next = Math.min(now + SESSION_TTL_MS, cap);
  if (!expiresAt || expiresAt - now >= SESSION_TTL_MS / 2 || next <= expiresAt) return null;
  return next;
}

function createSessionStore({ db, crypto }) {
const SESSION_ID_PATTERN = /^[a-f0-9]{64}$/;

function hashSessionId(sessionId) {
  return crypto.createHash('sha256').update(sessionId).digest('hex');
}

/**
 * Mints an opaque session id for a signed-in user. Only its hash is stored, so a Firestore read
 * can never be replayed as a credential, and a bare uid is never accepted as a session again.
 * `secondFactor` is the ID token's `firebase.sign_in_second_factor` (e.g. 'totp'), or null for a
 * password-only sign-in; the auth middleware enforces two-step sign-in from it (audit S-04).
 * `authTime` is the ID token's `auth_time` (the password sign-in it came from) and `secondStep`
 * is 'pending' while a staff user still owes the emailed code (src/lib/staffEmailTwoStep.cjs).
 */
async function createSession(uid, req, { secondFactor = null, authTime = null, secondStep = null } = {}) {
  const sessionId = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  await db.collection('sessions').doc(hashSessionId(sessionId)).set({
    uid,
    secondFactor: secondFactor || null,
    authTime: authTime || null,
    secondStep: secondStep || null,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    userAgent: String(req?.headers?.['user-agent'] || '').slice(0, 200),
    ip: req?.ipData?.masked || null
  });
  return sessionId;
}

/** Returns `{ uid, secondFactor, authTime, secondStep }` for a live session, or null. */
async function resolveSession(sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) return null;
  const doc = await db.collection('sessions').doc(hashSessionId(sessionId)).get();
  if (!doc.exists) return null;
  const data = doc.data();
  if (!data.uid || (data.expiresAt && data.expiresAt < Date.now())) {
    doc.ref.delete().catch(() => {});
    return null;
  }
  const extended = slidingExpiry(data);
  if (extended) doc.ref.update({ expiresAt: extended }).catch(() => {});
  return { uid: data.uid, secondFactor: data.secondFactor || null, authTime: data.authTime || null, secondStep: data.secondStep || null };
}

/** Records on a session that its sign-in code was entered (the pass record is what is enforced). */
async function markSecondStepPassed(sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) return;
  await db.collection('sessions').doc(hashSessionId(sessionId)).update({ secondStep: 'passed' }).catch(() => {});
}

async function destroySession(sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) return;
  await db.collection('sessions').doc(hashSessionId(sessionId)).delete().catch(() => {});
}

/** Deletes every server session of one user (disable, role change). Returns how many were deleted. */
async function destroyUserSessions(uid) {
  if (typeof uid !== 'string' || !uid) return 0;
  const snapshot = await db.collection('sessions').where('uid', '==', uid).get();
  await Promise.all(snapshot.docs.map((doc) => doc.ref.delete()));
  return snapshot.size;
}

/** Deletes every server session of one user except the one in use (after a password change). */
async function destroyOtherSessions(uid, keepSessionId) {
  if (typeof uid !== 'string' || !uid) return 0;
  const keep = typeof keepSessionId === 'string' && SESSION_ID_PATTERN.test(keepSessionId) ? hashSessionId(keepSessionId) : null;
  const snapshot = await db.collection('sessions').where('uid', '==', uid).get();
  const others = snapshot.docs.filter((doc) => doc.id !== keep);
  await Promise.all(others.map((doc) => doc.ref.delete()));
  return others.length;
}

  return { hashSessionId, createSession, resolveSession, markSecondStepPassed, destroySession, destroyUserSessions, destroyOtherSessions };
}

module.exports = { createSessionStore, slidingExpiry, SESSION_TTL_MS, SESSION_MAX_AGE_MS };
