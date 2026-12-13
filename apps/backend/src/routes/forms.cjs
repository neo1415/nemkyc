'use strict';

// Node's crypto module: the `crypto` global is WebCrypto and has no randomBytes/createHash.
const crypto = require('crypto');
const { sharedCounters } = require('../../server-utils/sharedRateLimit.cjs');
const {
  generateAccountLinkEmail,
  submissionConfirmationEmail,
  staffSubmissionEmail,
  formStatusEmail,
} = require('../../server-utils/emailTemplates.cjs');
const { recipientOf, formLabel } = require('../../server-utils/decisionEmail.cjs');
const { verifiedFileType } = require('../../server-utils/fileSignature.cjs');
const { createIdentityCache } = require('../lib/identityCache.cjs');
const { checkSubmissionIdentity, withServerIdentityDecision } = require('../lib/submissionIdentity.cjs');
const { guestOwnerFields } = require('../lib/guestSubmissions.cjs');
const { formNameOf, recipientNameOf } = require('../../server-utils/submissionNames.cjs');
const { linkGuestUsage } = require('../../server-utils/usageAttribution.cjs');
const { checkDecisionReason } = require('../lib/decisionReason.cjs');
const { withoutOptedOut } = require('../../server-utils/staffNotificationPrefs.cjs');
const claimEvidence = require('../../server-utils/claimEvidence.cjs');
const submissionProtection = require('../../server-utils/submissionProtection.cjs');

/**
 * Customer form submissions and staff form data access. Extracted verbatim from server.js.
 *
 * Two registration points, because Express registration order is behaviour (checked against
 * scripts/route-table.baseline.jsonl) and the auth + verification routes sit between them:
 *   register(app, ctx)   retired /submit-* routes,
 *                        public upload, /api/submit-form (guests included) and the optional
 *                        "create an account" link for guests
 *   dataRoutes(app, ctx) form listing/detail/document download, status update (with the claim
 *                        lifecycle and events modules registered in their original positions),
 *                        multi-collection listing, deletion and PDF download logging
 */

const { isCmsSubmissionCollection } = require('../../server-utils/cmsSubmissions.cjs');

/** Storage folders customers upload into (and the only ones a customer may download from). */
function customerUploadRoots(getAllClaimCollections) {
  return new Set([
    'individual-kyc', 'corporate-kyc',
    'individual-cdd', 'corporate-cdd', 'naicom-corporate-cdd',
    'partners-cdd', 'naicom-partners-cdd', 'agents-cdd', 'brokers-cdd',
    'individual-nfiu', 'corporate-nfiu',
    'combined-gpa-employers-liability-claims', 'motor-claims', 'burglary-claims',
    'fire-special-perils-claims', 'all-risk-claims', 'goods-in-transit-claims',
    'money-insurance-claims', 'employers-liability-claims', 'public-liability-claims',
    'professional-indemnity-claims', 'fidelity-guarantee-claims', 'contractors-claims',
    'group-personal-accident-claims', 'rent-assurance-claims',
    // Stand-alone Form CMS forms (for example ones imported from a document).
    'cms-forms',
    // Keep uploads aligned with the canonical claims registry so new and existing
    // Smart, Home, and agricultural claim forms cannot fail at the upload boundary.
    ...getAllClaimCollections()
  ]);
}

module.exports = function register(app, ctx) {
  const {
    admin,
    bucket,
    buildAdminSubmissionDeepLink,
    buildCustomerDashboardLink,
    claimLifecycle,
    db,
    generateResetPasswordLinkEmail,
    generateTicketId,
    getAllAdminEmails,
    getAllClaimCollections,
    getCustomerFormConfig,
    getEmailsByRoles,
    getClaimStaffEmails,
    normalizeNotificationEmails,
    getLocationFromIP,
    getUserDetailsForLogging,
    guestAccountLimiter,
    guestProvisionLimiter,
    forgotPasswordLimiter,
    guestSubmissions,
    isClaimFormType,
    logAction,
    logAuditSecurityEvent,
    logger,
    publicFormSubmissionLimiter,
    publicUploadLimiter,
    requireAuth,
    requireAuthOrGuest,
    guestProtection,
    requireCompliance,
    requireSuperAdmin,
    resolveClaimFormConfig,
    resolveClaimNotificationEmails,
    sanitizeHtmlFields,
    sendEmail,
    upload,
    uuidv4,
    validateCollectionName,
    validateFormSubmission,
  } = ctx;
  const identityCache = createIdentityCache(ctx);

// Legacy getFormData function - kept for backward compatibility
async function getFormData(req, res, collectionName){
  const dataRef = db.collection(collectionName);
  const q = dataRef.orderBy('timestamp', 'desc');
  const snapshot = await q.get();

  const data = snapshot.docs.map((doc) => {
    return {
      id: doc.id,
      ...doc.data(),
    };
  });

  res.json(data);
}

// ✅ NEW: Form viewing with EVENT LOGGING
// ✅ PROTECTED: Requires authentication, users can view their own or admins can view all
// NOTE: GET /api/forms/:collection/:id is defined once, further below, with an ownership check.

// Retired submission routes. Old browser tabs may still post here, so they get a
// 410 that tells the person to refresh, not a bare 404.
const rejectDeprecatedSubmissionRoute = (_req, res) => res.status(410).json({
  error: 'This submission endpoint has been retired',
  message: 'Please refresh the application and submit the form again.'
});

for (const retiredPath of [
  '/submit-kyc-individual', '/submit-kyc-corporate',
  '/submit-cdd-individual', '/submit-cdd-corporate', '/submit-cdd-agents', '/submit-cdd-brokers', '/submit-cdd-partners',
  '/submit-claim-motor', '/submit-claim-fire', '/submit-claim-burglary', '/submit-claim-all-risk',
]) {
  app.post(retiredPath, rejectDeprecatedSubmissionRoute);
}

// ============= FORM SUBMISSION BACKEND ENDPOINTS =============

/**
 * Firebase "set your password" link. `newAccount` makes the page also ask for the date of birth
 * (accountSetup=1) and continue to the dashboard; otherwise it continues to the sign-in page.
 */
async function buildSetPasswordLink(email, { newAccount }) {
  const frontendUrl = process.env.FRONTEND_URL || 'https://nemforms.com';
  return admin.auth().generatePasswordResetLink(email, {
    url: newAccount ? `${frontendUrl}/dashboard?accountSetup=1` : `${frontendUrl}/auth/signin`,
    handleCodeInApp: false
  });
}

const ALLOWED_PUBLIC_UPLOAD_ROOTS = customerUploadRoots(getAllClaimCollections);

// Optional account for a guest, asked for on the "form sent" screen. We email a one-time link to the
// address on their form; the account is made only when that link is opened, so nobody gets an
// account they did not ask for. The reply is the same whether or not anything was sent.
app.post('/api/public/guest-account', guestAccountLimiter, guestProtection.requireHumanCheck, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim().slice(0, 100);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  try {
    const token = await guestSubmissions.requestAccountLink({ email, name });
    if (token) {
      const frontendUrl = process.env.FRONTEND_URL || 'https://nemforms.com';
      const linkUrl = `${frontendUrl}/account/confirm?token=${encodeURIComponent(token)}`;
      await sendEmail(email, 'Create your NEM Forms account', generateAccountLinkEmail({ fullName: name, linkUrl }));
    }
    return res.json({ success: true, message: 'Check your email for a link to create your account.' });
  } catch (error) {
    console.error('Guest account link failed:', error.message);
    return res.status(503).json({ error: 'We could not send the link right now. Please try again later.' });
  }
});

// The person opened the emailed link. This is the only place a customer account is created for a
// guest, and the only place (besides a verified sign-in) their guest forms get an owner.
app.post('/api/public/guest-account/confirm', guestAccountLimiter, async (req, res) => {
  try {
    const result = await guestSubmissions.confirmAccountLink(req.body?.token);
    if (result.status === 'invalid') {
      return res.status(400).json({
        error: 'Link not valid',
        code: 'LINK_INVALID',
        message: 'This link has expired or was already used.'
      });
    }
    if (result.status === 'linked') return res.json({ next: 'sign-in' });

    const newAccount = result.status === 'created';
    if (newAccount) {
      await logAuditSecurityEvent({
        eventType: 'guest_account_created',
        severity: 'low',
        description: 'Customer account created from an emailed link the guest asked for',
        userId: result.uid,
        ipAddress: req.ip || 'unknown',
        metadata: { email: result.email }
      }).catch(() => {});
    }
    const setPasswordUrl = await buildSetPasswordLink(result.email, { newAccount });
    return res.json({ next: 'set-password', setPasswordUrl });
  } catch (error) {
    console.error('Guest account confirmation failed:', error.message);
    return res.status(503).json({ error: 'We could not set up your account right now. Please try again later.' });
  }
});

// Forgot password, sent from NEM's own mailbox. Firebase's built-in reset email comes from
// noreply@<project>.firebaseapp.com, which the nem-insurance.com mail filter can quarantine, and it
// leaves no trace here. Every request is logged; the reply is identical whether or not the account
// exists. A 503 tells the page to fall back to Firebase's own email.
app.post('/api/public/forgot-password', forgotPasswordLimiter, guestProtection.requireHumanCheck, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  const sent = { success: true, message: 'If an account exists for this email, a reset link is on its way.' };

  // At most a few reset emails an hour to one address, however many networks ask. Over it the
  // answer is the same as always and nothing is sent, so it reveals nothing about the account.
  const perAddressKey = `forgot-password:${crypto.createHash('sha256').update(email).digest('hex')}`;
  const { count: perAddress } = await sharedCounters.hit(perAddressKey, { windowMs: 60 * 60 * 1000 });
  if (perAddress > Number(process.env.FORGOT_PASSWORD_PER_EMAIL_HOURLY || 3)) {
    console.warn('Forgot password: hourly limit for one address reached; nothing sent');
    return res.json(sent);
  }

  let user;
  try {
    user = await admin.auth().getUserByEmail(email);
  } catch (error) {
    if (error.code === 'auth/user-not-found') {
      console.log('Forgot password requested for an email with no account');
      return res.json(sent);
    }
    console.error('Forgot password lookup failed:', error.message);
    return res.status(503).json({ error: 'Password reset is temporarily unavailable.' });
  }

  // Firebase keeps only the newest reset code for an account: once a link exists, a second email
  // (the page's Firebase fallback, or another request) makes it fail as "expired or already used".
  // A 503 (no link issued, or nothing delivered) lets the page fall back to Firebase's email; once a
  // link may have gone out, failures carry linkIssued so the page does not send a second email.
  let resetUrl;
  try {
    const frontendUrl = process.env.FRONTEND_URL || 'https://nemforms.com';
    resetUrl = await admin.auth().generatePasswordResetLink(email, {
      url: `${frontendUrl}/auth/signin`,
      handleCodeInApp: false
    });
  } catch (error) {
    console.error(`Forgot password link for ${email} could not be generated:`, error.message);
    return res.status(503).json({ error: 'Password reset is temporarily unavailable.' });
  }

  try {
    const result = await sendEmail(email, 'Reset your NEM Forms password', generateResetPasswordLinkEmail({ email, resetUrl }));
    if (result?.suppressed) {
      console.warn(`Forgot password email to ${email} was blocked by the email allow-list`);
      return res.status(503).json({ error: 'Password reset email is blocked on this server.' });
    }
  } catch (error) {
    // The email may still have been delivered (e.g. Resend accepted it before a timeout).
    console.error(`Forgot password email to ${email} failed:`, error.message);
    return res.status(502).json({ error: 'We could not send the reset email. Please try again in a minute.', linkIssued: true });
  }

  console.log(`📧 Forgot password email sent to ${email}`);
  logAuditSecurityEvent({
    eventType: 'password_reset_requested',
    severity: 'low',
    description: 'Forgot-password email sent from the NEM mailbox',
    userId: user.uid,
    ipAddress: req.ip || 'unknown',
    metadata: { email }
  }).catch(() => {});
  return res.json(sent);
});

// Upload customer documents through the backend so Firebase Storage can deny
// anonymous writes. Return an internal gs:// reference instead of issuing a
// permanent bearer download token.
app.post('/api/public/upload', publicUploadLimiter, guestProtection.requireHumanCheck, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'A document is required' });
    }

    const requestedPath = String(req.body?.path || '');
    const root = requestedPath.split('/')[0].trim().toLowerCase();
    if (!ALLOWED_PUBLIC_UPLOAD_ROOTS.has(root)) {
      return res.status(400).json({ error: 'Unsupported document category' });
    }

    // Trust the file's first bytes, not the type the browser declared (audit S-22).
    const contentType = verifiedFileType(req.file.buffer, req.file.mimetype);
    if (!contentType) {
      return res.status(400).json({ error: 'This file does not look like a PDF, Word document or image. Please choose another file.' });
    }

    const safeName = String(req.file.originalname || 'document')
      .normalize('NFKC')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(-120);
    const objectName = `${root}/${uuidv4()}/${Date.now()}_${safeName}`;
    const object = bucket.file(objectName);

    await object.save(req.file.buffer, {
      resumable: false,
      validation: 'crc32c',
      metadata: {
        contentType,
        cacheControl: 'private, max-age=0, no-store'
      }
    });

    return res.status(201).json({ url: `gs://${bucket.name}/${objectName}` });
  } catch (error) {
    console.error('Public document upload failed:', error);
    return res.status(500).json({
      error: 'Document upload failed',
      message: 'We could not upload this document. Please check the file and try again.'
    });
  }
});

// Centralized form submission endpoint with event logging
// Public for the customer-facing KYC/CDD forms; all other forms still require authentication.
// ✅ VALIDATED: Input validation applied
app.post('/api/submit-form', publicFormSubmissionLimiter, guestProvisionLimiter, requireAuthOrGuest, guestProtection.requireHumanCheck, validateFormSubmission, sanitizeHtmlFields, async (req, res) => {
  const requestId = req.headers['x-request-id'] || uuidv4();
  console.log('Form submission received:', {
    requestId,
    formType: req.body?.formType,
    authenticated: Boolean(req.user)
  });
  
  try {
    const { formData, formType, userEmail } = req.body;

    // A guest never gets an account here and is never refused because one exists (audit L-01).
    // Their record is stored without an owner until the email is proven (src/lib/guestSubmissions.cjs).
    const guest = !req.user && req.body.guest ? req.body.guest : null;
    const guestOwner = guest ? guestOwnerFields(guest) : null;

    const userUid = req.user?.uid || null;
    
    console.log('📝 Form submission received:', { formType, userUid, userEmail });
    
    if (!formData || !formType) {
      return res.status(400).json({ error: 'Missing formData or formType' });
    }

    // Forms drawn from the Form CMS (the Smart claims): every question the customer page marks
    // required must be answered, judged by the schema that page shows (formCms.cjs). Presence
    // only; if the check itself can't run, the submission goes through as before.
    if (ctx.formCms && typeof ctx.formCms.missingRequired === 'function') {
      let check = null;
      try {
        check = await ctx.formCms.missingRequired(formType, formData);
      } catch (e) {
        console.warn('Form CMS required-answer check skipped:', e && e.message);
      }
      if (check && check.missing.length) {
        return res.status(422).json({
          error: 'Some required answers are missing',
          message: `Please answer: ${check.missing.map(m => m.label).join(', ')}. If you can't see these questions, the form was updated while you were filling it in: reload the page and your answers will still be there.`,
          missing: check.missing.map(m => m.path),
        });
      }
    }

    // Get user details for logging if UID provided
    let userDetails = { displayName: null, email: null, role: null };
    if (userUid) {
      userDetails = await getUserDetailsForLogging(userUid);
    }

    // Determine Firestore collection based on form type
    const collectionName = getFirestoreCollection(formType);
    console.log('📂 Using collection:', collectionName);
    console.log('💾 ABOUT TO SAVE TO FIRESTORE COLLECTION:', collectionName);

    // Generate unique ticket ID for this submission
    const ticketIdResult = await generateTicketId(formType);
    const ticketId = ticketIdResult.ticketId;
    console.log('🎫 Generated ticket ID:', ticketId);

    // Get the submitter's email (prioritize userEmail, then userDetails, then formData)
    // Normalize to lowercase for consistent querying
    const rawEmail = req.user?.email || userDetails.email || guestOwner?.guestEmail || userEmail || formData?.email || formData?.emailAddress;
    const submitterEmail = rawEmail ? rawEmail.toLowerCase().trim() : null;
    // Staff see the name on the form; the confirmation greets the account or guest it goes to (L-14).
    // getUserDetailsForLogging falls back to the email prefix or 'Unknown', which is not a name.
    const accountName = [undefined, null, 'Unknown', submitterEmail?.split('@')[0]].includes(userDetails.displayName)
      ? '' : userDetails.displayName;
    const submitterName = formNameOf(formData) || accountName || guestOwner?.guestName || 'Valued Customer';
    const recipientName = recipientNameOf({ accountName, guestName: guestOwner?.guestName, formData });

    // Audit S-08: the server decides "verified". Whatever the browser claimed is dropped, and the
    // submitted details are compared with the registry result held for this NIN / RC number.
    const identityCheck = await checkSubmissionIdentity({
      formType,
      formData,
      findRegistryRecord: async (kind, number) => (await identityCache.find(kind, number))?.verificationData || null,
    });
    // `claim` is the staff workflow block; only the server writes it (claim forms, below).
    // `evidenceFiles` (claim photos and videos) is rebuilt from the uploaded objects themselves.
    const { claim: _clientClaim, evidenceFiles: clientEvidence, ...answers } = withServerIdentityDecision(formData, identityCheck);
    const isClaimSubmission = isClaimFormType(formType, collectionName);
    let evidenceFiles = [];
    if (isClaimSubmission && clientEvidence !== undefined && clientEvidence !== null) {
      try {
        evidenceFiles = await claimEvidence.resolveEvidenceList(clientEvidence, {
          bucket: bucket,
          max: claimEvidence.EVIDENCE_MAX_PER_SUBMISSION,
          addedBy: 'customer',
        });
      } catch (error) {
        if (!error.userMessage) throw error;
        return res.status(400).json({ error: 'Photos and videos not accepted', message: error.userMessage });
      }
    }

    // Identity and bank numbers are encrypted before anything is stored (submissionProtection.cjs):
    // each one stays at its key as a mask, the real values go in `protectedAnswers`, bound to this
    // collection and document. The identity check above has already used the plain values.
    const docRef = db.collection(collectionName).doc();
    const storedAnswers = submissionProtection.protectionEnabled()
      ? await submissionProtection.protectRecord(answers, { collection: collectionName, docId: docRef.id, keyService: ctx.submissionKeys })
      : answers;

    // Add metadata to form data
    const submissionData = {
      ...storedAnswers,
      ticketId: ticketId,
      formType: formType,
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
      createdAt: admin.firestore.FieldValue.serverTimestamp(), // one date format: Timestamp (L-07)
      submittedAt: admin.firestore.FieldValue.serverTimestamp(),
      submittedBy: submitterEmail,
      userUid,
      submittedByUid: userUid,
      status: 'pending',
      // Forms show today's date beside the signature but never sent it, so the admin "Signature
      // Date" was always empty (L-14). The day it was signed is the day it was submitted.
      ...(answers.signature && !answers.signatureDate ? { signatureDate: admin.firestore.FieldValue.serverTimestamp() } : {}),
      ...(guestOwner || {}),
      ...(isClaimSubmission ? { claim: claimLifecycle.initialClaimBlock() } : {}),
      ...(evidenceFiles.length ? { evidenceFiles: evidenceFiles.map((f) => ({ ...f, byUid: userUid })) } : {})
    };

    // Submit atomically with an idempotency record so retries cannot create duplicates.
    const rawIdempotencyKey = req.body.idempotencyKey || req.headers['x-idempotency-key'] || requestId;
    const idempotencyHash = crypto
      .createHash('sha256')
      .update(`${formType}:${rawIdempotencyKey}`)
      .digest('hex');
    const idempotencyRef = db.collection('form-submission-idempotency').doc(idempotencyHash);
    let duplicateSubmission = null;

    await db.runTransaction(async transaction => {
      const existingSubmission = await transaction.get(idempotencyRef);
      if (existingSubmission.exists) {
        duplicateSubmission = existingSubmission.data();
        return;
      }

      transaction.set(docRef, {
        ...submissionData,
        idempotencyKeyHash: idempotencyHash
      });
      transaction.set(idempotencyRef, {
        documentId: docRef.id,
        collectionName,
        ticketId,
        formType,
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
      if (guest) {
        transaction.set(guestSubmissions.indexRef(collectionName, docRef.id),
          guestSubmissions.indexEntry(guest, collectionName, docRef.id));
      }
    });

    if (duplicateSubmission) {
      console.log('Duplicate form submission safely ignored:', { requestId, formType });
      return res.status(200).json({
        success: true,
        duplicate: true,
        message: 'This form was already submitted successfully.',
        documentId: duplicateSubmission.documentId,
        ticketId: duplicateSubmission.ticketId,
        collectionName: duplicateSubmission.collectionName,
        requestId
      });
    }

    console.log('✅ Document written with ID:', docRef.id);
    console.log('✅ SAVED TO COLLECTION:', collectionName);

    // 📝 LOG THE FORM SUBMISSION EVENT
    // Confirm the durable Firestore write immediately. Notification delivery must not
    // keep the customer waiting or make a successful submission appear to fail.
    res.status(201).json({
      success: true,
      message: 'Form submitted successfully',
      documentId: docRef.id,
      ticketId: ticketId,
      collectionName: collectionName,
      requestId
    });

    // Paid lookups this browser made while filling the form (NIN/CAC checks, document reads) now
    // get a name: the guest's typed name, email and company, or the account if signed in
    // (server-utils/usageAttribution.cjs). Never blocks or fails the submission.
    const guestSessionId = guestProtection.guestSessionIdOf ? guestProtection.guestSessionIdOf(req) : null;
    if (guestSessionId) {
      await linkGuestUsage(db, {
        guestSessionId,
        uid: userUid,
        userName: accountName || null,
        userEmail: req.user?.email || null,
        subject: {
          subjectName: formNameOf(formData) || guestOwner?.guestName || null,
          subjectEmail: guestOwner?.guestEmail || submitterEmail,
          subjectCompany: formData?.insured || formData?.companyName || null,
        },
      });
    }

    // Audit enrichment is non-critical. A geolocation or logging outage must never
    // turn a durable Firestore write into a customer-visible submission failure.
    let location = null;
    try {
      location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
      await logAction({
        action: 'submit',
        actorUid: userUid || 'anonymous',
        actorDisplayName: userDetails.displayName || formData?.name || formData?.companyName,
        actorEmail: userDetails.email || userEmail || formData?.email || formData?.emailAddress,
        actorRole: userDetails.role,
        targetType: collectionName.replace(/s$/, ''),
        targetId: docRef.id,
        details: {
          formType,
          ticketId,
          status: 'pending',
          submitterName: formNameOf(formData) || 'Unknown',
          submitterEmail: formData?.email || formData?.emailAddress || userEmail || 'Unknown'
        },
        ipMasked: req.ipData?.masked,
        ipHash: req.ipData?.hash,
        rawIP: req.ipData?.raw,
        location,
        userAgent: req.headers['user-agent'] || 'Unknown',
        meta: { formType, ticketId, collectionName, submissionId: docRef.id }
      });
    } catch (auditError) {
      console.error('Post-submission audit logging failed:', {
        requestId,
        message: auditError.message
      });
    }

    // Send email notifications after the response has been committed.
    try {
      const finalSubmissionData = { ...submissionData, documentId: docRef.id, collectionName };
      
      // Send user confirmation email with ticket ID
      if (submitterEmail) {
        const confirmation = submissionConfirmationEmail({
          formType,
          ticketId,
          name: recipientName,
          trackUrl: buildCustomerDashboardLink(process.env.FRONTEND_URL || 'https://nemforms.com'),
        });
        await sendEmail(submitterEmail, confirmation.subject, confirmation);
        console.log('📧 User confirmation email sent to:', submitterEmail);
      }

      const claimRouting = resolveClaimFormConfig(formType, collectionName);
      const isClaimsForm = isClaimFormType(formType, collectionName);

      // Claims: the unit's shared mailbox plus every account whose role/assignment covers this
      // collection (admins, super admins, assigned claims officers). Compliance: role-based.
      // Staff who turned this email off on their settings page are left out; the unit's shared
      // mailbox is not a person and always gets it (server-utils/staffNotificationPrefs.cjs).
      const preference = isClaimsForm ? 'newClaim' : 'newComplianceSubmission';
      let notificationEmails = [];
      if (isClaimsForm) {
        const unitMailbox = claimRouting ? normalizeNotificationEmails([claimRouting.unitRecipientEmail]) : [];
        const staff = await withoutOptedOut(db, await getClaimStaffEmails(collectionName), preference);
        notificationEmails = normalizeNotificationEmails([...unitMailbox, ...staff]);
      }
      if (notificationEmails.length === 0) {
        const adminRoles = isClaimsForm ? ['claims'] : ['compliance'];
        notificationEmails = await withoutOptedOut(db, await getEmailsByRoles(adminRoles), preference);
      }

      if (notificationEmails.length > 0) {
        const staffAlert = staffSubmissionEmail({
          formType,
          ticketId,
          submitterName,
          submitterEmail,
          phone: formData?.phone || formData?.phoneNumber || '',
          documentId: docRef.id,
          reviewUrl: buildAdminSubmissionDeepLink(collectionName, docRef.id, process.env.FRONTEND_URL || 'https://nemforms.com'),
        });
        await sendEmail(notificationEmails, staffAlert.subject, staffAlert);
        console.log('📧 Staff notification email sent to:', notificationEmails);
      } else {
        console.warn('⚠️ No notification recipients found for submission:', { formType, collectionName });
      }

      // 📝 LOG EMAIL NOTIFICATIONS
      await logAction({
        action: 'email-sent',
        actorUid: 'system',
        actorDisplayName: 'System',
        actorEmail: 'system@nem-insurance.com',
        actorRole: 'system',
        targetType: 'email',
        targetId: (submitterEmail || 'unknown') + ',' + notificationEmails.join(','),
        details: {
          emailType: 'submission-notification',
          formType: formType,
          ticketId: ticketId,
          userEmail: submitterEmail,
          adminEmails: notificationEmails,
          claimRouting: claimRouting ? {
            policyRisk: claimRouting.policyRisk,
            unitRecipientEmail: claimRouting.unitRecipientEmail,
            unitAdminEmail: claimRouting.unitAdminEmail
          } : null
        },
        ipMasked: req.ipData?.masked,
        ipHash: req.ipData?.hash,
        rawIP: req.ipData?.raw,
        location: location,
        userAgent: req.headers['user-agent'] || 'Unknown',
        meta: {
          relatedSubmission: docRef.id,
          ticketId: ticketId,
          emailCount: notificationEmails.length + 1
        }
      });

    } catch (emailError) {
      console.error('Email notification error:', emailError);
      // Don't fail submission if email fails
    }

  } catch (error) {
    console.error('Form submission error:', { requestId, message: error.message, code: error.code });
    if (res.headersSent) {
      return;
    }
    res.status(500).json({
      error: 'Form submission failed',
      message: 'We could not submit your form right now. Your information is still available on this page; please wait a moment and try again.',
      requestId
    });
  }
});

// Helper function to determine Firestore collection based on form type
const getFirestoreCollection = (formType) => {
  const formTypeLower = formType.toLowerCase();
  console.log('🔍 getFirestoreCollection called with formType:', formType);
  console.log('🔍 formTypeLower:', formTypeLower);
  
  const claimFormConfig = resolveClaimFormConfig(formType);
  const customerFormConfig = getCustomerFormConfig(formType);
  let collection = claimFormConfig?.collection || customerFormConfig?.collection;
  
  if (claimFormConfig) {
    console.log('Matched claim form routing:', claimFormConfig);
  } else if (customerFormConfig?.collection) {
    console.log('Matched customer form routing:', customerFormConfig);
  } else if (!collection && formTypeLower.includes('combined')) collection = 'combined-gpa-employers-liability-claims';
  else if (!collection && formTypeLower.includes('motor') && !formTypeLower.includes('smart')) collection = 'motor-claims';
  else if (!collection && formTypeLower.includes('burglary')) collection = 'burglary-claims';
  else if (!collection && formTypeLower.includes('fire')) collection = 'fire-special-perils-claims';
  else if (!collection && (formTypeLower.includes('allrisk') || formTypeLower.includes('all risk'))) collection = 'all-risk-claims';
  else if (!collection && formTypeLower.includes('goods')) collection = 'goods-in-transit-claims';
  else if (!collection && formTypeLower.includes('money')) collection = 'money-insurance-claims';
  else if (!collection && formTypeLower.includes('employers')) collection = 'employers-liability-claims';
  else if (!collection && formTypeLower.includes('public')) collection = 'public-liability-claims';
  else if (!collection && formTypeLower.includes('professional')) collection = 'professional-indemnity-claims';
  else if (!collection && formTypeLower.includes('fidelity')) collection = 'fidelity-guarantee-claims';
  else if (!collection && formTypeLower.includes('contractors')) collection = 'contractors-claims';
  else if (!collection && formTypeLower.includes('group')) collection = 'group-personal-accident-claims';
  else if (!collection && formTypeLower.includes('rent')) collection = 'rent-assurance-claims';
  
  // NEM Smart Protection Claims
  else if (!collection && formTypeLower.includes('smart motorist protection')) collection = 'smart-motorist-protection-claims';
  else if (!collection && formTypeLower.includes('smart students protection')) collection = 'smart-students-protection-claims';
  else if (!collection && formTypeLower.includes('smart traveller protection')) collection = 'smart-traveller-protection-claims';
  else if (!collection && formTypeLower.includes('smart artisan protection')) collection = 'smart-artisan-protection-claims';
  else if (!collection && formTypeLower.includes('smart generation z protection')) collection = 'smart-generation-z-protection-claims';
  else if (!collection && formTypeLower.includes('nem home protection')) collection = 'nem-home-protection-claims';
  
  // NEM Agricultural Claims
  else if (!collection && formTypeLower.includes('livestock')) collection = 'livestock-claims';
  else if (!collection && (formTypeLower.includes('poultry') || formTypeLower === 'poultry claim')) collection = 'poultry-claims';
  else if (!collection && (formTypeLower.includes('fishery') || formTypeLower.includes('fish farm') || formTypeLower === 'fishery fish farm')) collection = 'fishery-fish-farm-claims';
  else if (!collection && formTypeLower.includes('farm') && (formTypeLower.includes('property') || formTypeLower.includes('produce'))) collection = 'farm-property-produce-claims';
  else if (!collection && formTypeLower.includes('yield index')) collection = 'yield-index-claims';
  else if (!collection && (formTypeLower.includes('multi-perils crop') || formTypeLower.includes('multi perils crop'))) collection = 'multi-perils-crop-claims';
  
  // KYC forms
  else if (formTypeLower.includes('individual') && formTypeLower.includes('kyc')) {
    console.log('✅ Matched: Individual KYC -> Individual-kyc-form');
    collection = 'Individual-kyc-form';
  }
  else if (formTypeLower.includes('corporate') && formTypeLower.includes('kyc')) {
    console.log('✅ Matched: Corporate KYC -> corporate-kyc-form');
    collection = 'corporate-kyc-form';
  }
  
  // NFIU forms
  else if (formTypeLower.includes('individual') && formTypeLower.includes('nfiu')) {
    console.log('✅ Matched: Individual NFIU -> individual-nfiu-form');
    collection = 'individual-nfiu-form';
  }
  else if (formTypeLower.includes('corporate') && formTypeLower.includes('nfiu')) {
    console.log('✅ Matched: Corporate NFIU -> corporate-nfiu-form');
    collection = 'corporate-nfiu-form';
  }
  
  // CDD forms
  else if (formTypeLower.includes('individual') && formTypeLower.includes('cdd')) {
    console.log('✅ Matched: Individual CDD -> individual-kyc');
    collection = 'individual-kyc';
  }
  else if (formTypeLower.includes('corporate') && formTypeLower.includes('cdd')) {
    console.log('✅ Matched: Corporate CDD (or NAICOM Corporate CDD) -> corporate-kyc');
    collection = 'corporate-kyc';
  }
  else if (formTypeLower.includes('agents') && formTypeLower.includes('cdd')) collection = 'agentsCDD';
  else if (formTypeLower.includes('brokers') && formTypeLower.includes('cdd')) {
    console.log('✅ Matched: Brokers CDD -> brokers-kyc');
    collection = 'brokers-kyc';
  }
  else if (formTypeLower.includes('partners') && formTypeLower.includes('cdd')) collection = 'partnersCDD';
  
  else {
    console.log('⚠️ No match found, using default: formSubmissions');
    collection = 'formSubmissions';
  }
  
  // Validate against whitelist
  return validateCollectionName(collection);
};

};

module.exports.dataRoutes = function dataRoutes(app, ctx) {
  const {
    admin,
    db,
    getAllClaimCollections,
    getLocationFromIP,
    getStorage,
    getUserDetailsForLogging,
    logAction,
    requireAdmin,
    requireAuth,
    requireClaims,
    sanitizeHtmlFields,
    sendEmail,
    validateCollectionName,
    validateFormStatusUpdate,
  } = ctx;

// Role and claim-assignment scope for staff (audit S-06): claims officers see only their assigned
// claim collections, compliance only KYC/CDD/NFIU, admins everything.
const { staffCanAccessCollection, customerOwnsSubmission } = require('../lib/formAccess.cjs');
const { createPdfDownloadHandler } = require('../lib/pdfDownloadLog.cjs');
const denyCollection = (res) => res.status(403).json({ error: 'You do not have access to this form type' });
const { submissionKeys } = ctx;

/** Milliseconds of a record's submission date (Firestore Timestamp, Date, ISO or day-first text), 0 if none. */
function submittedMillis(record) {
  for (const value of [record.timestamp, record.submittedAt, record.createdAt]) {
    if (!value) continue;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value._seconds === 'number') return value._seconds * 1000;
    if (value instanceof Date) return value.getTime();
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

// ============= DATA RETRIEVAL BACKEND ENDPOINTS =============

// Get forms data with event logging
// ✅ PROTECTED: Requires claims, compliance, admin, or super admin role
app.get('/api/forms/:collection', requireAuth, requireClaims, async (req, res) => {
  try {
    const { collection } = req.params;
    const { page = 1, limit = 50 } = req.query;
    validateCollectionName(collection);
    if (!staffCanAccessCollection(req.user, collection)) return denyCollection(res);
    const viewerUid = req.user.uid;
    
    console.log(`📊 Forms data request for collection: ${collection}`);
    console.log('👤 Requested by:', req.user.email, 'Role:', req.user.role);
    
    // Get viewer details for logging
    const viewerDetails = await getUserDetailsForLogging(viewerUid);
    
    // Build query
    let query = db.collection(collection);
    
    // Apply pagination
    const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 50));
    const offset = (pageNum - 1) * limitNum;
    
    query = query.orderBy('timestamp', 'desc');
    
    if (offset > 0) {
      const offsetSnapshot = await query.limit(offset).get();
      if (!offsetSnapshot.empty) {
        const lastDoc = offsetSnapshot.docs[offsetSnapshot.docs.length - 1];
        query = query.startAfter(lastDoc);
      }
    }
    
    query = query.limit(limitNum);
    const snapshot = await query.get();
    
    // Lists carry masks only; full identity and bank numbers are decrypted only when one record is
    // opened (GET /api/forms/:collection/:id), which is audit-logged.
    const data = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...submissionProtection.maskForList(doc.data(), { collection }),
    }));

    // Total for pagination: a count() aggregate instead of downloading the collection (P-02).
    const totalCount = (await db.collection(collection).count().get()).data().count;

    // 📝 LOG THE DATA RETRIEVAL EVENT
    const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
    await logAction({
      action: 'view',
      actorUid: viewerUid,
      actorDisplayName: viewerDetails.displayName,
      actorEmail: viewerDetails.email,
      actorRole: viewerDetails.role,
      targetType: 'collection',
      targetId: collection,
      details: {
        viewType: 'table-data',
        recordCount: data.length,
        page: pageNum,
        limit: limitNum
      },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      location: location,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: {
        collection: collection,
        totalRecords: totalCount,
        paginationInfo: { page: pageNum, limit: limitNum, offset }
      }
    });

    res.json({
      data,
      pagination: {
        currentPage: pageNum,
        limit: limitNum,
        totalCount: totalCount,
        totalPages: Math.ceil(totalCount / limitNum)
      }
    });

  } catch (error) {
    console.error(`Error fetching forms data from ${req.params.collection}:`, error);
    res.status(500).json({ error: 'Failed to fetch forms data' });
  }
});

// Downloads may also come from the claim photos and videos folder (uploaded through its own route).
const ALLOWED_PUBLIC_UPLOAD_ROOTS = new Set([...customerUploadRoots(getAllClaimCollections), claimEvidence.EVIDENCE_ROOT]);

const resolveManagedStorageObject = (storedValue, expectedBucketName) => {
  const rawValue = typeof storedValue === 'string' ? storedValue : storedValue?.url;
  if (!rawValue || typeof rawValue !== 'string') return null;

  if (rawValue.startsWith('gs://')) {
    const withoutScheme = rawValue.slice(5);
    const slashIndex = withoutScheme.indexOf('/');
    if (slashIndex < 1) return null;
    const bucketName = withoutScheme.slice(0, slashIndex);
    return bucketName === expectedBucketName ? withoutScheme.slice(slashIndex + 1) : null;
  }

  try {
    const parsed = new URL(rawValue);
    if (parsed.hostname === 'firebasestorage.googleapis.com') {
      const match = parsed.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
      if (!match || decodeURIComponent(match[1]) !== expectedBucketName) return null;
      return decodeURIComponent(match[2]);
    }
    if (parsed.hostname === 'storage.googleapis.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.shift() !== expectedBucketName || parts.length === 0) return null;
      return decodeURIComponent(parts.join('/'));
    }
  } catch {
    return null;
  }

  return null;
};

// Download stored submission documents through the authenticated application.
// Raw Firebase token URLs are never opened in the browser or placed in its address bar.
app.get('/api/forms/:collection/:id/documents/:field', requireAuth, async (req, res) => {
  try {
    const { collection, id, field } = req.params;
    validateCollectionName(collection);
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(field)) {
      return res.status(400).json({ error: 'Invalid document field' });
    }

    // Staff outside their scope are treated like any other account: owners only.
    const staffAccess = staffCanAccessCollection(req.user, collection);

    const submission = await db.collection(collection).doc(id).get();
    if (!submission.exists) {
      return res.status(404).json({ error: 'Submission not found' });
    }

    const submissionData = submission.data();
    if (!staffAccess) {
      if (!customerOwnsSubmission(req.user, submissionData)) {
        return res.status(403).json({ error: 'You do not have access to this document' });
      }
    }

    // Form CMS records keep the customer's answers under `answers`.
    // A multi-file question stores a list; ?index= picks one file from it.
    let stored = submissionData[field] !== undefined ? submissionData[field] : (isCmsSubmissionCollection(collection) && submissionData.answers ? submissionData.answers[field] : undefined);
    if (Array.isArray(stored) && isCmsSubmissionCollection(collection)) {
      const index = Number.parseInt(String(req.query.index ?? '0'), 10);
      stored = Number.isInteger(index) && index >= 0 ? stored[index] : undefined;
    }
    return streamSubmissionObject(res, stored, staffAccess);
  } catch (error) {
    console.error('Secure document download failed:', error.message);
    if (!res.headersSent) res.status(500).json({ error: 'Document download failed' });
  }
});

// Streams one stored file to the browser. Customers may only fetch objects under the customer
// upload folders, because formData is stored as the customer sent it and could name any path.
async function streamSubmissionObject(res, storedValue, staffAccess) {
  const bucket = getStorage().bucket();
  const objectName = resolveManagedStorageObject(storedValue, bucket.name);
  if (!objectName || objectName.includes('\0')) {
    return res.status(404).json({ error: 'Document not found' });
  }
  const objectRoot = objectName.split('/')[0].trim().toLowerCase();
  if (!staffAccess && !ALLOWED_PUBLIC_UPLOAD_ROOTS.has(objectRoot)) {
    return res.status(404).json({ error: 'Document not found' });
  }

  const storageFile = bucket.file(objectName);
  const [exists] = await storageFile.exists();
  if (!exists) {
    return res.status(404).json({ error: 'Document not found' });
  }

  const [metadata] = await storageFile.getMetadata();
  const safeName = (objectName.split('/').pop() || 'document')
    .replace(/[\r\n"\\]/g, '_')
    .slice(0, 180);
  res.set({
    'Content-Type': metadata.contentType || 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${safeName}"`,
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff'
  });
  storageFile.createReadStream()
    .on('error', (error) => {
      console.error('Secure document stream failed:', error.message);
      if (!res.headersSent) res.status(500).json({ error: 'Document download failed' });
      else res.destroy(error);
    })
    .pipe(res);
}

// A document the customer sent after staff asked for it (claim.outstandingDocuments[].url), or
// the discharge voucher on an offer (claim.offers[].dvUrl, key "dv-<version>").
app.get('/api/forms/:collection/:id/claim-documents/:key', requireAuth, async (req, res) => {
  try {
    const { collection, id, key } = req.params;
    validateCollectionName(collection);
    if (!/^[A-Za-z0-9_.-]{1,120}$/.test(key)) {
      return res.status(400).json({ error: 'Invalid document key' });
    }
    const staffAccess = staffCanAccessCollection(req.user, collection);
    const submission = await db.collection(collection).doc(id).get();
    if (!submission.exists) {
      return res.status(404).json({ error: 'Submission not found' });
    }
    const submissionData = submission.data();
    if (!staffAccess && !customerOwnsSubmission(req.user, submissionData)) {
      return res.status(403).json({ error: 'You do not have access to this document' });
    }
    const block = submissionData.claim || {};
    let storedValue = null;
    const dvMatch = /^dv-(\d+)$/.exec(key);
    if (dvMatch) {
      const offer = (block.offers || []).find((o) => String(o.version) === dvMatch[1]);
      storedValue = offer?.dvUrl || null;
    } else if (claimEvidence.EVIDENCE_KEY.test(key)) {
      // A claim photo or video: the list is written by the server alone (claimEvidence.cjs).
      const list = Array.isArray(submissionData.evidenceFiles) ? submissionData.evidenceFiles : [];
      storedValue = list.find((f) => f.key === key)?.url || null;
    } else {
      storedValue = (block.outstandingDocuments || []).find((d) => d.key === key)?.url || null;
    }
    return streamSubmissionObject(res, storedValue, staffAccess);
  } catch (error) {
    console.error('Secure claim document download failed:', error.message);
    if (!res.headersSent) res.status(500).json({ error: 'Document download failed' });
  }
});

// Get specific form by ID with event logging
// ✅ PROTECTED: Requires authentication, users can view their own or admins can view all
app.get('/api/forms/:collection/:id', requireAuth, async (req, res) => {
  try {
    const { collection, id } = req.params;
    validateCollectionName(collection);
    const viewerUid = req.user.uid;
    
    console.log('👤 Form detail requested by:', req.user.email, 'Role:', req.user.role);
    
    // Get viewer details for logging
    const viewerDetails = await getUserDetailsForLogging(viewerUid);
    
    const doc = await db.collection(collection).doc(id).get();
    
    if (!doc.exists) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const data = {
      id: doc.id,
      ...doc.data()
    };

    if (!staffCanAccessCollection(req.user, collection)) {
      if (!customerOwnsSubmission(req.user, data)) {
        return res.status(403).json({ error: 'You do not have access to this submission' });
      }
    }

    // The one place full identity and bank numbers leave the server: staff allowed this form type,
    // or the customer who owns the record. The view is audit-logged below (key count, never values).
    const revealed = await submissionProtection.revealRecord(doc.data(), { collection, docId: id, keyService: submissionKeys });
    const record = { id: doc.id, ...revealed.record };

    // 📝 LOG THE DOCUMENT VIEW EVENT
    const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
    await logAction({
      action: 'view',
      actorUid: viewerUid,
      actorDisplayName: viewerDetails.displayName,
      actorEmail: viewerDetails.email,
      actorRole: viewerDetails.role,
      targetType: collection,
      targetId: id,
      details: {
        viewType: 'form-detail',
        formType: data.formType || 'unknown',
        protectedFieldsRevealed: revealed.revealed,
        ...(revealed.unreadable ? { protectedAnswersUnreadable: true } : {})
      },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      location: location,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: {
        collection: collection,
        documentId: id
      }
    });

    res.json(record);

  } catch (error) {
    console.error(`Error fetching document ${req.params.id} from ${req.params.collection}:`, error);
    res.status(500).json({ error: 'Failed to fetch document' });
  }
});

// ============= FORM EDITING AND STATUS UPDATE ENDPOINTS =============

// Staff correction of one answer (the inline edit on the record pages). Replaces the browser's direct
// Firestore update so identity and bank numbers are re-encrypted on the server. Same people as the
// status route: claims, compliance and admins, within the form types they may open.
const SERVER_OWNED_FIELDS = new Set([
  submissionProtection.FIELD, 'status', 'decision', 'decisionHistory', 'identityCheck', 'verified',
  'reviewRequired', 'reviewReasons', 'claim', 'evidenceFiles', 'ticketId', 'formType', 'formId',
  'cmsRevision', 'category', 'answers', 'submittedBy', 'submittedByUid', 'userUid', 'guestEmail',
  'guestName', 'idempotencyKeyHash', 'timestamp', 'createdAt', 'submittedAt', 'updatedAt', 'id',
  'protectedAnswersUnreadable',
]);
const ANSWER_FIELD = /^[A-Za-z][A-Za-z0-9_]{0,99}$/;
const MAX_ANSWER_BYTES = 64 * 1024;

app.patch('/api/forms/:collection/:id/answers', requireAuth, requireClaims, async (req, res) => {
  try {
    const { collection, id } = req.params;
    validateCollectionName(collection);
    if (!staffCanAccessCollection(req.user, collection)) return denyCollection(res);
    if (collection.startsWith('cms-')) return res.status(400).json({ error: 'Answers to forms made in the Form CMS cannot be edited here' });
    const { field, value } = req.body || {};
    if (typeof field !== 'string' || !ANSWER_FIELD.test(field) || SERVER_OWNED_FIELDS.has(field)) {
      return res.status(400).json({ error: 'This field cannot be edited' });
    }
    if (value === undefined || Buffer.byteLength(JSON.stringify(value)) > MAX_ANSWER_BYTES) {
      return res.status(400).json({ error: 'The new value is missing or too large' });
    }

    const ref = db.collection(collection).doc(id);
    const outcome = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { status: 404 };
      const stored = snap.data();
      const { record, unreadable } = await submissionProtection.revealRecord(stored, { collection, docId: id, keyService: submissionKeys });
      // Never re-encrypt masks as if they were answers.
      if (unreadable) return { status: 409, body: { error: 'This record\'s protected answers cannot be read, so it cannot be edited. Please report it.' } };
      record[field] = value;
      const next = submissionProtection.protectionEnabled() || submissionProtection.isProtected(stored)
        ? await submissionProtection.protectRecord(record, { collection, docId: id, keyService: submissionKeys })
        : record;
      // Write only the top-level keys that changed (the edited answer, any masks, the envelope).
      const update = {};
      for (const key of new Set([...Object.keys(next), ...Object.keys(stored)])) {
        if (key in next && !submissionProtection.deepEqual(next[key], stored[key])) update[key] = next[key];
        if (!(key in next) && key === submissionProtection.FIELD) update[key] = admin.firestore.FieldValue.delete();
      }
      update.updatedAt = admin.firestore.FieldValue.serverTimestamp();
      tx.update(ref, update);
      return { status: 200, value: record[field] };
    });
    if (outcome.status === 404) return res.status(404).json({ error: 'Document not found' });
    if (outcome.status !== 200) return res.status(outcome.status).json(outcome.body);

    const viewerDetails = await getUserDetailsForLogging(req.user.uid);
    await logAction({
      action: 'update',
      actorUid: req.user.uid,
      actorDisplayName: viewerDetails.displayName,
      actorEmail: viewerDetails.email,
      actorRole: viewerDetails.role,
      targetType: collection,
      targetId: id,
      // The field name only: never the old or new value.
      details: { viewType: 'answer-edit', field },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: { collection, documentId: id },
    }).catch(() => {});

    res.json({ success: true, field, value: outcome.value });
  } catch (error) {
    console.error(`Error editing an answer on ${req.params.collection}/${req.params.id}:`, error.message);
    res.status(500).json({ error: 'Failed to save the change' });
  }
});

require('./claims.cjs')(app, ctx);

// Update form status with event logging
// ✅ PROTECTED: Requires claims, compliance, admin, or super admin role
// ✅ VALIDATED: Input validation applied
app.put('/api/forms/:collection/:id/status', requireAuth, requireClaims, validateFormStatusUpdate, sanitizeHtmlFields, async (req, res) => {
  try {
    const { collection, id } = req.params;
    validateCollectionName(collection);
    if (!staffCanAccessCollection(req.user, collection)) return denyCollection(res);
    // The customer's address and the form's name come from the stored submission, never from
    // the request (audit S-20).
    const { status, comment } = req.body;
    const updaterUid = req.user.uid;
    // A rejection needs a written reason, checked here like POST .../decision (decisions.cjs).
    let rejectionReason = null;
    if (status === 'rejected') {
      const checked = checkDecisionReason(req.body.reason ?? comment);
      if (!checked.ok) return res.status(400).json({ error: checked.error });
      rejectionReason = checked.reason;
    }
    
    console.log('👤 Status update by:', req.user.email, 'Role:', req.user.role);

    // Get document before update for logging
    const docBefore = await db.collection(collection).doc(id).get();
    if (!docBefore.exists) {
      return res.status(404).json({ error: 'Document not found' });
    }
    
    const beforeData = docBefore.data();
    
    // Get updater details
    const updaterDetails = await getUserDetailsForLogging(updaterUid);
    
    // Update document
    const updateData = {
      status: status,
      updatedBy: updaterUid,
      updaterName: updaterDetails.displayName || updaterDetails.email,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    
    if (comment) {
      updateData.updateComment = comment;
    }
    const decisionEntry = {
      status,
      reason: rejectionReason,
      byUid: updaterUid,
      byName: updaterDetails.displayName || updaterDetails.email || req.user.email || 'Staff',
      byRole: updaterDetails.role || null,
      at: new Date().toISOString(),
    };
    updateData.decision = decisionEntry;
    updateData.decisionHistory = [...(Array.isArray(beforeData.decisionHistory) ? beforeData.decisionHistory : []), decisionEntry].slice(-100);
    
    await db.collection(collection).doc(id).update(updateData);

    const userEmail = recipientOf(docBefore.data()).email;
    // Form CMS records name their own form; the others are named after the collection.
    const formType = isCmsSubmissionCollection(collection) && beforeData.formTitle ? String(beforeData.formTitle) : formLabel(collection);

    // 📝 LOG THE STATUS UPDATE EVENT
    const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
    await logAction({
      action: 'status-update',
      actorUid: updaterUid,
      actorDisplayName: updaterDetails.displayName,
      actorEmail: updaterDetails.email,
      actorRole: updaterDetails.role,
      targetType: collection,
      targetId: id,
      details: {
        from: { status: beforeData.status || 'unknown' },
        to: { status: status },
        comment: comment,
        formType: formType || beforeData.formType
      },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      location: location,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: {
        collection: collection,
        documentId: id,
        userEmail: userEmail,
        updaterName: updaterDetails.displayName || updaterDetails.email
      }
    });

    // Email the customer at the address on the submission, for a decision only.
    // null: no decision email was due; true/false: whether it went.
    let emailSent = null;
    if (userEmail && (status === 'approved' || status === 'rejected')) {
      emailSent = false;
      try {
        const decision = formStatusEmail({
          formType,
          status,
          // Form CMS customers were given a ticket reference, so the email quotes it.
          reference: isCmsSubmissionCollection(collection) && beforeData.ticketId ? String(beforeData.ticketId) : id,
          comment,
          reason: rejectionReason,
          dashboardUrl: `${String(process.env.FRONTEND_URL || 'https://nemforms.com').replace(/\/+$/, '')}/signin`,
        });
        const subject = decision.subject;
        await sendEmail(userEmail, subject, decision);
        emailSent = true;
        
        // 📝 LOG EMAIL SENT EVENT
        await logAction({
          action: 'email-sent',
          actorUid: updaterUid,
          actorDisplayName: updaterDetails.displayName,
          actorEmail: updaterDetails.email,
          actorRole: updaterDetails.role,
          targetType: 'email',
          targetId: userEmail,
          details: {
            emailType: `status-${status}`,
            subject: subject
          },
          ipMasked: req.ipData?.masked,
          ipHash: req.ipData?.hash,
          rawIP: req.ipData?.raw,
          location: location,
          userAgent: req.headers['user-agent'] || 'Unknown',
          meta: {
            emailTarget: userEmail,
            formType: formType,
            newStatus: status,
            relatedDocument: id
          }
        });

      } catch (emailError) {
        console.error('Failed to send status update email:', emailError);
      }
    }

    res.json({
      success: true,
      message: `Status updated to ${status}`,
      emailSent,
      updatedBy: updaterDetails.displayName || updaterDetails.email,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('Error updating form status:', error);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

require('./events.cjs')(app, ctx);

// ============= USER MANAGEMENT ENDPOINTS WITH EVENT LOGGING =============

// ✅ NEW: Update user role with EVENT LOGGING

// ✅ NEW: Get all users with EVENT LOGGING

// ✅ NEW: Delete user with EVENT LOGGING

// ============= ADDITIONAL FORMS BACKEND ENDPOINTS =============

// Get forms from multiple collections (for CDD and Claims tables)
app.post('/api/forms/multiple', requireAuth, requireClaims, async (req, res) => {
  try {
    const { collections } = req.body;
    
    if (!Array.isArray(collections)) {
      return res.status(400).json({ error: 'Collections must be an array' });
    }

    if (collections.length === 0 || collections.length > 25) {
      return res.status(400).json({ error: 'Choose between 1 and 25 collections' });
    }
    collections.forEach(validateCollectionName);
    if (!collections.every((name) => staffCanAccessCollection(req.user, name))) return denyCollection(res);
    
    // The actor is the authenticated caller (cookie or Bearer), never re-derived from a header.
    const userDetails = { ...(await getUserDetailsForLogging(req.user.uid)), uid: req.user.uid };
    
    console.log(`📊 Fetching forms from multiple collections: ${collections.join(', ')}`);
    
    const allForms = [];
    let totalRecords = 0;
    
    for (const collectionName of collections) {
      try {
        // Whole collection, newest first. Sorted here rather than with orderBy so records that lack
        // one of the date fields are not left out. Masks only, as for the paged list.
        const snapshot = await db.collection(collectionName).get();
        const rows = snapshot.docs.map(doc => ({
          id: doc.id,
          collection: collectionName,
          ...submissionProtection.maskForList(doc.data(), { collection: collectionName })
        }));
        rows.sort((a, b) => submittedMillis(b) - submittedMillis(a));
        allForms.push(...rows);
        
        totalRecords += snapshot.docs.length;
        console.log(`✅ Fetched ${snapshot.docs.length} forms from ${collectionName}`);
        
      } catch (error) {
        console.error(`Error fetching from collection ${collectionName}:`, error);
      }
    }

    // 📝 LOG MULTIPLE COLLECTIONS RETRIEVAL EVENT
    const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
    await logAction({
      action: 'view-multiple-forms-data',
      actorUid: userDetails.uid,
      actorDisplayName: userDetails.displayName,
      actorEmail: userDetails.email,
      actorRole: userDetails.role,
      targetType: 'forms-collections',
      targetId: collections.join(','),
      details: {
        collections: collections,
        recordsCount: totalRecords,
        timestamp: new Date().toISOString()
      },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      location: location,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: {
        accessTimestamp: new Date().toISOString()
      }
    });

    console.log(`✅ Successfully fetched ${totalRecords} total forms from ${collections.length} collections`);
    res.status(200).json({ data: allForms });
    
  } catch (error) {
    console.error('Error fetching multiple collections:', error);
    res.status(500).json({ error: 'Failed to fetch forms from multiple collections' });
  }
});

// Update form status with event logging

// Delete form with event logging
// Hard delete is for admins and super admins only (audit S-06); the Admin SDK bypasses the rules,
// so this route is the only gate.
app.delete('/api/forms/:collectionName/:formId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { collectionName, formId } = req.params;
    validateCollectionName(collectionName);
    
    const userDetails = { ...(await getUserDetailsForLogging(req.user.uid)), uid: req.user.uid };
    
    // Get current form data for logging
    const formDoc = await db.collection(collectionName).doc(formId).get();
    const formData = formDoc.exists ? formDoc.data() : {};
    
    // Delete the form
    await db.collection(collectionName).doc(formId).delete();

    // 📝 LOG FORM DELETION EVENT
    const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
    await logAction({
      action: 'delete-form',
      actorUid: userDetails.uid,
      actorDisplayName: userDetails.displayName,
      actorEmail: userDetails.email,
      actorRole: userDetails.role,
      targetType: 'form',
      targetId: formId,
      details: {
        collection: collectionName,
        formId: formId,
        deletedFormData: {
          // Only log non-sensitive identifying info
          formType: formData.formType || collectionName,
          email: formData.email,
          createdAt: formData.createdAt || formData.timestamp,
          status: formData.status
        },
        timestamp: new Date().toISOString()
      },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      location: location,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: {
        deleteTimestamp: new Date().toISOString()
      }
    });

    console.log(`✅ Deleted form ${formId} from ${collectionName}`);
    res.status(200).json({ success: true });
    
  } catch (error) {
    console.error('Error deleting form:', error);
    res.status(500).json({ error: 'Failed to delete form' });
  }
});

// ✅ NEW: Get forms data with EVENT LOGGING

// ✅ NEW: Update form status with EVENT LOGGING

// ✅ NEW: Download PDF with EVENT LOGGING
// Staff downloads are logged as before; a customer may log a download of their own submission.
// The downloader is req.user.uid, never a value from the body (see lib/pdfDownloadLog.cjs).
app.post('/api/pdf/download', requireAuth, createPdfDownloadHandler({ db, logAction, getUserDetailsForLogging, getLocationFromIP, validateCollectionName }));
};
