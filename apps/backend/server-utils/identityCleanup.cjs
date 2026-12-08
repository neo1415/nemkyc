'use strict';

/**
 * Works out what the one-off clean-up (scripts/strip-plaintext-identity.cjs, audit S-10) should
 * change on one stored document. Pure functions: nothing here reads or writes the database, so the
 * rules can be tested without one.
 *
 * Nothing is ever dropped that is not held elsewhere: a plain-text number is only masked once the
 * same number is stored encrypted on the same document.
 */

const {
  isEncryptedValue,
  isMasked,
  maskIdentityNumber,
  matchOutcomeOnly,
  plaintextIdentityColumns,
} = require('./identityRedaction.cjs');
const { expiryOf, minimalRecord } = require('../src/lib/identityCache.cjs');

const KINDS = ['nin', 'bvn', 'cac'];
const sameNumber = (a, b) => String(a).replace(/\s+/g, '').toUpperCase() === String(b).replace(/\s+/g, '').toUpperCase();

/**
 * @param entry an `identity-entries` document
 * @returns { update, changes, problems }
 *   update    fields to write (null when the document is already clean)
 *   changes   what would change, in words, without any identity number
 *   problems  reasons something was left untouched for a person to look at
 */
function planEntryCleanup(entry, { encryptData, decryptData }) {
  const update = {};
  const changes = [];
  const problems = [];
  const stored = {}; // kind -> the number held encrypted (existing, or about to be)

  for (const kind of KINDS) {
    const value = entry[kind];
    if (isEncryptedValue(value)) {
      try {
        stored[kind] = decryptData(value.encrypted, value.iv);
      } catch (error) {
        problems.push(`${kind}: the encrypted value cannot be decrypted (${error.message}); document left as it is`);
        return { update: null, changes: [], problems };
      }
    } else if (value !== undefined && value !== null && typeof value !== 'object' && String(value).trim() && !isMasked(value)) {
      stored[kind] = String(value).trim();
      update[kind] = encryptData(stored[kind]);
      changes.push(`${kind}: plain text at the top level -> encrypted`);
    }
  }

  let data = null;
  for (const { column, kind, value } of plaintextIdentityColumns(entry.data)) {
    if (stored[kind] === undefined) {
      stored[kind] = value;
      update[kind] = encryptData(value);
      changes.push(`${kind}: no encrypted copy yet -> encrypted from data["${column}"]`);
    }
    if (!sameNumber(stored[kind], value)) {
      problems.push(`data["${column}"] holds a different number from the encrypted ${kind}; column left as it is`);
      continue;
    }
    data = data || { ...entry.data };
    data[column] = maskIdentityNumber(value);
    changes.push(`data["${column}"]: plain text -> masked (last 4 kept)`);
  }
  if (data) update.data = data;

  const matchDetails = entry.verificationDetails?.matchDetails;
  const holdsValues = matchDetails && typeof matchDetails === 'object'
    && Object.values(matchDetails).some((result) => result && typeof result === 'object' && Object.keys(result).some((key) => key !== 'matched'));
  if (holdsValues) {
    update.verificationDetails = { ...entry.verificationDetails, matchDetails: matchOutcomeOnly(matchDetails) };
    changes.push('verificationDetails.matchDetails: registry values removed (match yes/no kept)');
  }

  return { update: changes.length > 0 ? update : null, changes, problems };
}

/**
 * @param doc a `verified-identities` document (cached registry result)
 * @returns { update, remove, changes }: fields to set, field names to delete, and a description
 */
function planCacheCleanup(doc) {
  const update = {};
  const remove = [];
  const changes = [];

  const kept = minimalRecord(doc.identityType, doc.verificationData);
  const before = Object.keys(doc.verificationData || {});
  const dropped = before.filter((field) => !(field in kept));
  if (dropped.length > 0) {
    update.verificationData = kept;
    changes.push(`verificationData: removed ${dropped.sort().join(', ')}`);
  }

  if (!doc.expiresAt) {
    const expiry = expiryOf(doc);
    // No readable creation date either: expire it now rather than keep it for ever.
    update.expiresAt = expiry || new Date();
    changes.push(`expiresAt: set to ${update.expiresAt.toISOString().slice(0, 10)}`);
  }

  for (const field of ['userName', 'userEmail']) {
    if (doc[field] !== undefined) {
      remove.push(field);
      changes.push(`${field}: removed`);
    }
  }

  return { update: changes.length > 0 ? update : null, remove, changes };
}

/**
 * The script may write only to the local emulator unless the owner has approved a production run.
 * Emulator = FIRESTORE_EMULATOR_HOST is set and the project id starts with "demo-" (Firebase
 * never accepts a demo- project in the cloud).
 * @returns { allowed, target: 'emulator' | 'production', reason? }
 */
function checkTarget({ env, args }) {
  const projectId = env.GCLOUD_PROJECT || env.PROJECT_ID || env.FIREBASE_PROJECT_ID || '';
  const emulator = Boolean(env.FIRESTORE_EMULATOR_HOST) && projectId.startsWith('demo-');
  if (emulator) return { allowed: true, target: 'emulator', projectId };

  if (!args.includes('--allow-production')) {
    return {
      allowed: false, target: 'production', projectId,
      reason: 'This is not the local emulator (FIRESTORE_EMULATOR_HOST with a demo- project id). '
        + 'Running against a real project needs --allow-production and the owner\'s approval.',
    };
  }
  if (env.FIRESTORE_EMULATOR_HOST) {
    return { allowed: false, target: 'production', projectId, reason: 'FIRESTORE_EMULATOR_HOST is set but the project id is not a demo- project. Refusing to guess which database is meant.' };
  }
  if (!args.includes(`--confirm-project=${projectId}`) || !projectId) {
    return { allowed: false, target: 'production', projectId, reason: `Add --confirm-project=${projectId || '<project id>'} to confirm which project will be changed.` };
  }
  return { allowed: true, target: 'production', projectId };
}

module.exports = { checkTarget, planCacheCleanup, planEntryCleanup };
