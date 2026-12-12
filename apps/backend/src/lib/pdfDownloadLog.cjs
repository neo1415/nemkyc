'use strict';

/**
 * POST /api/pdf/download: records that someone downloaded a submission as a PDF (the PDF itself
 * is drawn in the browser).
 *
 * - Staff (claims, compliance, admin, super admin) are logged as before.
 * - A customer may log a download of their own submission only: the server loads it and checks
 *   ownership with `customerOwnsSubmission`. Anyone else gets 403, a missing submission 404.
 * - The downloader is always `req.user.uid`; any uid in the body is ignored.
 *
 * Body: { collection, id, formType?, fileName? }. Older clients sent the whole submission as
 * `formData`; its `collection` and `id` are read from there when the top-level ones are missing.
 */
const { ROLE_SETS } = require('../middleware/roleSets.cjs');
const { customerOwnsSubmission, staffCanAccessCollection } = require('./formAccess.cjs');

const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function createPdfDownloadHandler({ db, logAction, getUserDetailsForLogging, getLocationFromIP, validateCollectionName }) {
  return async function pdfDownloadHandler(req, res) {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const legacy = body.formData && typeof body.formData === 'object' ? body.formData : {};
      const collection = typeof body.collection === 'string' ? body.collection : legacy.collection;
      const id = typeof body.id === 'string' ? body.id : legacy.id;
      const formType = typeof body.formType === 'string' ? body.formType.slice(0, 200) : null;
      const fileName = typeof body.fileName === 'string' ? body.fileName.slice(0, 300) : null;

      const isStaff = ROLE_SETS.claims.includes(req.user?.role);
      let submission = null;
      let validTarget = false;
      if (typeof collection === 'string' && typeof id === 'string' && ID_PATTERN.test(id)) {
        try {
          validateCollectionName(collection);
          validTarget = true;
        } catch {
          validTarget = false;
        }
      }
      // Staff outside their scope are logged without reading the record.
      if (validTarget && (!isStaff || staffCanAccessCollection(req.user, collection))) {
        const snap = await db.collection(collection).doc(id).get();
        submission = snap.exists ? snap.data() : null;
      }

      if (!isStaff) {
        if (!validTarget) return res.status(400).json({ error: 'Send the collection and id of the submission' });
        if (!submission) return res.status(404).json({ error: 'Submission not found' });
        if (!customerOwnsSubmission(req.user, submission)) {
          return res.status(403).json({ error: 'You do not have access to this submission' });
        }
      }

      const downloaderUid = req.user.uid;
      const downloaderDetails = await getUserDetailsForLogging(downloaderUid);
      const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
      await logAction({
        action: 'download',
        actorUid: downloaderUid,
        actorDisplayName: downloaderDetails.displayName,
        actorEmail: downloaderDetails.email,
        actorRole: downloaderDetails.role,
        targetType: 'pdf',
        targetId: validTarget ? id : 'unknown',
        details: {
          downloadType: 'pdf-form',
          formType: formType || submission?.formType || null,
          fileName,
          collection: validTarget ? collection : null,
          formSubmitterEmail: submission ? (submission.submittedBy || submission.email || null) : null,
        },
        ipMasked: req.ipData?.masked,
        ipHash: req.ipData?.hash,
        rawIP: req.ipData?.raw,
        location,
        userAgent: req.headers['user-agent'] || 'Unknown',
        meta: {
          formId: validTarget ? id : null,
          timestamp: new Date().toISOString(),
          downloadContext: isStaff ? 'admin-panel' : 'customer-dashboard',
        },
      });

      res.status(200).json({ message: 'PDF download logged successfully', allowDownload: true });
    } catch (error) {
      console.error('Error logging PDF download:', error);
      res.status(500).json({ error: 'Failed to log PDF download' });
    }
  };
}

module.exports = { createPdfDownloadHandler };
