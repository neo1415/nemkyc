'use strict';
/**
 * Bulk verification jobs (audit P-08). A job runs inside the server that started it, but its state
 * is copied to Firestore (`bulk-verification-jobs/{jobId}`) so that:
 *   - status, pause and resume work whichever instance answers the request;
 *   - after a deploy or a crash the job is not "not found": a running job whose copy has not been
 *     refreshed for STALE_AFTER_MS reads as paused (interrupted), and resuming it continues with the
 *     entries still pending, so verified entries are never sent to the provider again.
 *
 * The running server reads its own copy (get/set, as with the old Map). A pause request is a
 * separate field (`pauseRequested`) that the runner checks between batches, so the runner's own
 * progress writes can never undo it.
 */
const COLLECTION = 'bulk-verification-jobs';
const STALE_AFTER_MS = 5 * 60 * 1000;
const KEEP_FOR_MS = 7 * 24 * 60 * 60 * 1000; // TTL: the per-entry details carry customer emails
const MAX_STORED_DETAILS = 1000;

const toDate = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v);

function fromStored(data) {
  if (!data) return null;
  const job = { ...data };
  for (const k of ['startedAt', 'completedAt', 'pausedAt', 'resumedAt', 'errorAt', 'heartbeatAt']) {
    if (job[k]) job[k] = toDate(job[k]);
  }
  delete job.expireAt;
  return job;
}

function createBulkJobStore({
  db, now = () => Date.now(), toTimestamp = (ms) => new Date(ms), logger = console,
  staleAfterMs = Number(process.env.BULK_JOB_STALE_AFTER_MS) || STALE_AFTER_MS, // override for tests only
} = {}) {
  const local = new Map();
  const writes = new Map(); // jobId -> promise chain, so copies land in order

  function persist(jobId, job) {
    if (!db) return Promise.resolve();
    const { paused, pauseRequested, details = [], ...rest } = job;
    const stored = {
      ...rest,
      details: details.length > MAX_STORED_DETAILS ? details.slice(-MAX_STORED_DETAILS) : details,
      detailsTruncated: details.length > MAX_STORED_DETAILS,
      heartbeatAt: new Date(now()),
      expireAt: toTimestamp(now() + KEEP_FOR_MS),
    };
    // Firestore refuses undefined values.
    for (const k of Object.keys(stored)) if (stored[k] === undefined) delete stored[k];
    const ref = db.collection(COLLECTION).doc(jobId);
    const previous = writes.get(jobId) || Promise.resolve();
    const next = previous
      .then(() => ref.set(stored, { merge: true }))
      .catch((error) => logger.error(`❌ Could not save bulk job ${jobId}:`, error.message));
    writes.set(jobId, next);
    return next;
  }

  return {
    /** The running server's copy (synchronous, as the Map was). */
    get(jobId) {
      return local.get(jobId);
    },
    /** Update the running server's copy and save it. Returns the save (callers need not wait). */
    set(jobId, job) {
      local.set(jobId, job);
      return persist(jobId, job);
    },
    /** Forget the local copy; the saved one expires on its own. */
    delete(jobId) {
      local.delete(jobId);
    },
    /** Wait until every save queued for this job has landed. */
    flush(jobId) {
      return writes.get(jobId) || Promise.resolve();
    },
    /**
     * The job as any instance sees it: this server's copy when it runs the job, otherwise the saved
     * one. A running job whose saved copy has gone stale is reported as paused and interrupted.
     */
    async load(jobId) {
      const mine = local.get(jobId);
      // This server's copy is current only while it runs the job; once it stops (paused, done),
      // another instance may have taken the job over, so the saved copy is the truth.
      if (mine && (mine.status === 'running' || !db)) return mine;
      if (!db) return undefined;
      await this.flush(jobId);
      const snap = await db.collection(COLLECTION).doc(jobId).get();
      if (!snap.exists) return mine;
      const job = fromStored(snap.data());
      const lastSeen = job.heartbeatAt ? job.heartbeatAt.getTime() : 0;
      if (job.status === 'running' && now() - lastSeen > staleAfterMs) {
        job.status = 'paused';
        job.interrupted = true;
        job.pausedAt = job.heartbeatAt || null;
      }
      return job;
    },
    /** Ask the runner, wherever it is, to stop after the current batch. */
    async requestPause(jobId) {
      const mine = local.get(jobId);
      if (mine) mine.paused = true;
      if (db) await db.collection(COLLECTION).doc(jobId).set({ pauseRequested: true }, { merge: true });
    },
    /** Checked by the runner between batches. */
    async pauseRequested(jobId) {
      if (local.get(jobId)?.paused) return true;
      if (!db) return false;
      try {
        const snap = await db.collection(COLLECTION).doc(jobId).get();
        return snap.exists && snap.data().pauseRequested === true;
      } catch (error) {
        logger.error(`❌ Could not read pause flag of bulk job ${jobId}:`, error.message);
        return false;
      }
    },
    /** Take over a job (resume): this server now runs it, and the pause request is cleared. */
    async adopt(jobId, job) {
      local.set(jobId, job);
      if (db) await db.collection(COLLECTION).doc(jobId).set({ pauseRequested: false }, { merge: true });
      return persist(jobId, job);
    },
  };
}

module.exports = { createBulkJobStore, COLLECTION, STALE_AFTER_MS, MAX_STORED_DETAILS };
