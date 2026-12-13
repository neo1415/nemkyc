'use strict';

/**
 * Staff email endpoint: tells a customer that staff approved or rejected their KYC, CDD or
 * NFIU form (audit S-20). The recipient, name and form come from the stored submission, never
 * from the request; the decision must already be saved on it; nothing is attached.
 *
 * Removed (no caller in the app, and they sent client-supplied HTML and attachments to
 * client-chosen addresses): /send-to-admin-and-compliance, /send-to-admin-and-claims,
 * /send-to-user, /send-status-update-email. POST /api/update-claim-status was removed earlier
 * (S-07); claims move only through the lifecycle API in claims.cjs, which sends its own emails.
 */

const { staffCanAccessCollection, isComplianceCollection } = require('../lib/formAccess.cjs');
const { DECISIONS, recipientOf, rejectionReasonOf, decisionEmail } = require('../../server-utils/decisionEmail.cjs');

module.exports = function register(app, ctx) {
  const { db, rateLimit, requireAuth, requireClaims, sendEmail } = ctx;

  const staffEmailLimiter = rateLimit({
    name: 'staff-email',
    windowMs: 60 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many email requests. Please wait before trying again.' }
  });

  // Body: { collection, id, status }. The path keeps its old name so deployed clients still reach it.
  app.post('/send-claim-approval-email', requireAuth, requireClaims, staffEmailLimiter, async (req, res) => {
    const { collection, id, status } = req.body || {};
    if (typeof collection !== 'string' || typeof id !== 'string' || !id || !DECISIONS.has(status)) {
      return res.status(400).json({ error: 'Send collection, id and a status of approved or rejected' });
    }
    if (!isComplianceCollection(collection)) {
      return res.status(400).json({ error: 'Only KYC, CDD and NFIU forms are approved here; claims use the claim steps' });
    }
    if (!staffCanAccessCollection(req.user, collection)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    try {
      const snap = await db.collection(collection).doc(id).get();
      if (!snap.exists) return res.status(404).json({ error: 'Submission not found' });
      const data = snap.data();
      if (data.status !== status) {
        return res.status(409).json({ error: `Save the ${status} status first; this submission is "${data.status || 'pending'}"` });
      }
      const { email, name } = recipientOf(data);
      if (!email) return res.status(422).json({ error: 'This submission has no email address to write to' });

      // A rejection carries the reason staff gave, as stored with the decision (decisions.cjs).
      const reason = status === 'rejected' ? rejectionReasonOf(data) : null;
      if (status === 'rejected' && !reason) {
        return res.status(409).json({ error: 'Save the rejection with its reason first' });
      }
      const mail = decisionEmail({ collection, decision: status, name, reason, formType: data.formType, siteUrl: process.env.FRONTEND_URL });
      await sendEmail(email, mail.subject, mail);
      res.status(200).json({ message: 'Email sent', status });
    } catch (error) {
      console.error('Error sending decision email:', error);
      res.status(500).json({ error: 'The email was not sent' });
    }
  });
};
