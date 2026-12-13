'use strict';

/**
 * The analytics "audit logs" list, read from `verification-audit-logs`.
 *
 * The screen filters by provider and status, but those values are not fields of the stored rows
 * (a provider is inferred from the lookup type), so they cannot be Firestore `where` clauses.
 * The old route read the newest 1,000 rows and filtered afterwards, so "failed" could show 12
 * rows when 300 existed (AN-12). `collectMatching` instead reads pages in order until it has
 * `limit` rows that match, or the period is used up, and says whether it stopped early.
 * Pure helpers, unit-tested in __tests__/auditLogScan.test.cjs.
 */

const { GUEST_NO_DETAILS, isPlaceholder } = require('./usageAttribution.cjs');

const PAGE_SIZE = 500;

/**
 * The name shown for an audit row. Older rows stored 'Anonymous' / 'anonymous' for guests; show
 * their email if one was kept, else "Guest (no details given)". 'System' rows (the old duplicate
 * api_call rows) keep their name so the screen can still hide them.
 */
function auditDisplayName(data) {
  if (data.userName === 'System') return 'System';
  if (!isPlaceholder(data.userName)) return data.userName;
  const mail = typeof data.userEmail === 'string' && data.userEmail.includes('@') ? data.userEmail : null;
  return mail || GUEST_NO_DETAILS;
}
const MAX_SCANNED = 20000;

/** Row fields the screen shows, or null when the row is not a verification event. */
function toAuditEntry(id, data) {
  if (data.eventType !== 'api_call' && data.eventType !== 'verification_attempt') return null;

  const verificationType = data.verificationType || 'unknown';
  let provider = 'unknown';
  if (data.eventType === 'api_call') {
    provider = data.apiName || 'unknown';
  } else if (verificationType.toLowerCase() === 'nin') {
    provider = 'datapro'; // NIN lookups use Datapro, CAC lookups VerifyData
  } else if (verificationType.toLowerCase() === 'cac') {
    provider = 'verifydata';
  }

  const isSuccess = data.success !== undefined ? data.success : data.statusCode >= 200 && data.statusCode < 300;
  const createdAt = data.createdAt && data.createdAt.toDate ? data.createdAt.toDate() : new Date(data.createdAt);
  return {
    id,
    timestamp: Number.isNaN(createdAt.getTime()) ? new Date().toISOString() : createdAt.toISOString(),
    eventType: data.eventType,
    userId: data.userId || 'unknown',
    userName: auditDisplayName(data),
    userEmail: isPlaceholder(data.userEmail) ? 'N/A' : data.userEmail,
    provider,
    verificationType,
    status: data.result || (isSuccess ? 'success' : 'failure'),
    cost: data.cost || 0,
    ipAddress: data.ipAddress || 'unknown',
    deviceInfo: data.metadata?.userAgent || 'unknown',
    errorMessage: data.errorMessage || null,
    requestData: data.requestDataMasked || null,
    responseData: data.responseDataMasked || null,
  };
}

/**
 * Does the entry pass the screen's filters? The 'pending' row written before a lookup is hidden
 * unless asked for: one lookup is one outcome (AN-16). 'failed' is accepted for 'failure'.
 */
function matchesFilters(entry, { provider, status }) {
  if (provider && provider !== 'all' && entry.provider.toLowerCase() !== provider.toLowerCase()) return false;
  const wanted = status === 'failed' ? 'failure' : status;
  if (wanted && wanted !== 'all') return entry.status === wanted;
  return entry.status !== 'pending';
}

/**
 * Read pages with `fetchPage(after)` (returns { docs: [{ id, data() }] }, `after` is the last doc of
 * the previous page or null) until `limit` entries pass `filters`.
 * Returns { logs, scanned, truncated }: `truncated` is true when more rows may match beyond what
 * was returned (the limit or the scan cap was reached before the period ended).
 */
async function collectMatching({ fetchPage, filters = {}, limit, maxScanned = MAX_SCANNED }) {
  const logs = [];
  let scanned = 0;
  let after = null;
  for (;;) {
    const { docs } = await fetchPage(after);
    for (const doc of docs) {
      scanned++;
      const entry = toAuditEntry(doc.id, doc.data());
      if (entry && matchesFilters(entry, filters)) logs.push(entry);
      if (logs.length >= limit) return { logs, scanned, truncated: true };
    }
    if (docs.length < PAGE_SIZE) return { logs, scanned, truncated: false };
    if (scanned >= maxScanned) return { logs, scanned, truncated: true };
    after = docs[docs.length - 1];
  }
}

module.exports = {
  auditDisplayName, PAGE_SIZE, MAX_SCANNED, toAuditEntry, matchesFilters, collectMatching };
