'use strict';

/**
 * The `verified-identities` collection: registry results (NIN from Datapro, CAC from VerifyData)
 * kept for a short time so that
 *   - the same number is not paid for twice, and
 *   - the submit handler can decide "verified" itself (submissionIdentity.cjs, audit S-08).
 *
 * Audit S-10: only the fields that are compared or auto-filled are kept (no phone, birthplace or
 * tracking id), the number itself is stored encrypted, and every document carries `expiresAt`.
 * Lookups ignore expired documents; Firestore deletes them once the TTL policy on `expiresAt` is
 * switched on (see redesign/IDENTITY-DATA.md).
 */

const { identityTariff } = require('../../server-utils/costCalculator.cjs');
const COLLECTION = 'verified-identities';
const DEFAULT_TTL_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The registry fields the app uses: the matcher compares them, staff auto-fill shows them. */
const KEPT_FIELDS = {
  NIN: ['firstName', 'middleName', 'lastName', 'gender', 'dateOfBirth', 'birthdate'],
  CAC: ['name', 'registrationNumber', 'companyStatus', 'registrationDate', 'typeOfEntity'],
};

function ttlDays(env = process.env) {
  const days = parseInt(env.IDENTITY_CACHE_TTL_DAYS || '', 10);
  return Number.isFinite(days) && days > 0 ? days : DEFAULT_TTL_DAYS;
}

/** The registry record cut down to the fields in KEPT_FIELDS. */
function minimalRecord(kind, data) {
  const record = {};
  for (const field of KEPT_FIELDS[kind] || []) {
    if (data?.[field] !== undefined && data[field] !== null && data[field] !== '') record[field] = data[field];
  }
  return record;
}

const toDate = (value) => {
  if (!value) return null;
  const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  return isNaN(date.getTime()) ? null : date;
};

/** When a cached document stops being used. Documents written before S-10 have no `expiresAt`. */
function expiryOf(doc, env = process.env) {
  const explicit = toDate(doc.expiresAt);
  if (explicit) return explicit;
  const created = toDate(doc.createdAt);
  return created ? new Date(created.getTime() + ttlDays(env) * DAY_MS) : null;
}

/** Fails closed: a document with no readable dates counts as expired. */
function isExpired(doc, now = new Date(), env = process.env) {
  const expiry = expiryOf(doc, env);
  return !expiry || expiry <= now;
}

function createIdentityCache({ db, admin, encryptData, hashForCacheLookup }) {
  /** The cached document for this number, or null. `data.verificationData` is the minimal record. */
  async function find(kind, number) {
    const snapshot = await db.collection(COLLECTION)
      .where('identityType', '==', kind)
      .where('identityHash', '==', hashForCacheLookup(number))
      .where('source', '==', 'auto-fill')
      .limit(10)
      .get();
    const fresh = snapshot.docs.map((doc) => doc.data()).find((data) => !isExpired(data));
    if (!fresh) return null;
    return { ...fresh, verificationData: minimalRecord(kind, fresh.verificationData) };
  }

  /** Stores a registry result. `provider` is 'datapro' or 'verifydata'. Returns the minimal record. */
  async function store(kind, number, registryData, { provider, userId = null, formId = null } = {}) {
    const verificationData = minimalRecord(kind, registryData);
    const encrypted = encryptData(number);
    await db.collection(COLLECTION).add({
      identityType: kind,
      identityHash: hashForCacheLookup(number),
      encryptedIdentityNumber: encrypted.encrypted,
      encryptedIV: encrypted.iv,
      verificationData,
      source: 'auto-fill',
      provider,
      userId: userId || 'anonymous',
      formId: formId || null,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      expiresAt: admin.firestore.Timestamp.fromDate(new Date(Date.now() + ttlDays() * DAY_MS)),
      cost: identityTariff(kind), // what the lookup cost when it was made (costCalculator)
    });
    return verificationData;
  }

  return { find, store };
}

module.exports = {
  COLLECTION,
  DEFAULT_TTL_DAYS,
  KEPT_FIELDS,
  createIdentityCache,
  expiryOf,
  isExpired,
  minimalRecord,
  ttlDays,
};
