'use strict';

module.exports = function register(app, ctx) {
  const {
    logAdminAction,
    logDocumentUpload,
    logFormSubmission,
    logFormView,
    requireAuth,
    requireClaims,
  } = ctx;

// ============= AUDIT LOGGING API =============
//
// Audit entries are compliance evidence, so they are written only for signed-in callers and the
// actor is always the authenticated user (audit S-11). Who did it (uid, role, email) and from
// where (req.ip, which honours `trust proxy`) are never taken from the request body or from a
// client-supplied X-Forwarded-For header. The body only describes what happened.

/** The actor of an audit entry: the authenticated caller, never the request body. */
function actor(req) {
  return {
    userId: req.user.uid,
    userRole: req.user.role,
    userEmail: req.user.email || null,
    ipAddress: req.ip || 'unknown',
  };
}

/**
 * Log form view event
 * POST /api/audit/form_view
 *
 * Body: formType, formVariant (required); deviceInfo, location (optional)
 */
app.post('/api/audit/form_view', requireAuth, async (req, res) => {
  try {
    const { formType, formVariant, deviceInfo, location } = req.body;
    await logFormView({ ...actor(req), formType, formVariant, deviceInfo, location });
    res.json({ success: true, message: 'Form view logged' });
  } catch (error) {
    console.error('❌ Failed to log form view:', error);
    res.status(500).json({ error: 'Failed to log form view' });
  }
});

/**
 * Log form submission event
 * POST /api/audit/form_submission
 *
 * Body: formType, formVariant, submissionId (required); formData (optional, masked), deviceInfo, location
 */
app.post('/api/audit/form_submission', requireAuth, async (req, res) => {
  try {
    const { formType, formVariant, submissionId, formData, deviceInfo, location } = req.body;
    await logFormSubmission({ ...actor(req), formType, formVariant, submissionId, deviceInfo, location, formData });
    res.json({ success: true, message: 'Form submission logged' });
  } catch (error) {
    console.error('❌ Failed to log form submission:', error);
    res.status(500).json({ error: 'Failed to log form submission' });
  }
});

/**
 * Log document upload event
 * POST /api/audit/document_upload
 *
 * Body: formType, documentType, fileName, fileSize (required); deviceInfo, location (optional)
 */
app.post('/api/audit/document_upload', requireAuth, async (req, res) => {
  try {
    const { formType, documentType, fileName, fileSize, deviceInfo, location } = req.body;
    await logDocumentUpload({ ...actor(req), formType, documentType, fileName, fileSize, deviceInfo, location });
    res.json({ success: true, message: 'Document upload logged' });
  } catch (error) {
    console.error('❌ Failed to log document upload:', error);
    res.status(500).json({ error: 'Failed to log document upload' });
  }
});

/**
 * Log admin action event (staff only)
 * POST /api/audit/admin_action
 *
 * Body: formType, submissionId, action (required); formVariant, changedFields, oldValues,
 * newValues (masked), deviceInfo, location (optional)
 */
app.post('/api/audit/admin_action', requireAuth, requireClaims, async (req, res) => {
  try {
    const {
      formType,
      formVariant,
      submissionId,
      action,
      changedFields,
      oldValues,
      newValues,
      deviceInfo,
      location
    } = req.body;
    const who = actor(req);

    await logAdminAction({
      adminUserId: who.userId,
      adminRole: who.userRole,
      adminEmail: who.userEmail,
      formType,
      formVariant,
      submissionId,
      action,
      changedFields,
      oldValues,
      newValues,
      ipAddress: who.ipAddress,
      deviceInfo,
      location
    });

    res.json({ success: true, message: 'Admin action logged' });
  } catch (error) {
    console.error('❌ Failed to log admin action:', error);
    res.status(500).json({ error: 'Failed to log admin action' });
  }
});

// Querying audit logs: GET /api/audit/logs and /api/audit/stats (audit.cjs, admin only).

// ============= END AUDIT LOGGING API =============
};
