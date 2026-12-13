'use strict';

/**
 * Bulk actions from the staff tables (see src/lib/bulkActions.cjs for the rules).
 *
 *   POST /api/forms/:collection/bulk-delete    body { ids }                    admin, super admin
 *   POST /api/forms/:collection/bulk-decision  body { ids, status, reason? }   compliance, admin, super admin
 *
 * Each answers 200 with { results: [{ id, ok, error? }], summary: { requested, done, failed } },
 * so the table can say which records were not changed.
 */
const { checkBulkIds, bulkPermissions, runEach, publicError, summarise } = require('../lib/bulkActions.cjs');
const { buildDecision, saveDecision } = require('./decisions.cjs');
const { recipientOf, decisionEmail } = require('../../server-utils/decisionEmail.cjs');

function register(app, ctx) {
  const { admin, db, requireAuth, requireAdmin, requireClaims, sensitiveOperationLimiter, validateCollectionName, getUserDetailsForLogging, logAction, normalizeRole, sendEmail } = ctx;
  const limiter = sensitiveOperationLimiter || ((req, res, next) => next());

  async function actorOf(req) {
    const details = await getUserDetailsForLogging(req.user.uid).catch(() => ({}));
    return {
      uid: req.user.uid,
      email: req.user.email,
      name: details.displayName && details.displayName !== 'Unknown' ? details.displayName : req.user.email,
      role: normalizeRole ? normalizeRole(req.user.role) : req.user.role,
    };
  }

  function logEntry(req, actor, entry) {
    return logAction({
      actorUid: actor.uid,
      actorDisplayName: actor.name,
      actorEmail: actor.email,
      actorRole: actor.role,
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      userAgent: req.headers['user-agent'] || 'Unknown',
      ...entry,
    }).catch((error) => console.error('Failed to log bulk action:', error.message));
  }

  /** Shared start of both routes: a known collection and valid ids. */
  function readRequest(req, res) {
    const { collection } = req.params;
    try {
      validateCollectionName(collection);
    } catch {
      res.status(400).json({ error: 'Unknown form type' });
      return null;
    }
    const checked = checkBulkIds(req.body?.ids);
    if (!checked.ok) {
      res.status(400).json({ error: checked.error });
      return null;
    }
    return { collection, ids: checked.ids };
  }

  app.post('/api/forms/:collection/bulk-delete', requireAuth, requireAdmin, limiter, async (req, res) => {
    const request = readRequest(req, res);
    if (!request) return undefined;
    const { collection, ids } = request;
    if (!bulkPermissions(req.user, collection).delete) return res.status(403).json({ error: 'You cannot delete these records' });

    const actor = await actorOf(req);
    const results = await runEach(ids, async (id) => {
      const ref = db.collection(collection).doc(id);
      const snap = await ref.get();
      if (!snap.exists) throw publicError('Already deleted or not found.');
      const data = snap.data() || {};
      await ref.delete();
      await logEntry(req, actor, {
        action: 'delete-form',
        targetType: 'form',
        targetId: id,
        details: {
          collection,
          formId: id,
          bulk: true,
          deletedFormData: { formType: data.formType || collection, createdAt: data.createdAt || data.timestamp || null, status: data.status || null },
        },
        meta: { collection, documentId: id, bulk: true },
      });
      return undefined;
    });

    const summary = summarise(results);
    await logEntry(req, actor, {
      action: 'bulk-delete',
      targetType: collection,
      targetId: `${summary.done} of ${summary.requested}`,
      details: { collection, ...summary, ids },
      meta: { collection, bulk: true },
    });
    return res.json({ results, summary });
  });

  app.post('/api/forms/:collection/bulk-decision', requireAuth, requireClaims, limiter, async (req, res) => {
    const request = readRequest(req, res);
    if (!request) return undefined;
    const { collection, ids } = request;
    if (!bulkPermissions(req.user, collection).decision) {
      return res.status(403).json({ error: 'You cannot change the status of these records' });
    }

    const actor = await actorOf(req);
    const built = buildDecision({ status: req.body?.status, reason: req.body?.reason, actor });
    if (!built.ok) return res.status(400).json({ error: built.error });
    const { decision } = built;

    const results = await runEach(ids, async (id) => {
      let before;
      try {
        ({ before } = await saveDecision({ admin, db }, collection, id, decision, actor));
      } catch (error) {
        if (error.code === 'NOT_FOUND') throw publicError('Not found. It may have been deleted.');
        throw error;
      }
      await logEntry(req, actor, {
        action: 'status-update',
        targetType: collection,
        targetId: id,
        details: { from: { status: before.status || 'pending' }, to: { status: decision.status }, withReason: Boolean(decision.reason), bulk: true },
        meta: { collection, documentId: id, bulk: true },
      });

      // The customer is told about an approval or rejection, as after a single decision
      // (POST /send-claim-approval-email). A failed email never undoes the saved status.
      if (decision.status !== 'approved' && decision.status !== 'rejected') return { emailSent: null };
      const { email, name } = recipientOf(before);
      if (!email || !sendEmail) return { emailSent: false };
      try {
        const mail = decisionEmail({ collection, decision: decision.status, name, reason: decision.reason, formType: before.formType, siteUrl: process.env.FRONTEND_URL });
        await sendEmail(email, mail.subject, mail);
        return { emailSent: true };
      } catch (error) {
        console.error('Bulk decision email not sent:', error.message);
        return { emailSent: false };
      }
    });

    const summary = summarise(results);
    await logEntry(req, actor, {
      action: 'bulk-decision',
      targetType: collection,
      targetId: `${summary.done} of ${summary.requested}`,
      details: { collection, status: decision.status, withReason: Boolean(decision.reason), ...summary, ids },
      meta: { collection, bulk: true },
    });
    return res.json({ results, summary });
  });
}

module.exports = register;
