'use strict';
/**
 * Deletes what the retention rules say is no longer kept. Runs inside the backend every hour, so
 * nothing has to be set up in the Firebase console (TTL policies may still be turned on as well).
 *
 *   form-drafts            expireAt passed (30 days after the last save, RETENTION_DRAFT_DAYS)
 *   upload-registry        files uploaded but never attached to a submission, expireAt passed
 *                          (7 days, RETENTION_UNATTACHED_UPLOAD_DAYS): the storage object, then the record
 *   rate-limit-counters    expireAt passed (already covered by a TTL policy when turned on)
 *   bulk-verification-jobs expireAt passed (same)
 *   verified-identities    expiresAt passed (same)
 *
 * Safety:
 *   - A file is only ever deleted through its upload-registry record, and only while that record
 *     says it is not attached. Files uploaded before the registry existed have no record.
 *   - The attached check is repeated on the fresh record in a transaction just before the delete.
 *   - Only one instance runs at a time: a lease document (`retention-locks/cleanup`).
 *   - Each run deletes at most MAX_PER_COLLECTION documents per collection, in batches.
 *   - Any error is logged and the run stops; nothing is retried in a loop. The next hour tries again.
 *   - CLEANUP_JOB=dry-run logs what would be deleted and deletes nothing; CLEANUP_JOB=off stops it.
 */
const uploads = require('./uploadRegistry.cjs');

const LOCK_COLLECTION = 'retention-locks';
const LOCK_ID = 'cleanup';
const LEASE_MS = 15 * 60 * 1000;
const INTERVAL_MS = 60 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 2 * 60 * 1000;
const BATCH_SIZE = 200;
const MAX_PER_COLLECTION = 2000;

/** Collections whose expired documents are simply deleted: [collection, timestamp field]. */
const EXPIRING_COLLECTIONS = [
  ['form-drafts', 'expireAt'],
  ['rate-limit-counters', 'expireAt'],
  ['bulk-verification-jobs', 'expireAt'],
  ['verified-identities', 'expiresAt'],
];

/** 'on' (default), 'off' or 'dry-run'. */
function cleanupMode(env = process.env) {
  const value = String(env.CLEANUP_JOB || 'on').trim().toLowerCase();
  if (['off', 'false', '0', 'no'].includes(value)) return 'off';
  if (['dry-run', 'dryrun', 'dry'].includes(value)) return 'dry-run';
  return 'on';
}

const millisOf = (value) => (value && typeof value.toMillis === 'function' ? value.toMillis() : null);

/**
 * Whether an upload-registry record's file may be deleted now. The single rule the job applies:
 * a known object name, never attached, and its expiry has passed.
 */
function uploadIsDeletable(record, now) {
  if (!record || typeof record !== 'object') return false;
  if (record.attachedTo) return false;
  if (typeof record.objectName !== 'string' || !record.objectName || record.objectName.includes('..')) return false;
  const expireAt = millisOf(record.expireAt);
  const createdAt = millisOf(record.createdAt);
  if (expireAt === null || createdAt === null) return false;
  return expireAt <= now;
}

/** Takes the lease if nobody else holds a live one. Returns true when this instance may run. */
async function acquireLease(db, { holder, now = Date.now(), Timestamp }) {
  const ref = db.collection(LOCK_COLLECTION).doc(LOCK_ID);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : null;
    const until = data ? millisOf(data.leaseUntil) : null;
    if (data && data.holder !== holder && until !== null && until > now) return false;
    tx.set(ref, { holder, leaseUntil: Timestamp.fromMillis(now + LEASE_MS), startedAt: Timestamp.fromMillis(now) });
    return true;
  });
}

async function releaseLease(db, { holder, Timestamp, summary }) {
  const ref = db.collection(LOCK_COLLECTION).doc(LOCK_ID);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().holder !== holder) return;
    tx.set(ref, { holder, leaseUntil: Timestamp.fromMillis(0), lastRunAt: Timestamp.now(), lastRun: summary });
  });
}

/** Deletes documents whose `field` is at or before now, in batches. Returns how many (or would). */
async function deleteExpired(db, { collection, field, now, Timestamp, dryRun, log }) {
  let total = 0;
  while (total < MAX_PER_COLLECTION) {
    const snap = await db.collection(collection).where(field, '<=', Timestamp.fromMillis(now))
      .limit(Math.min(BATCH_SIZE, MAX_PER_COLLECTION - total)).get();
    if (snap.empty) break;
    if (dryRun) {
      log(`[retention] dry run: would delete ${snap.size} expired document(s) from ${collection}`);
      return snap.size;
    }
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    total += snap.size;
    if (snap.size < BATCH_SIZE) break;
  }
  return total;
}

/** Deletes files that were uploaded but never attached, once their time is up. */
async function deleteUnattachedUploads(db, { bucket, now, Timestamp, dryRun, log }) {
  let deleted = 0;
  let skipped = 0;
  const seen = new Set();
  while (deleted + skipped < MAX_PER_COLLECTION) {
    const snap = await db.collection(uploads.COLLECTION).where('expireAt', '<=', Timestamp.fromMillis(now))
      .limit(BATCH_SIZE).get();
    const fresh = snap.docs.filter((d) => !seen.has(d.id));
    if (fresh.length === 0) break;
    for (const doc of fresh) {
      seen.add(doc.id);
      if (!uploadIsDeletable(doc.data(), now)) { skipped += 1; continue; }
      if (dryRun) { log(`[retention] dry run: would delete unattached upload ${doc.data().objectName}`); deleted += 1; continue; }
      // Check again on the fresh record, and claim it, so an attach that lands now wins.
      const claimed = await db.runTransaction(async (tx) => {
        const current = await tx.get(doc.ref);
        if (!current.exists || !uploadIsDeletable(current.data(), now)) return null;
        tx.update(doc.ref, { deletingAt: Timestamp.fromMillis(now) });
        return current.data().objectName;
      });
      if (!claimed) { skipped += 1; continue; }
      try {
        await bucket.file(claimed).delete({ ignoreNotFound: true });
      } catch (error) {
        // Keep the record so the next run tries again; never drop it while the file may remain.
        log(`[retention] could not delete ${claimed}: ${error.message}`);
        skipped += 1;
        continue;
      }
      await doc.ref.delete();
      deleted += 1;
    }
    if (snap.size < BATCH_SIZE) break;
  }
  return { deleted, skipped };
}

/**
 * One clean-up run. Returns a summary { ran, dryRun, deleted: { <collection>: n }, uploads }.
 * `holder` names this instance for the lease.
 */
async function runCleanup({ db, bucket, Timestamp, now = Date.now(), env = process.env, holder = `pid-${process.pid}`, log = console.log, force = false }) {
  const mode = cleanupMode(env);
  if (mode === 'off' && !force) return { ran: false, reason: 'off' };
  const dryRun = mode === 'dry-run';
  if (!(await acquireLease(db, { holder, now, Timestamp }))) return { ran: false, reason: 'another instance holds the lease' };
  const summary = { ran: true, dryRun, deleted: {}, uploads: null };
  try {
    for (const [collection, field] of EXPIRING_COLLECTIONS) {
      summary.deleted[collection] = await deleteExpired(db, { collection, field, now, Timestamp, dryRun, log });
    }
    summary.uploads = await deleteUnattachedUploads(db, { bucket, now, Timestamp, dryRun, log });
  } catch (error) {
    summary.error = error.message;
    log(`[retention] run stopped: ${error.message}`);
  } finally {
    await releaseLease(db, { holder, Timestamp, summary }).catch((error) => log(`[retention] could not release the lease: ${error.message}`));
  }
  const counts = Object.entries(summary.deleted).filter(([, n]) => n > 0).map(([c, n]) => `${c} ${n}`);
  if (summary.uploads && summary.uploads.deleted) counts.push(`unattached uploads ${summary.uploads.deleted}`);
  if (counts.length) log(`[retention] ${dryRun ? 'dry run, would delete' : 'deleted'}: ${counts.join(', ')}`);
  return summary;
}

/** Starts the hourly job (first run a couple of minutes after start). Returns a stop function. */
function startCleanupJob({ db, bucket, Timestamp, env = process.env, log = console.log }) {
  const mode = cleanupMode(env);
  if (mode === 'off') {
    log('[retention] clean-up job is off (CLEANUP_JOB=off)');
    return () => {};
  }
  const holder = `pid-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runCleanup({ db, bucket, Timestamp, env, holder, log });
    } catch (error) {
      log(`[retention] run failed: ${error.message}`);
    } finally {
      running = false;
    }
  };
  log(`[retention] clean-up job ${mode === 'dry-run' ? 'in dry-run mode' : 'on'}: hourly`);
  const first = setTimeout(tick, FIRST_RUN_DELAY_MS);
  const every = setInterval(tick, INTERVAL_MS);
  first.unref();
  every.unref();
  return () => { clearTimeout(first); clearInterval(every); };
}

module.exports = {
  LOCK_COLLECTION,
  LEASE_MS,
  INTERVAL_MS,
  EXPIRING_COLLECTIONS,
  cleanupMode,
  uploadIsDeletable,
  acquireLease,
  runCleanup,
  startCleanupJob,
};
