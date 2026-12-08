/**
 * The counters on an identity list (verifiedCount, failedCount, linkSentCount, pendingCount)
 * are recounted from the entries instead of being nudged up and down. Nudging drifted: a
 * customer who confirmed after a link was sent stayed counted as "link sent" for ever.
 *
 * Every entry falls in exactly one group, so the four counters always add up to the entries.
 */

const FAILED_STATUSES = ['verification_failed', 'failed'];

/** The counter an entry with this status belongs to. */
function counterFor(status) {
  if (status === 'verified') return 'verifiedCount';
  if (FAILED_STATUSES.includes(status)) return 'failedCount';
  if (status === 'link_sent') return 'linkSentCount';
  return 'pendingCount';
}

/**
 * Count the list's entries per group with aggregation queries (cheap: no entry is downloaded)
 * and write the counters on the list.
 */
async function refreshListCounts(db, listId, serverTimestamp) {
  const entries = db.collection('identity-entries').where('listId', '==', listId);
  const count = async (query) => (await query.count().get()).data().count;
  const [total, verified, failed, linkSent] = await Promise.all([
    count(entries),
    count(entries.where('status', '==', 'verified')),
    count(entries.where('status', 'in', FAILED_STATUSES)),
    count(entries.where('status', '==', 'link_sent')),
  ]);
  const counts = {
    verifiedCount: verified,
    failedCount: failed,
    linkSentCount: linkSent,
    pendingCount: total - verified - failed - linkSent,
  };
  await db.collection('identity-lists').doc(listId).update({ ...counts, updatedAt: serverTimestamp() });
  return counts;
}

/** Same as refreshListCounts, but a failure is logged, not thrown: a customer's answer is saved already. */
async function refreshListCountsQuietly(db, listId, serverTimestamp) {
  try {
    return await refreshListCounts(db, listId, serverTimestamp);
  } catch (error) {
    console.error(`Could not recount identity list ${listId}:`, error);
    return null;
  }
}

module.exports = { counterFor, refreshListCounts, refreshListCountsQuietly };
