'use strict';

/**
 * Bulk actions on staff tables: delete many submissions, or set the same decision on many KYC,
 * CDD or NFIU forms. Each item goes through the same checks as the single action:
 *
 *   delete    DELETE /api/forms/:collection/:id            admin, super admin (requireAdmin)
 *   decision  POST   /api/forms/:collection/:id/decision   compliance, admin, super admin, on
 *                                                          KYC/CDD/NFIU collections the caller may open
 *
 * The routes in routes/bulkActions.cjs carry the same role middleware as those single routes, and
 * `bulkPermissions` repeats the check in the handler, so a role can never do in bulk what it
 * cannot do one at a time. Every item is logged as its single action would be (with `bulk: true`),
 * plus one summary entry for the whole request.
 */
const { ROLE_SETS } = require('../middleware/roleSets.cjs');
const { staffCanAccessCollection, isComplianceCollection } = require('./formAccess.cjs');

const MAX_BULK_ITEMS = 100;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** Checks the ids in a bulk request: 1 to 100 distinct document ids. */
function checkBulkIds(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return { ok: false, error: 'Choose at least one record.' };
  const unique = [...new Set(ids.map((id) => (typeof id === 'string' ? id.trim() : '')))];
  if (unique.some((id) => !ID_PATTERN.test(id))) return { ok: false, error: 'One of the records is not valid.' };
  if (unique.length > MAX_BULK_ITEMS) return { ok: false, error: `Choose ${MAX_BULK_ITEMS} records or fewer at a time.` };
  return { ok: true, ids: unique };
}

/** What a signed-in staff member may do in bulk on one collection. Same rules as the single routes. */
function bulkPermissions(user, collection) {
  const role = user?.role;
  return {
    delete: ROLE_SETS.admin.includes(role),
    decision: ROLE_SETS.claims.includes(role) && isComplianceCollection(collection) && staffCanAccessCollection(user, collection),
  };
}

/**
 * Runs `perItem` on each id one after another (Firestore writes stay gentle) and collects the
 * outcome of each. A failure on one record never stops the rest.
 */
async function runEach(ids, perItem) {
  const results = [];
  for (const id of ids) {
    try {
      const outcome = await perItem(id);
      results.push({ id, ok: true, ...(outcome || {}) });
    } catch (error) {
      results.push({ id, ok: false, error: error && error.publicMessage ? error.publicMessage : 'Not saved. Try again.' });
    }
  }
  return results;
}

/** An error whose message may be shown to staff. */
function publicError(message) {
  const error = new Error(message);
  error.publicMessage = message;
  return error;
}

function summarise(results) {
  const done = results.filter((r) => r.ok).length;
  return { requested: results.length, done, failed: results.length - done };
}

module.exports = { MAX_BULK_ITEMS, checkBulkIds, bulkPermissions, runEach, publicError, summarise };
