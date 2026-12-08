/**
 * The counters on an identity list and on a remediation batch are recounted from their
 * entries instead of being nudged up and down. Nudging drifted: a customer who confirmed after
 * a link was sent stayed counted as "link sent" for ever, and an approved or rejected
 * remediation record dropped out of every counter.
 *
 * Every entry falls in exactly one group (the last group takes whatever is left), so the
 * counters always add up to the number of entries.
 */

const IDENTITY_LIST = {
  entries: 'identity-entries',
  parentKey: 'listId',
  parents: 'identity-lists',
  groups: [
    ['verifiedCount', ['verified']],
    ['failedCount', ['verification_failed', 'failed']],
    ['linkSentCount', ['link_sent']],
  ],
  rest: 'pendingCount',
};

const REMEDIATION_BATCH = {
  entries: 'remediation-records',
  parentKey: 'batchId',
  parents: 'remediation-batches',
  groups: [
    // "approved" is a review_required record that staff accepted: confirmed.
    ['verifiedCount', ['verified', 'approved']],
    // "rejected" is one staff turned down: it did not match.
    ['failedCount', ['verification_failed', 'rejected']],
    ['reviewRequiredCount', ['review_required']],
    // The email went out and the customer has not answered (expired links included).
    ['emailSentCount', ['email_sent', 'link_expired']],
  ],
  rest: 'pendingCount',
};

/** The counter an entry with this status belongs to. */
function counterFor(status, spec = IDENTITY_LIST) {
  const group = spec.groups.find(([, statuses]) => statuses.includes(status));
  return group ? group[0] : spec.rest;
}

/**
 * Count the entries per group with aggregation queries (cheap: no entry is downloaded)
 * and write the counters on the parent document.
 */
async function refreshCounts(db, spec, parentId, serverTimestamp) {
  const entries = db.collection(spec.entries).where(spec.parentKey, '==', parentId);
  const count = async (query) => (await query.count().get()).data().count;
  const [total, ...perGroup] = await Promise.all([
    count(entries),
    ...spec.groups.map(([, statuses]) => count(statuses.length === 1
      ? entries.where('status', '==', statuses[0])
      : entries.where('status', 'in', statuses))),
  ]);
  const counts = {};
  spec.groups.forEach(([field], i) => { counts[field] = perGroup[i]; });
  counts[spec.rest] = total - perGroup.reduce((sum, n) => sum + n, 0);
  await db.collection(spec.parents).doc(parentId).update({ ...counts, updatedAt: serverTimestamp() });
  return counts;
}

/** Same as refreshCounts, but a failure is logged, not thrown: the customer's answer is saved already. */
async function refreshCountsQuietly(db, spec, parentId, serverTimestamp) {
  try {
    return await refreshCounts(db, spec, parentId, serverTimestamp);
  } catch (error) {
    console.error(`Could not recount ${spec.parents}/${parentId}:`, error);
    return null;
  }
}

const refreshListCounts = (db, listId, ts) => refreshCounts(db, IDENTITY_LIST, listId, ts);
const refreshListCountsQuietly = (db, listId, ts) => refreshCountsQuietly(db, IDENTITY_LIST, listId, ts);
const refreshBatchCountsQuietly = (db, batchId, ts) => refreshCountsQuietly(db, REMEDIATION_BATCH, batchId, ts);

module.exports = {
  IDENTITY_LIST,
  REMEDIATION_BATCH,
  counterFor,
  refreshCounts,
  refreshListCounts,
  refreshListCountsQuietly,
  refreshBatchCountsQuietly,
};
