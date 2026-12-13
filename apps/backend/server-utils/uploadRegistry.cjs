'use strict';
/**
 * A record of every file uploaded through the two public upload routes, so files that never
 * became part of a submission can be deleted after a while (server-utils/retentionCleanup.cjs).
 *
 *   upload-registry/<id>   id = sha256 of the storage object name (first 40 hex characters)
 *   { objectName, kind: 'document' | 'evidence', createdAt, expireAt, attachedTo, attachedAt }
 *
 * - Written when the file is stored (POST /api/public/upload, POST /api/public/evidence-upload).
 *   `expireAt` is createdAt + RETENTION_UNATTACHED_UPLOAD_DAYS (7 by default).
 * - Marked attached, with `expireAt` removed, in the same transaction that saves the record
 *   pointing at it (a form submission, a Form CMS submission, a requested claim document, photos
 *   added to a claim later). An attached file is never selected for deletion again.
 * - A saved draft that still lists the file holds it for as long as the draft is kept.
 * - Files uploaded before the registry existed have no record, so the clean-up never sees them.
 *
 * Every place that stores an upload reference on a record must call `markAttachedInTransaction`;
 * forgetting to would let the clean-up delete a file that a record uses.
 *
 * Do not turn on a Firestore TTL policy for this collection: it would drop the record and leave
 * the file behind (wasteful, but never harmful). The backend clean-up deletes both.
 */
const crypto = require('crypto');

const COLLECTION = 'upload-registry';
const DAY_MS = 24 * 60 * 60 * 1000;
/** At most this many references are looked up per record (a form has far fewer files). */
const MAX_REFERENCES = 200;

const unattachedUploadDays = (env = process.env) => {
  const days = Number(env.RETENTION_UNATTACHED_UPLOAD_DAYS);
  return Number.isFinite(days) && days >= 1 ? days : 7;
};

const registryId = (objectName) => crypto.createHash('sha256').update(String(objectName)).digest('hex').slice(0, 40);

/** The object name inside our bucket of a `gs://<bucket>/<object>` reference, or null. */
function objectNameOf(url, bucketName) {
  if (typeof url !== 'string' || !bucketName || url.length > 1000) return null;
  const prefix = `gs://${bucketName}/`;
  if (!url.startsWith(prefix)) return null;
  const objectName = url.slice(prefix.length);
  return objectName && !objectName.includes('..') ? objectName : null;
}

/**
 * Every object in our bucket that a value refers to, wherever it sits (a field, a list of files,
 * `{ url }` objects, nested sections). Unique, at most MAX_REFERENCES.
 */
function referencedObjects(value, bucketName) {
  const found = new Set();
  const walk = (item, depth) => {
    if (found.size >= MAX_REFERENCES || depth > 12 || item === null || item === undefined) return;
    if (typeof item === 'string') {
      const name = objectNameOf(item, bucketName);
      if (name) found.add(name);
      return;
    }
    if (Array.isArray(item)) { item.forEach((v) => walk(v, depth + 1)); return; }
    if (typeof item === 'object') Object.values(item).forEach((v) => walk(v, depth + 1));
  };
  walk(value, 0);
  return [...found];
}

/** The record written when a file is stored. */
function newRecord({ objectName, kind, now, Timestamp, env = process.env }) {
  return {
    objectName,
    kind,
    createdAt: Timestamp.fromMillis(now),
    expireAt: Timestamp.fromMillis(now + unattachedUploadDays(env) * DAY_MS),
    attachedTo: null,
    attachedAt: null,
  };
}

/** Writes the record for a stored file. A failure is logged; the upload still succeeds (the file is then kept). */
async function recordUpload(db, { objectName, kind, Timestamp, now = Date.now(), env = process.env }) {
  try {
    await db.collection(COLLECTION).doc(registryId(objectName)).set(newRecord({ objectName, kind, now, Timestamp, env }));
  } catch (error) {
    console.error('Upload registry: could not record an upload (the file will be kept):', error.message);
  }
}

/**
 * Inside a Firestore transaction, before any write: reads the registry records of the files a
 * record refers to. Returns a function that, after the reads, marks them attached.
 *
 *   const attach = await prepareAttach(transaction, db, objectNames);
 *   ... other reads ...
 *   attach({ collection, id }, FieldValue);
 */
async function prepareAttach(transaction, db, objectNames) {
  const names = [...new Set(objectNames)].slice(0, MAX_REFERENCES);
  if (names.length === 0) return () => 0;
  const refs = names.map((name) => db.collection(COLLECTION).doc(registryId(name)));
  const snaps = await transaction.getAll(...refs);
  const toMark = snaps.filter((snap) => snap.exists && !snap.data().attachedTo);
  return (target, FieldValue) => {
    for (const snap of toMark) {
      transaction.update(snap.ref, {
        attachedTo: { collection: String(target.collection), id: String(target.id) },
        attachedAt: FieldValue.serverTimestamp(),
        expireAt: FieldValue.delete(),
      });
    }
    return toMark.length;
  };
}

/**
 * A saved draft still lists these files: keep them at least until the draft expires.
 * Never shortens a hold and never touches attached files. Errors are logged, not thrown.
 */
async function holdForDraft(db, objectNames, until, { Timestamp }) {
  const names = [...new Set(objectNames)].slice(0, MAX_REFERENCES);
  if (names.length === 0) return 0;
  try {
    const refs = names.map((name) => db.collection(COLLECTION).doc(registryId(name)));
    const snaps = await db.getAll(...refs);
    const batch = db.batch();
    let held = 0;
    for (const snap of snaps) {
      if (!snap.exists) continue;
      const data = snap.data();
      const current = data.expireAt && typeof data.expireAt.toMillis === 'function' ? data.expireAt.toMillis() : 0;
      if (data.attachedTo || current >= until) continue;
      batch.update(snap.ref, { expireAt: Timestamp.fromMillis(until) });
      held += 1;
    }
    if (held) await batch.commit();
    return held;
  } catch (error) {
    console.error('Upload registry: could not hold files for a draft:', error.message);
    return 0;
  }
}

module.exports = {
  COLLECTION,
  DAY_MS,
  MAX_REFERENCES,
  unattachedUploadDays,
  registryId,
  objectNameOf,
  referencedObjects,
  newRecord,
  recordUpload,
  prepareAttach,
  holdForDraft,
};
