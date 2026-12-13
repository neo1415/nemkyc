'use strict';

/**
 * Staff decision on a KYC, CDD or NFIU form: Processing, Approved or Rejected.
 *
 * POST /api/forms/:collection/:id/decision  body { status, reason? }
 *
 * A rejection needs a written reason (src/lib/decisionReason.cjs); the server records who decided
 * and when from the signed-in account, never from the request. The record gets:
 *   status            the decision word the tables already read
 *   decision          the latest decision: { status, reason, byUid, byName, byRole, at }
 *   decisionHistory   every decision, oldest first (shown to staff; the customer sees the latest)
 * Firestore rules stop the browser writing any of the three, so this route is the only way in.
 * The customer email is sent separately (POST /send-claim-approval-email), as before.
 */
const { staffCanAccessCollection, isComplianceCollection } = require('../lib/formAccess.cjs');
const { checkDecisionReason } = require('../lib/decisionReason.cjs');

const DECISION_STATUSES = new Set(['processing', 'approved', 'rejected']);
const MAX_HISTORY = 100;

/** The decision entry to store. Pure, so the rules it follows can be tested without Firestore. */
function buildDecision({ status, reason, actor, now = new Date() }) {
  if (!DECISION_STATUSES.has(status)) {
    return { ok: false, error: 'Choose processing, approved or rejected.' };
  }
  let cleanReason = null;
  if (status === 'rejected') {
    const checked = checkDecisionReason(reason);
    if (!checked.ok) return checked;
    cleanReason = checked.reason;
  }
  return {
    ok: true,
    decision: {
      status,
      reason: cleanReason,
      byUid: actor.uid,
      byName: actor.name || actor.email || 'Staff',
      byRole: actor.role || null,
      at: now.toISOString(),
    },
  };
}

/**
 * Stores a decision on one record in a transaction and returns the record before the change and
 * the new history. Throws an error with code NOT_FOUND when the record does not exist. Shared by
 * the single route below and the bulk route (bulkActions.cjs).
 */
async function saveDecision({ admin, db }, collection, id, decision, actor) {
  const ref = db.collection(collection).doc(String(id));
  let before = null;
  let history = [];
  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists) {
      const err = new Error('not found');
      err.code = 'NOT_FOUND';
      throw err;
    }
    before = snap.data();
    history = [...(Array.isArray(before.decisionHistory) ? before.decisionHistory : []), decision].slice(-MAX_HISTORY);
    transaction.update(ref, {
      status: decision.status,
      decision,
      decisionHistory: history,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedBy: actor.uid,
      updaterName: actor.name,
    });
  });
  return { before, history };
}

function register(app, ctx) {
  const { admin, db, requireAuth, requireClaims, sensitiveOperationLimiter, validateCollectionName, getUserDetailsForLogging, logAction, normalizeRole } = ctx;

  app.post('/api/forms/:collection/:id/decision', requireAuth, requireClaims, sensitiveOperationLimiter, async (req, res) => {
    const { collection, id } = req.params;
    try {
      validateCollectionName(collection);
    } catch {
      return res.status(400).json({ error: 'Unknown form type' });
    }
    if (!isComplianceCollection(collection)) {
      return res.status(400).json({ error: 'Only KYC, CDD and NFIU forms are decided here; claims use the claim steps' });
    }
    if (!staffCanAccessCollection(req.user, collection)) {
      return res.status(403).json({ error: 'You do not have access to this form type' });
    }

    const details = await getUserDetailsForLogging(req.user.uid).catch(() => ({}));
    const actor = {
      uid: req.user.uid,
      email: req.user.email,
      name: details.displayName && details.displayName !== 'Unknown' ? details.displayName : req.user.email,
      role: normalizeRole ? normalizeRole(req.user.role) : req.user.role,
    };
    const built = buildDecision({ status: req.body?.status, reason: req.body?.reason, actor });
    if (!built.ok) return res.status(400).json({ error: built.error });
    const { decision } = built;

    try {
      const { before, history } = await saveDecision({ admin, db }, collection, id, decision, actor);

      logAction({
        action: 'status-update',
        actorUid: actor.uid,
        actorDisplayName: actor.name,
        actorEmail: actor.email,
        actorRole: actor.role,
        targetType: collection,
        targetId: String(id),
        details: { from: { status: before.status || 'pending' }, to: { status: decision.status }, withReason: Boolean(decision.reason) },
        ipMasked: req.ipData?.masked,
        ipHash: req.ipData?.hash,
        rawIP: req.ipData?.raw,
        userAgent: req.headers['user-agent'] || 'Unknown',
        meta: { collection, documentId: String(id) },
      }).catch((error) => console.error('Failed to log decision:', error.message));

      return res.json({ success: true, status: decision.status, decision, decisionHistory: history });
    } catch (error) {
      if (error.code === 'NOT_FOUND') return res.status(404).json({ error: 'Submission not found' });
      console.error('Saving a decision failed:', error.message);
      return res.status(500).json({ error: 'The decision was not saved' });
    }
  });
}

module.exports = register;
module.exports.buildDecision = buildDecision;
module.exports.saveDecision = saveDecision;
module.exports.DECISION_STATUSES = DECISION_STATUSES;
