'use strict';

/**
 * Guest-first submissions (audit L-01, redesign/REGISTRATION-WALL.md).
 *
 * A guest's form is stored without an owner: nobody has proven the typed email yet, so it must not
 * open the record to whoever holds (or later registers) that address. The email is kept in
 * `guestEmail`, and a small index remembers which records wait for it. A record gets an owner only
 * once the email is proven:
 *   - at sign-in, when Firebase says the account's email is verified, or
 *   - when the person opens the "create an account" link we emailed at their request.
 * No account is ever created at submission, and a submission is never refused because one exists.
 */
const crypto = require('crypto');
const { linkGuestUsage } = require('../../server-utils/usageAttribution.cjs');

const INDEX_COLLECTION = 'guest-submission-index';
const LINK_COLLECTION = 'guest-account-links';
const LINK_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_OPEN_LINKS_PER_EMAIL = 3;
const MAX_CLAIMS_PER_CALL = 200;

const normalizeEmail = (value) => String(value || '').trim().toLowerCase();
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/** Owner fields for a guest's record: no owner yet, the typed email and name kept for staff. */
function guestOwnerFields(guest) {
  return {
    submittedBy: null,
    submittedByUid: null,
    userUid: null,
    guestEmail: normalizeEmail(guest.email),
    guestName: String(guest.name || '').trim(),
  };
}

/** True while a guest's record has no proven owner. Emails typed into it must not grant access. */
function isUnclaimedGuestSubmission(data) {
  return Boolean(data && data.guestEmail && !data.submittedByUid);
}

/**
 * @param {object} deps
 * @param {object} deps.db Firestore
 * @param {object} deps.auth firebase-admin Auth
 * @param {() => unknown} deps.serverTimestamp
 * @param {() => number} [deps.now]
 */
function createGuestSubmissions({ db, auth, serverTimestamp, now = Date.now }) {
  const indexRef = (collectionName, documentId) =>
    db.collection(INDEX_COLLECTION).doc(`${collectionName}__${documentId}`);

  const indexEntry = (guest, collectionName, documentId) => ({
    email: normalizeEmail(guest.email),
    collectionName,
    documentId,
    createdAt: serverTimestamp(),
  });

  /**
   * Gives every waiting guest record for `email` to `uid`. Call only when the email is proven.
   * Returns how many records were attached.
   */
  async function claimForVerifiedEmail({ email, uid }) {
    const owner = normalizeEmail(email);
    if (!owner || !uid) return 0;
    const waiting = await db.collection(INDEX_COLLECTION)
      .where('email', '==', owner)
      .limit(MAX_CLAIMS_PER_CALL)
      .get();

    let claimed = 0;
    for (const entry of waiting.docs) {
      const { collectionName, documentId } = entry.data();
      const ref = db.collection(collectionName).doc(documentId);
      const record = await ref.get();
      if (record.exists && isUnclaimedGuestSubmission(record.data())) {
        await ref.update({
          submittedBy: owner,
          submittedByUid: uid,
          userUid: uid,
          guestClaimedAt: serverTimestamp(),
        });
        claimed += 1;
      }
      await entry.ref.delete();
    }
    // Paid lookups made as a guest under this (now proven) email join the account too.
    await linkGuestUsage(db, { email: owner, emailVerified: true, uid, userEmail: owner });
    return claimed;
  }

  /**
   * Makes a one-time "create an account" link token for a guest, or returns null when no email
   * should be sent: the address has no guest record waiting, or it already has enough open links.
   * The caller must answer the same way in both cases.
   */
  async function requestAccountLink({ email, name }) {
    const owner = normalizeEmail(email);
    const waiting = await db.collection(INDEX_COLLECTION).where('email', '==', owner).limit(1).get();
    if (waiting.empty) return null;

    const links = await db.collection(LINK_COLLECTION).where('email', '==', owner).get();
    const open = [];
    for (const link of links.docs) {
      if (link.data().expiresAt > now()) open.push(link);
      else await link.ref.delete();
    }
    if (open.length >= MAX_OPEN_LINKS_PER_EMAIL) return null;

    const token = crypto.randomBytes(32).toString('base64url');
    await db.collection(LINK_COLLECTION).doc(hashToken(token)).set({
      email: owner,
      name: String(name || '').trim(),
      createdAt: now(),
      expiresAt: now() + LINK_TTL_MS,
    });
    return token;
  }

  /** Creates the Firebase user and its profiles. The password is random and never shown. */
  async function createAccount({ email, name }) {
    const user = await auth.createUser({
      email,
      displayName: name,
      password: crypto.randomBytes(32).toString('base64url'),
      emailVerified: true,
    });
    const uid = user.uid;
    const timestamp = serverTimestamp();
    const batch = db.batch();
    batch.set(db.collection('users').doc(uid), {
      uid, email, name, displayName: name, role: 'default',
      provisionedBy: 'guest-account-link', mustChangePassword: false,
      createdAt: timestamp, updatedAt: timestamp,
    });
    batch.set(db.collection('userroles').doc(uid), {
      uid, email, name, role: 'default',
      provisionedBy: 'guest-account-link',
      dateCreated: timestamp, dateModified: timestamp,
    });
    batch.set(db.collection('loginMetadata').doc(uid), { loginCount: 0, createdAt: timestamp });
    await batch.commit();
    return uid;
  }

  /**
   * The person opened the emailed link, which proves the email. Returns one of:
   *   { status: 'invalid' }                 unknown, used or expired link
   *   { status: 'created', email, uid }     new account made; its guest records are attached
   *   { status: 'linked', email, uid }      a verified account existed; records attached to it
   *   { status: 'unverified', email, uid }  an account existed that never proved this email. Its
   *                                         password may belong to someone else, so nothing is
   *                                         attached until the person sets a new password (which
   *                                         verifies the email) and signs in.
   */
  async function confirmAccountLink(token) {
    if (!token || typeof token !== 'string') return { status: 'invalid' };
    const linkRef = db.collection(LINK_COLLECTION).doc(hashToken(token));
    const link = await linkRef.get();
    if (!link.exists || link.data().expiresAt <= now()) return { status: 'invalid' };
    const { email, name } = link.data();

    let existing = null;
    try {
      existing = await auth.getUserByEmail(email);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }

    let result;
    if (!existing) {
      const uid = await createAccount({ email, name: name || email.split('@')[0] });
      await claimForVerifiedEmail({ email, uid });
      result = { status: 'created', email, uid };
    } else if (existing.emailVerified) {
      await claimForVerifiedEmail({ email, uid: existing.uid });
      result = { status: 'linked', email, uid: existing.uid };
    } else {
      result = { status: 'unverified', email, uid: existing.uid };
    }
    await linkRef.delete();
    return result;
  }

  return { indexRef, indexEntry, claimForVerifiedEmail, requestAccountLink, confirmAccountLink };
}

module.exports = {
  createGuestSubmissions,
  guestOwnerFields,
  isUnclaimedGuestSubmission,
  INDEX_COLLECTION,
  LINK_COLLECTION,
  LINK_TTL_MS,
  MAX_OPEN_LINKS_PER_EMAIL,
};
