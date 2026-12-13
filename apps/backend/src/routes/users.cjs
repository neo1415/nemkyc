'use strict';

/**
 * User management: list/create/enable/disable users, role and claim-access updates, password reset
 * and change. Extracted verbatim from server.js; helpers used only here travel with it.
 */

const { checkCurrentPassword } = require('../../server-utils/currentPassword.cjs');
const staffInvites = require('../../server-utils/staffInvites.cjs');
const { generateStaffAccessEmail } = require('../../server-utils/emailTemplates.cjs');

const {
  STAFF_ROLES,
  canManageStaffRole,
  rolesManageableBy,
  normalizeDepartment,
  generateTemporaryPassword,
  buildTemporaryPasswordRecord,
  checkTemporaryPassword,
  temporaryPasswordState,
  formatExpiry,
  describeSendFailure,
  toMillis,
} = staffInvites;
const { AUTH_ACTIONS, authEvent } = require('../../server-utils/authEvents.cjs');

module.exports = function register(app, ctx) {
  const {
    admin,
    body,
    buildUserRoleClaimAccessUpdate,
    db,
    destroyOtherSessions,
    generatePasswordResetEmail,
    generateSecurePassword,
    generateWelcomeEmail,
    getLocationFromIP,
    getUserDetailsForLogging,
    handleValidationErrors,
    invalidateUserSessionCache,
    isSuperAdmin,
    logAction,
    logAuditSecurityEvent,
    normalizeRole,
    param,
    requireAdmin,
    requireAuth,
    requireSuperAdmin,
    revokeUserAccess,
    sendEmailWithRetry,
    staffEmailTwoStep,
    userCreationRateLimit,
    validatePasswordComplexity,
    validationResult,
  } = ctx;

/**
 * Validation chains for user role update
 */
const validateRoleUpdate = [
  param('userId')
    .trim()
    .notEmpty().withMessage('User ID is required')
    .isString().withMessage('User ID must be a string'),
  
  body('role')
    .trim()
    .notEmpty().withMessage('Role is required')
    .isIn(['default', 'user', 'broker', 'claims', 'compliance', 'admin', 'super admin'])
    .withMessage('Invalid role value'),
  
  handleValidationErrors
];

function buildClaimAccessRoleFields(role, claimAccessAll = false, assignedClaimCollections = []) {
  const result = buildUserRoleClaimAccessUpdate(role, { claimAccessAll, assignedClaimCollections });
  if (!result.valid) {
    return result;
  }

  if (result.clearClaimAccess) {
    return {
      valid: true,
      fields: {
        assignedClaimCollections: admin.firestore.FieldValue.delete(),
        claimAccessAll: admin.firestore.FieldValue.delete()
      }
    };
  }

  return {
    valid: true,
    fields: {
      assignedClaimCollections: result.assignedClaimCollections,
      claimAccessAll: result.claimAccessAll
    }
  };
}

/** Uids of Firebase Auth users with a second factor enrolled, or null if Auth cannot be read. */
async function uidsWithSecondFactor() {
  try {
    const uids = new Set();
    let pageToken;
    do {
      const page = await admin.auth().listUsers(1000, pageToken);
      for (const u of page.users) {
        if ((u.multiFactor?.enrolledFactors || []).length > 0) uids.add(u.uid);
      }
      pageToken = page.pageToken;
    } while (pageToken);
    return uids;
  } catch (error) {
    console.error('Could not read two-step sign-in status from Firebase Auth:', error.message);
    return null;
  }
}

// ---------- Staff invites: shared helpers ----------

const signInUrl = () => `${(process.env.APP_URL || process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '')}/auth/signin`;
const invites = () => db.collection('staffInvites');

/** One event-log row for a staff-account step. Never pass a password in `details`. */
function logStaffEvent(req, action, target, details = {}) {
  return logAction({
    action,
    actorUid: req.user?.uid,
    actorDisplayName: req.user?.name,
    actorEmail: req.user?.email,
    actorRole: req.user?.role,
    targetType: 'user',
    targetId: target?.uid || null,
    targetName: target?.email || null,
    details,
    ipMasked: req.ipData?.masked,
    ipHash: req.ipData?.hash,
    rawIP: req.ipData?.raw,
    userAgent: req.headers?.['user-agent'] || 'Unknown',
  });
}

/**
 * Sends the email that carries a temporary password and records the outcome on the invite, so the
 * user list can say "email not sent" and offer to send it again. Returns { sent, error }.
 */
async function sendTemporaryPasswordEmail(req, { uid, email, name, role, department, temporaryPassword, expiresAt, kind }) {
  const common = { fullName: name, email, temporaryPassword, loginUrl: signInUrl(), expiresAtText: formatExpiry(expiresAt) };
  const mail = kind === 'reset'
    ? generatePasswordResetEmail({ ...common, resetBy: req.user?.name })
    : generateWelcomeEmail({ ...common, role, department, invitedBy: req.user?.name });
  let result;
  try {
    result = await sendEmailWithRetry({ to: email, subject: mail.subject, html: mail.html, text: mail.text, userId: uid });
  } catch (error) {
    result = { success: false, error: error.message };
  }
  const sent = result?.success === true;
  const error = sent ? null : describeSendFailure(result);
  await invites().doc(uid).set({
    emailStatus: sent ? 'sent' : 'failed',
    emailError: error,
    lastEmailAt: Date.now(),
    emailCount: admin.firestore.FieldValue.increment(1),
  }, { merge: true }).catch((e) => console.error('Could not record the invite email outcome:', e.message));
  logStaffEvent(req, sent ? 'staff-invite-email-sent' : 'staff-invite-email-failed', { uid, email }, { kind, role, ...(sent ? {} : { reason: error }) });
  return { sent, error };
}

/**
 * Gives an account a new temporary password: sets it in Firebase Auth, keeps only its hash, starts
 * the 72-hour clock and turns the forced change on (on userroles too, where requireAuth and the
 * Firestore rules read it). Any earlier temporary password stops working.
 */
async function issueTemporaryPassword(uid, { issuedBy }) {
  const temporaryPassword = generateTemporaryPassword();
  const record = buildTemporaryPasswordRecord(temporaryPassword, { issuedBy });
  await admin.auth().updateUser(uid, { password: temporaryPassword });
  // A new password forgets every remembered device (emailed sign-in code).
  await staffEmailTwoStep?.forgetDevices(uid, { reason: 'temporary password issued', by: issuedBy }).catch((err) => {
    console.error('Temporary password: could not forget remembered devices:', err.message);
  });
  const batch = db.batch();
  batch.set(invites().doc(uid), { ...record, status: 'pending', emailStatus: 'sending', emailError: null }, { merge: true });
  batch.set(db.collection('users').doc(uid), {
    mustChangePassword: true,
    temporaryPasswordExpiresAt: admin.firestore.Timestamp.fromMillis(record.expiresAt),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  batch.set(db.collection('userroles').doc(uid), { mustChangePassword: true, dateModified: new Date() }, { merge: true });
  await batch.commit();
  return { temporaryPassword, expiresAt: record.expiresAt };
}

/** The pending-invite facts the user list shows (no hash, no password). */
function inviteSummary(invite, now = Date.now()) {
  if (!invite) return null;
  return {
    status: invite.status || null,
    temporaryPassword: temporaryPasswordState(invite, now),
    expiresAt: toMillis(invite.expiresAt),
    emailStatus: invite.emailStatus || null,
    emailError: invite.emailError || null,
    lastEmailAt: toMillis(invite.lastEmailAt),
  };
}

// Admins see and look after the staff they may manage; a super admin sees everyone.
app.get('/api/users', requireAuth, requireAdmin, async (req, res) => {
  try {
    const authUid = req.user.uid;
    const viewerIsSuperAdmin = isSuperAdmin(req.user.role);

    const [usersSnapshot, inviteSnapshot, withSecondFactor] = await Promise.all([
      db.collection('userroles').get(),
      invites().get().catch(() => ({ docs: [] })),
      uidsWithSecondFactor(),
    ]);
    // Staff whose emailed sign-in code a super admin turned off (staff-settings, server-only).
    const emailTwoStepOff = new Set();
    try {
      const settingsSnapshot = await db.collection('staff-settings').get();
      settingsSnapshot.docs.forEach((d) => { if (d.data()?.twoStep?.emailOff === true) emailTwoStepOff.add(d.id); });
    } catch (error) {
      console.error('Could not read two-step settings:', error.message);
    }
    const inviteById = new Map(inviteSnapshot.docs.map((d) => [d.id, d.data()]));
    const now = Date.now();
    const users = usersSnapshot.docs
      .map(doc => {
        const data = doc.data();
        return {
          id: doc.id,
          ...data,
          lastActivity: undefined,
          // Lets the screen offer "Turn off two-step sign-in"; null when Firebase Auth could not be read.
          mfaEnrolled: withSecondFactor ? withSecondFactor.has(doc.id) : null,
          emailTwoStepOff: emailTwoStepOff.has(doc.id),
          invite: data.mustChangePassword === true ? inviteSummary(inviteById.get(doc.id), now) : null,
          canManage: doc.id !== authUid && (viewerIsSuperAdmin || canManageStaffRole(req.user.role, data.role)),
        };
      })
      .filter((u) => viewerIsSuperAdmin || STAFF_ROLES.includes(normalizeRole(u.role)));

    // 📝 LOG USERS FETCH EVENT
    const viewerDetails = await getUserDetailsForLogging(authUid);
    const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
    await logAction({
      action: 'view-users-list',
      actorUid: authUid,
      actorDisplayName: viewerDetails.displayName,
      actorEmail: viewerDetails.email,
      actorRole: viewerDetails.role,
      targetType: 'users',
      targetId: 'all',
      details: {
        userCount: users.length
      },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      location: location,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: {
        fetchTimestamp: new Date().toISOString()
      }
    });

    res.status(200).json({ data: users, manageableRoles: rolesManageableBy(req.user.role) });
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// ========== Update User Role (Super Admin Only) ==========
// PUT and PATCH share one handler. A role change ends the user's sessions (audit S-05), so a
// demoted user cannot keep using a token or session minted under the old role.
async function updateUserRole(req, res) {
  try {
    const { userId } = req.params;
    const { role, claimAccessAll, assignedClaimCollections } = req.body;
    
    console.log('👤 Role update by:', req.user.email, 'Role:', req.user.role);

    // Get target user details before update
    const targetUserDoc = await db.collection('userroles').doc(userId).get();
    const oldRole = targetUserDoc.exists ? targetUserDoc.data().role : 'unknown';

    const hasClaimAccessPayload = claimAccessAll !== undefined || assignedClaimCollections !== undefined;
    const updatePayload = {
      role,
      dateModified: new Date()
    };

    if (role === 'claims' && hasClaimAccessPayload) {
      const claimAccessResult = buildClaimAccessRoleFields(
        role,
        claimAccessAll ?? false,
        assignedClaimCollections ?? []
      );

      if (!claimAccessResult.valid) {
        return res.status(400).json({ error: claimAccessResult.error || 'Invalid claim access configuration' });
      }

      Object.assign(updatePayload, claimAccessResult.fields);
    } else if (role !== 'claims') {
      const claimAccessResult = buildClaimAccessRoleFields(role, false, []);
      Object.assign(updatePayload, claimAccessResult.fields);
    }

    // A pending broker or role request is decided by this change (audit L-12).
    const targetData = targetUserDoc.exists ? targetUserDoc.data() : {};
    const decision = (requested) => ({
      status: normalizeRole(requested) === normalizeRole(role) ? 'granted' : 'declined',
      decidedAt: new Date(),
      decidedBy: req.user.uid
    });
    if (targetData.brokerRequest?.status === 'pending') {
      updatePayload.brokerRequest = { ...targetData.brokerRequest, ...decision('broker') };
    }
    if (targetData.roleRequest?.status === 'pending') {
      updatePayload.roleRequest = { ...targetData.roleRequest, ...decision(targetData.roleRequest.role) };
    }

    // Update user role
    await db.collection('userroles').doc(userId).update(updatePayload);
    if (normalizeRole(oldRole) !== normalizeRole(role)) {
      await revokeUserAccess(userId);
    } else {
      invalidateUserSessionCache(userId);
    }

    // 📝 LOG ROLE UPDATE EVENT
    const targetDetails = await getUserDetailsForLogging(userId);
    const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
    await logAction({
      action: 'update-user-role',
      actorUid: req.user.uid,
      actorDisplayName: req.user.name,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      targetType: 'user',
      targetId: userId,
      details: {
        from: { role: oldRole },
        to: { role: role },
        targetUserEmail: targetDetails.email,
        targetUserName: targetDetails.displayName
      },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      location: location,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: {
        updateTimestamp: new Date().toISOString()
      }
    });

    res.status(200).json({ message: 'User role updated successfully' });
  } catch (error) {
    console.error('Error updating user role:', error);
    res.status(500).json({ error: 'Failed to update user role' });
  }
}

app.put('/api/users/:userId/role', requireAuth, requireSuperAdmin, validateRoleUpdate, updateUserRole);
app.patch('/api/users/:userId/role', requireAuth, requireSuperAdmin, validateRoleUpdate, updateUserRole);

app.put('/api/users/:userId/claim-access', requireAuth, requireSuperAdmin, [
  param('userId').trim().notEmpty().withMessage('User ID is required'),
  body('claimAccessAll').isBoolean().withMessage('claimAccessAll must be a boolean'),
  body('assignedClaimCollections').optional().isArray().withMessage('assignedClaimCollections must be an array')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: errors.array()[0].msg });
    }

    const { userId } = req.params;
    const { claimAccessAll, assignedClaimCollections = [] } = req.body;
    const targetUserDoc = await db.collection('userroles').doc(userId).get();

    if (!targetUserDoc.exists) {
      return res.status(404).json({ error: 'User not found' });
    }

    const targetRole = targetUserDoc.data().role;
    if (String(targetRole || '').trim().toLowerCase() !== 'claims') {
      return res.status(400).json({ error: 'Claim access can only be assigned to users with the claims role' });
    }

    const claimAccessResult = buildClaimAccessRoleFields('claims', claimAccessAll, assignedClaimCollections);
    if (!claimAccessResult.valid) {
      return res.status(400).json({ error: claimAccessResult.error || 'Invalid claim access configuration' });
    }

    await db.collection('userroles').doc(userId).update({
      dateModified: new Date(),
      ...claimAccessResult.fields
    });
    // Requests re-read the scope from userroles; only this instance's session cache can be stale.
    invalidateUserSessionCache(userId);

    res.status(200).json({
      success: true,
      assignedClaimCollections: claimAccessResult.fields.assignedClaimCollections ?? null,
      claimAccessAll: claimAccessResult.fields.claimAccessAll === true
    });
  } catch (error) {
    console.error('Error updating claim access:', error);
    res.status(500).json({ error: 'Failed to update claim access' });
  }
});

// ========== NEW: Delete User (Super Admin Only) ==========
app.delete('/api/users/:userId', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { userId } = req.params;
    const { userName } = req.body;

    // Verify session cookie
    const authUid = req.user.uid;

    // Get authenticated user's role
    const authUserDoc = await db.collection('userroles').doc(authUid).get();
    if (!authUserDoc.exists || !isSuperAdmin(authUserDoc.data().role)) {
      console.log('❌ User deletion denied - User role:', authUserDoc.exists ? authUserDoc.data().role : 'no doc');
      return res.status(403).json({ error: 'Forbidden: Super admin access required' });
    }

    // Prevent self-deletion
    if (authUid === userId) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }

    // Get target user details before deletion
    const targetDetails = await getUserDetailsForLogging(userId);

    // End every session the user still holds (audit S-05), then delete them from Firebase Auth
    await revokeUserAccess(userId);
    await admin.auth().deleteUser(userId);

    // Delete user from Firestore
    await db.collection('userroles').doc(userId).delete();

    // 📝 LOG USER DELETION EVENT
    const deleterDetails = await getUserDetailsForLogging(authUid);
    const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
    await logAction({
      action: 'delete-user',
      actorUid: authUid,
      actorDisplayName: deleterDetails.displayName,
      actorEmail: deleterDetails.email,
      actorRole: deleterDetails.role,
      targetType: 'user',
      targetId: userId,
      details: {
        deletedUserEmail: targetDetails.email,
        deletedUserName: userName || targetDetails.displayName,
        deletedUserRole: targetDetails.role
      },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      location: location,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: {
        deletionTimestamp: new Date().toISOString()
      }
    });

    res.status(200).json({ message: 'User deleted successfully' });
  } catch (error) {
    console.error('Error deleting user:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// ========== USER MANAGEMENT ENDPOINTS (Phase 1: Backend Infrastructure) ==========

// ========== Add staff ==========
/**
 * Adds a staff member and emails them a temporary password (72 hours, works once). Their first
 * sign-in must set their own password; requireAuth refuses everything else until they do.
 *
 * - Super admins add any staff role; admins add claims and compliance (staffInvites.MANAGEABLE_ROLES).
 * - An email that already belongs to staff is refused (409 ALREADY_STAFF). One that belongs to a
 *   customer or broker is refused with 409 EXISTING_ACCOUNT unless `convertExisting` is true; then
 *   that account gets the role and a "you now have staff access" email, and keeps its password.
 * - When the email cannot be sent the account still exists: the reply says so (emailSent: false)
 *   and POST /api/users/:userId/resend-invite sends a new one.
 *
 * @route POST /api/users/create
 * @access Admin (policy per role) and super admin
 */
app.post('/api/users/create', requireAuth, requireAdmin, userCreationRateLimit, [
  body('fullName').trim().notEmpty().withMessage('Enter their full name').isLength({ max: 120 }).withMessage('The name is too long'),
  body('email').trim().isEmail().withMessage('Enter a valid email address'),
  body('role').trim().notEmpty().withMessage('Choose a role'),
  body('department').trim().notEmpty().withMessage('Choose a department'),
  body('convertExisting').optional().isBoolean(),
  body('claimAccessAll').optional().isBoolean().withMessage('claimAccessAll must be a boolean'),
  body('assignedClaimCollections').optional().isArray().withMessage('assignedClaimCollections must be an array')
], async (req, res) => {
  const fail = (status, code, error, extra = {}) => res.status(status).json({ success: false, code, error, ...extra });
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return fail(400, 'VALIDATION_ERROR', errors.array()[0].msg);

    const { fullName, claimAccessAll = false, assignedClaimCollections = [] } = req.body;
    const email = String(req.body.email).trim().toLowerCase();
    const role = normalizeRole(req.body.role);
    const convertExisting = req.body.convertExisting === true;

    if (!STAFF_ROLES.includes(role)) return fail(400, 'VALIDATION_ERROR', 'Choose a staff role');
    if (!canManageStaffRole(req.user.role, role)) {
      logStaffEvent(req, 'staff-invite-refused', { email }, { role, reason: 'role-not-allowed' });
      return fail(403, 'ROLE_NOT_ALLOWED', 'Only a super admin can add admins and super admins.');
    }
    const department = normalizeDepartment(req.body.department);
    if (!department) return fail(400, 'VALIDATION_ERROR', 'Choose a department from the list');

    const claimAccessResult = buildUserRoleClaimAccessUpdate(role, { claimAccessAll, assignedClaimCollections });
    if (!claimAccessResult.valid) return fail(400, 'VALIDATION_ERROR', claimAccessResult.error || 'Invalid claim access configuration');
    const claimFields = claimAccessResult.shouldInclude
      ? { assignedClaimCollections: claimAccessResult.assignedClaimCollections, claimAccessAll: claimAccessResult.claimAccessAll }
      : {};

    // ----- The email may already have an account -----
    const existing = await admin.auth().getUserByEmail(email).catch((error) => {
      if (error.code === 'auth/user-not-found') return null;
      throw error;
    });
    if (existing) {
      const roleDoc = await db.collection('userroles').doc(existing.uid).get();
      const current = roleDoc.exists ? roleDoc.data() : {};
      const currentRole = normalizeRole(current.role);
      if (STAFF_ROLES.includes(currentRole)) {
        return fail(409, 'ALREADY_STAFF', `${email} is already staff (${currentRole}). Change their role from the staff list instead.`, { existingRole: currentRole });
      }
      if (!convertExisting) {
        return fail(409, 'EXISTING_ACCOUNT', `${email} already has a ${currentRole === 'broker' ? 'broker' : 'customer'} account.`, {
          existingRole: currentRole,
          existingName: current.name || existing.displayName || '',
        });
      }
      const update = {
        role,
        department,
        dateModified: new Date(),
        ...claimFields,
      };
      if (current.brokerRequest?.status === 'pending') update.brokerRequest = { ...current.brokerRequest, status: 'declined', decidedAt: new Date(), decidedBy: req.user.uid };
      if (current.roleRequest?.status === 'pending') update.roleRequest = { ...current.roleRequest, status: 'declined', decidedAt: new Date(), decidedBy: req.user.uid };
      await db.collection('userroles').doc(existing.uid).set(update, { merge: true });
      await revokeUserAccess(existing.uid); // Sessions minted under the old role end (audit S-05).
      logStaffEvent(req, 'staff-access-granted', { uid: existing.uid, email }, { from: currentRole, to: role, department });

      const mail = generateStaffAccessEmail({ fullName: current.name || fullName, loginUrl: signInUrl(), role, department, invitedBy: req.user.name });
      const result = await sendEmailWithRetry({ to: email, subject: mail.subject, html: mail.html, text: mail.text, userId: existing.uid })
        .catch((error) => ({ success: false, error: error.message }));
      const emailSent = result?.success === true;
      logStaffEvent(req, emailSent ? 'staff-invite-email-sent' : 'staff-invite-email-failed', { uid: existing.uid, email }, { kind: 'access-granted', role });
      return res.status(200).json({
        success: true,
        converted: true,
        emailSent,
        emailError: emailSent ? null : describeSendFailure(result),
        user: { uid: existing.uid, email, role, department },
      });
    }

    // ----- A new staff account -----
    const temporaryPassword = generateTemporaryPassword();
    const record = buildTemporaryPasswordRecord(temporaryPassword, { issuedBy: req.user.uid });
    let firebaseUser = null;
    try {
      firebaseUser = await admin.auth().createUser({ email, password: temporaryPassword, displayName: fullName, emailVerified: false });
      const batch = db.batch();
      batch.set(db.collection('users').doc(firebaseUser.uid), {
        uid: firebaseUser.uid,
        email,
        name: fullName,
        department,
        mustChangePassword: true,
        passwordChangedAt: null,
        temporaryPasswordExpiresAt: admin.firestore.Timestamp.fromMillis(record.expiresAt),
        createdBy: req.user.uid,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        disabled: false
      });
      batch.set(db.collection('userroles').doc(firebaseUser.uid), {
        uid: firebaseUser.uid,
        email,
        name: fullName,
        role,
        department,
        mustChangePassword: true,
        createdBy: req.user.uid,
        dateCreated: admin.firestore.FieldValue.serverTimestamp(),
        dateModified: admin.firestore.FieldValue.serverTimestamp(),
        ...claimFields,
      });
      batch.set(invites().doc(firebaseUser.uid), {
        ...record,
        email,
        role,
        department,
        invitedBy: req.user.uid,
        invitedByName: req.user.name || req.user.email || null,
        status: 'pending',
        emailStatus: 'sending',
        emailCount: 0,
        createdAt: Date.now(),
      });
      await batch.commit();
    } catch (error) {
      // Nothing half-made is left behind: the Auth account goes if the profile could not be written.
      if (firebaseUser) {
        await admin.auth().deleteUser(firebaseUser.uid).catch((rollbackError) => {
          console.error('Add staff: could not remove the half-made account:', rollbackError.message);
          logAuditSecurityEvent({
            eventType: 'ROLLBACK_FAILED', severity: 'critical',
            description: 'Failed to roll back a staff account after a Firestore error - manual clean-up needed',
            userId: firebaseUser.uid, metadata: { email, originalError: error.message },
          }).catch(() => {});
        });
      }
      throw error;
    }

    logStaffEvent(req, 'staff-invite-created', { uid: firebaseUser.uid, email }, { role, department, expiresAt: new Date(record.expiresAt).toISOString() });
    await logAuditSecurityEvent({
      eventType: 'USER_CREATED', severity: 'info', description: `Staff account created: ${email}`,
      userId: firebaseUser.uid,
      metadata: { performedBy: req.user.uid, performedByEmail: req.user.email, assignedRole: role, department, temporaryPasswordExpires: new Date(record.expiresAt).toISOString() },
    }).catch(() => {});

    const { sent, error: emailError } = await sendTemporaryPasswordEmail(req, {
      uid: firebaseUser.uid, email, name: fullName, role, department, temporaryPassword, expiresAt: record.expiresAt, kind: 'invite',
    });

    return res.status(201).json({
      success: true,
      emailSent: sent,
      emailError,
      user: { uid: firebaseUser.uid, email, role, department, expiresAt: record.expiresAt, ...claimFields },
    });
  } catch (error) {
    console.error('Add staff failed:', error.message);
    logStaffEvent(req, 'staff-invite-failed', { email: req.body?.email }, { code: error.code || 'error' });
    if (error.code === 'auth/email-already-exists') return fail(409, 'ALREADY_EXISTS', 'An account with this email already exists.');
    if (error.code === 'auth/invalid-email') return fail(400, 'VALIDATION_ERROR', 'Enter a valid email address');
    return fail(500, 'INTERNAL_SERVER_ERROR', 'The staff member was not added. Try again, and tell the IT team if it keeps happening.');
  }
});

/**
 * Sends a new temporary password: to someone whose invite is still waiting (a lost or expired
 * email), or to staff who forgot theirs. The earlier temporary password stops working, the 72 hours
 * start again and every session the person still had ends.
 *
 * @route POST /api/users/:userId/resend-invite
 * @access Admin (claims and compliance staff) and super admin (any staff)
 */
async function resendTemporaryPassword(req, res) {
  try {
    const { userId } = req.params;
    if (userId === req.user.uid) {
      return res.status(400).json({ success: false, code: 'CANNOT_RESET_SELF', error: 'Change your own password from your settings page.' });
    }
    const roleDoc = await db.collection('userroles').doc(userId).get();
    if (!roleDoc.exists) return res.status(404).json({ success: false, code: 'USER_NOT_FOUND', error: 'User not found' });
    const target = roleDoc.data();
    const targetRole = normalizeRole(target.role);
    if (!STAFF_ROLES.includes(targetRole)) {
      return res.status(400).json({ success: false, code: 'NOT_STAFF', error: 'Customers and brokers reset their own password from the sign-in page.' });
    }
    if (!canManageStaffRole(req.user.role, targetRole)) {
      logStaffEvent(req, 'staff-invite-refused', { uid: userId, email: target.email }, { role: targetRole, reason: 'role-not-allowed' });
      return res.status(403).json({ success: false, code: 'ROLE_NOT_ALLOWED', error: 'Only a super admin can do this for admins and super admins.' });
    }
    if (target.disabled === true) {
      return res.status(400).json({ success: false, code: 'ACCOUNT_DISABLED', error: 'Reactivate the account first.' });
    }

    const wasPending = target.mustChangePassword === true;
    const { temporaryPassword, expiresAt } = await issueTemporaryPassword(userId, { issuedBy: req.user.uid });
    await revokeUserAccess(userId);
    logStaffEvent(req, wasPending ? 'staff-invite-resent' : 'staff-password-reset', { uid: userId, email: target.email }, { role: targetRole, expiresAt: new Date(expiresAt).toISOString() });
    await Promise.resolve(logAction(authEvent({
      action: AUTH_ACTIONS.PASSWORD_RESET_BY_ADMIN,
      req,
      user: { uid: req.user.uid, email: req.user.email, name: req.user.name, role: req.user.role },
      target: { uid: userId, email: target.email },
      details: { temporaryPasswordExpires: new Date(expiresAt).toISOString() },
      location: await getLocationFromIP(req.ipData?.raw || '0.0.0.0'),
    }))).catch(() => {});
    await logAuditSecurityEvent({
      eventType: 'PASSWORD_RESET_BY_ADMIN', severity: 'info', description: `Temporary password sent to ${target.email}`,
      userId, metadata: { performedBy: req.user.uid, performedByEmail: req.user.email, temporaryPasswordExpires: new Date(expiresAt).toISOString() },
    }).catch(() => {});

    const { sent, error } = await sendTemporaryPasswordEmail(req, {
      uid: userId, email: target.email, name: target.name, role: targetRole, department: target.department,
      temporaryPassword, expiresAt, kind: wasPending ? 'invite' : 'reset',
    });
    return res.json({ success: true, emailSent: sent, emailError: error, expiresAt });
  } catch (error) {
    console.error('Sending a temporary password failed:', error.message);
    return res.status(500).json({ success: false, code: 'INTERNAL_SERVER_ERROR', error: 'The new temporary password was not sent. Try again.' });
  }
}

const validateUserIdParam = [param('userId').trim().notEmpty().withMessage('User ID is required'), handleValidationErrors];
app.post('/api/users/:userId/resend-invite', requireAuth, requireAdmin, validateUserIdParam, resendTemporaryPassword);

// ========== Task 5: List Users Endpoint ==========
/**
 * List all users with filtering and pagination
 * 
 * @route GET /api/users/list
 * @access Super Admin only
 * 
 * Query Parameters:
 * - role: Filter by role (optional)
 * - search: Search by name or email (optional)
 * - page: Page number (default: 1)
 * - pageSize: Items per page (default: 50)
 * 
 * Requirements: 14, 15, 16
 */
app.get('/api/users/list', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { role, search, page = 1, pageSize = 50 } = req.query;
    const pageNum = parseInt(page);
    const pageSizeNum = parseInt(pageSize);

    console.log(`📋 Listing users - Role: ${role || 'all'}, Search: ${search || 'none'}, Page: ${pageNum}`);

    // Build query
    let rolesQuery = db.collection('userroles');

    // Apply role filter
    if (role && role !== 'all') {
      rolesQuery = rolesQuery.where('role', '==', role);
    }

    // Every account has a userroles document; only accounts made by an admin have a users document.
    // Listing from users hid everyone who signed up themselves, broker requests included (audit L-12).
    const rolesSnapshot = await rolesQuery.get();
    const roleDocs = rolesSnapshot.docs;

    if (roleDocs.length === 0) {
      return res.json({
        success: true,
        users: [],
        pagination: {
          currentPage: pageNum,
          pageSize: pageSizeNum,
          totalPages: 0,
          totalUsers: 0
        }
      });
    }

    const userDocsById = new Map();
    const authById = new Map();
    for (let i = 0; i < roleDocs.length; i += 100) {
      const ids = roleDocs.slice(i, i + 100).map(doc => doc.id);
      const refs = ids.map(id => db.collection('users').doc(id));
      const [userDocs, authResult] = await Promise.all([
        db.getAll(...refs),
        admin.auth().getUsers(ids.map(uid => ({ uid }))).catch(() => ({ users: [] })),
      ]);
      userDocs.forEach(doc => { if (doc.exists) userDocsById.set(doc.id, doc.data()); });
      authResult.users.forEach(user => authById.set(user.uid, user));
    }

    const creatorNames = new Map();
    const creatorName = async (uid) => {
      if (!uid) return 'Unknown';
      if (!creatorNames.has(uid)) {
        const creatorDoc = await db.collection('users').doc(uid).get().catch(() => null);
        creatorNames.set(uid, creatorDoc?.exists ? (creatorDoc.data().name || 'Unknown') : 'Unknown');
      }
      return creatorNames.get(uid);
    };
    const toIso = (value) => (value?.toDate ? value.toDate().toISOString() : (value ? new Date(value).toISOString() : undefined));

    let users = [];
    for (const roleDoc of roleDocs) {
      const roleData = roleDoc.data();
      const userData = userDocsById.get(roleDoc.id) || {};
      const authUser = authById.get(roleDoc.id);
      const request = roleData.brokerRequest?.status === 'pending' ? 'broker'
        : (roleData.roleRequest?.status === 'pending' ? roleData.roleRequest.role : null);

      users.push({
        uid: roleDoc.id,
        name: userData.name || roleData.name || authUser?.displayName || '',
        email: userData.email || roleData.email || authUser?.email || '',
        role: roleData.role || 'default',
        status: authUser ? (authUser.disabled ? 'Disabled' : 'Active') : 'Unknown',
        createdAt: toIso(userData.createdAt || roleData.createdAt),
        createdBy: userData.createdBy ? await creatorName(userData.createdBy) : 'Signed up',
        mustChangePassword: userData.mustChangePassword || false,
        assignedClaimCollections: roleData.assignedClaimCollections ?? null,
        claimAccessAll: roleData.claimAccessAll === true,
        requestedRole: request
      });
    }

    // People waiting for a decision first, then newest first.
    users.sort((a, b) => (Boolean(b.requestedRole) - Boolean(a.requestedRole))
      || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    // Apply search filter (client-side for now)
    if (search) {
      const searchLower = search.toLowerCase();
      users = users.filter(user =>
        String(user.name || '').toLowerCase().includes(searchLower) ||
        String(user.email || '').toLowerCase().includes(searchLower)
      );
    }

    // Apply pagination
    const totalUsers = users.length;
    const totalPages = Math.ceil(totalUsers / pageSizeNum);
    const startIndex = (pageNum - 1) * pageSizeNum;
    const endIndex = startIndex + pageSizeNum;
    const paginatedUsers = users.slice(startIndex, endIndex);

    res.json({
      success: true,
      users: paginatedUsers,
      pagination: {
        currentPage: pageNum,
        pageSize: pageSizeNum,
        totalPages,
        totalUsers
      }
    });

  } catch (error) {
    console.error('❌ Error listing users:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to list users',
      code: 'INTERNAL_SERVER_ERROR'
    });
  }
});

// ========== Deactivate / reactivate an account ==========
/**
 * Deactivating ends every session at once and the account cannot sign in until reactivated.
 * Admins may do this for claims and compliance staff; a super admin for anyone but themselves.
 *
 * @route PUT /api/users/:userId/status
 * @access Admin (policy per role) and super admin
 */
app.put('/api/users/:userId/status', requireAuth, requireAdmin, [
  param('userId').trim().notEmpty().withMessage('User ID is required'),
  body('disabled').isBoolean().withMessage('Disabled must be a boolean')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, error: errors.array()[0].msg, code: 'VALIDATION_ERROR' });
    }

    const { userId } = req.params;
    const { disabled } = req.body;
    if (userId === req.user.uid) {
      return res.status(400).json({ success: false, code: 'CANNOT_CHANGE_SELF', error: 'You cannot deactivate your own account.' });
    }

    // Every account has a userroles document; only accounts made by an admin have a users one.
    const roleDoc = await db.collection('userroles').doc(userId).get();
    if (!roleDoc.exists) {
      return res.status(404).json({ success: false, error: 'User not found', code: 'USER_NOT_FOUND' });
    }
    const target = roleDoc.data();
    const targetRole = normalizeRole(target.role);
    const allowed = isSuperAdmin(req.user.role) || canManageStaffRole(req.user.role, targetRole);
    if (!allowed) {
      logStaffEvent(req, 'staff-status-refused', { uid: userId, email: target.email }, { role: targetRole });
      return res.status(403).json({ success: false, code: 'ROLE_NOT_ALLOWED', error: 'Only a super admin can do this for admins and super admins.' });
    }

    // The flag is mirrored on userroles so requireAuth and the security rules refuse the account at
    // once; disabling also ends every session (audit S-05).
    await admin.auth().updateUser(userId, { disabled });
    await db.collection('userroles').doc(userId).set({ disabled }, { merge: true });
    await db.collection('users').doc(userId).set({ disabled }, { merge: true }).catch(() => {});
    if (disabled) {
      await revokeUserAccess(userId);
    } else {
      invalidateUserSessionCache(userId);
    }

    logStaffEvent(req, disabled ? 'staff-deactivated' : 'staff-reactivated', { uid: userId, email: target.email }, { role: targetRole });
    await logAuditSecurityEvent({
      eventType: 'ACCOUNT_STATUS_CHANGED',
      severity: 'info',
      description: `User account ${disabled ? 'disabled' : 'enabled'}: ${target.email}`,
      userId,
      metadata: { performedBy: req.user.uid, action: disabled ? 'disable' : 'enable', userEmail: target.email }
    }).catch(() => {});

    res.json({ success: true });
  } catch (error) {
    console.error('❌ Error toggling user status:', error.message);
    res.status(500).json({ success: false, error: 'Failed to update user status', code: 'INTERNAL_SERVER_ERROR' });
  }
});

/**
 * Turn off a user's two-step sign-in, e.g. when they lost their phone (audit S-04). They set it
 * up again at their next sign-in if their role requires it. A super admin cannot do this to
 * themselves: another super admin (or the Firebase console) must, so a stolen session cannot
 * remove the factor that protects it.
 *
 * @route DELETE /api/users/:userId/mfa
 * @access Super Admin only
 */
app.delete('/api/users/:userId/mfa', requireAuth, requireSuperAdmin, [
  param('userId').trim().notEmpty().withMessage('User ID is required')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, error: errors.array()[0].msg, code: 'VALIDATION_ERROR' });
    }

    const { userId } = req.params;
    if (userId === req.user.uid) {
      return res.status(400).json({
        success: false,
        error: 'You cannot turn off your own two-step sign-in. Ask another super admin.',
        code: 'CANNOT_RESET_OWN_MFA'
      });
    }

    let authUser;
    try {
      authUser = await admin.auth().getUser(userId);
    } catch (error) {
      if (error.code === 'auth/user-not-found') {
        return res.status(404).json({ success: false, error: 'User not found', code: 'USER_NOT_FOUND' });
      }
      throw error;
    }

    const removedFactors = (authUser.multiFactor?.enrolledFactors || []).map((f) => f.factorId);
    await admin.auth().updateUser(userId, { multiFactor: { enrolledFactors: [] } });

    await logAuditSecurityEvent({
      eventType: 'MFA_RESET_BY_ADMIN',
      severity: 'info',
      description: `Two-step sign-in turned off by admin for user: ${authUser.email}`,
      userId,
      metadata: {
        performedBy: req.user.uid,
        performedByEmail: req.user.email,
        targetUserEmail: authUser.email,
        removedFactors
      }
    });

    res.json({ success: true });
  } catch (error) {
    console.error('❌ Error turning off two-step sign-in:', error);
    res.status(500).json({ success: false, error: 'Failed to turn off two-step sign-in', code: 'INTERNAL_SERVER_ERROR' });
  }
});

// ========== Reset a staff member's password ==========
/**
 * Same as resend-invite: a new temporary password (72 hours, works once) by email, a forced change
 * at the next sign-in, and every session ends. Kept as its own path for older screens.
 *
 * @route POST /api/users/:userId/reset-password
 * @access Admin (policy per role) and super admin
 */
app.post('/api/users/:userId/reset-password', requireAuth, requireAdmin, validateUserIdParam, resendTemporaryPassword);

// ========== Task 9: Change Password Endpoint ==========
/**
 * Change own password (user initiated)
 * 
 * @route POST /api/users/change-password
 * @access Authenticated users
 * 
 * Requirements: 11, 12, 22, 25
 */
// Passwords are never trimmed: a leading or trailing space is a real character the customer typed,
// and trimming would silently set a different password from the one they chose.
const nonEmptyPassword = (value) => typeof value === 'string' && value.length > 0;
app.post('/api/users/change-password', requireAuth, [
  body('currentPassword').custom(nonEmptyPassword).withMessage('Current password is required'),
  body('newPassword').custom(nonEmptyPassword).withMessage('New password is required')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: errors.array()[0].msg,
        code: 'VALIDATION_ERROR'
      });
    }

    const { currentPassword, newPassword } = req.body;
    const userId = req.user.uid;
    const userEmail = req.user.email;

    console.log(`🔑 Password change requested by: ${userEmail}`);

    // Validate new password complexity
    const validation = validatePasswordComplexity(newPassword);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        error: 'Your new password needs at least 8 characters, with at least one letter and one number.',
        code: 'WEAK_PASSWORD',
        details: validation.errors
      });
    }

    // Check if new password is same as current
    if (currentPassword === newPassword) {
      return res.status(400).json({
        success: false,
        error: 'New password must be different from current password',
        code: 'PASSWORD_SAME_AS_CURRENT'
      });
    }

    // A forced change (temporary password from an admin) is checked against the stored hash, and
    // refused once the temporary password has expired. Otherwise the current password is checked
    // here rather than trusting the browser (audit S-16).
    const [roleSnap, inviteSnap, accountSnap] = await Promise.all([
      db.collection('userroles').doc(userId).get().catch(() => null),
      invites().doc(userId).get().catch(() => null),
      db.collection('users').doc(userId).get().catch(() => null),
    ]);
    const account = accountSnap?.exists ? accountSnap.data() : {};
    const forced = roleSnap?.data?.()?.mustChangePassword === true || account.mustChangePassword === true;
    const invite = inviteSnap?.exists ? inviteSnap.data() : null;
    const expiredReply = () => res.status(403).json({
      success: false,
      code: 'TEMPORARY_PASSWORD_EXPIRED',
      error: 'Your temporary password has expired. Ask an admin to send you a new one.'
    });

    let checkedByHash = false;
    if (forced && invite?.tempPassword) {
      const temp = checkTemporaryPassword(currentPassword, invite);
      if (temp.reason === 'expired') {
        logStaffEvent(req, 'staff-temp-password-expired', { uid: userId, email: userEmail }, { at: 'change-password' });
        return expiredReply();
      }
      if (!temp.ok) {
        return res.status(400).json({ success: false, error: 'The temporary password is not correct. Copy it from the email.', code: 'CURRENT_PASSWORD_WRONG' });
      }
      checkedByHash = true;
    } else if (forced) {
      const legacyExpiry = toMillis(account.temporaryPasswordExpiresAt);
      if (legacyExpiry && legacyExpiry < Date.now()) return expiredReply();
    }

    if (!checkedByHash) {
      const current = await checkCurrentPassword({ uid: userId, email: userEmail, password: currentPassword });
      if (!current.ok) {
        if (current.reason === 'wrong') {
          return res.status(400).json({ success: false, error: 'Your current password is not correct.', code: 'CURRENT_PASSWORD_WRONG' });
        }
        if (current.reason === 'locked') {
          return res.status(429).json({ success: false, error: 'Too many tries. Please wait a few minutes and try again.', code: 'TOO_MANY_ATTEMPTS' });
        }
        console.error('Password change: the current password could not be checked (is FIREBASE_WEB_API_KEY or VITE_FIREBASE_API_KEY set?)');
        return res.status(503).json({ success: false, error: 'Password change is unavailable right now. Please try again later.', code: 'UNAVAILABLE' });
      }
    }

    // Update password in Firebase Auth. The temporary password was emailed, so a forced change
    // also proves the address.
    await admin.auth().updateUser(userId, forced ? { password: newPassword, emailVerified: true } : { password: newPassword });

    // The forced change is over: the flags go and the temporary password's hash is forgotten.
    // `set` with merge: accounts made by sign-up have no users document.
    await db.collection('users').doc(userId).set({
      mustChangePassword: false,
      passwordChangedAt: admin.firestore.FieldValue.serverTimestamp(),
      temporaryPasswordExpiresAt: admin.firestore.FieldValue.delete(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    if (forced) {
      await db.collection('userroles').doc(userId).set({ mustChangePassword: admin.firestore.FieldValue.delete() }, { merge: true });
      if (invite) {
        await invites().doc(userId).set({
          tempPassword: admin.firestore.FieldValue.delete(),
          status: 'active',
          completedAt: Date.now(),
        }, { merge: true });
      }
      invalidateUserSessionCache(userId);
      logStaffEvent(req, 'staff-first-password-set', { uid: userId, email: userEmail }, { role: req.user.role });
    }

    // A new password forgets every remembered device, so the emailed code is asked for again.
    await staffEmailTwoStep?.forgetDevices(userId, { reason: 'password changed' }).catch((err) => {
      console.error('Password change: could not forget remembered devices:', err.message);
    });

    // Sign out everywhere else: a session opened with the old password must not outlive it.
    await destroyOtherSessions(userId, req.cookies?.__session).catch((err) => {
      console.error('Password change: could not end other sessions:', err.message);
    });

    console.log(`✅ Password changed successfully for: ${userEmail}`);

    req.skipGeneralLogging = true; // the explicit "Password changed" row below replaces it
    await Promise.resolve(logAction(authEvent({
      action: AUTH_ACTIONS.PASSWORD_CHANGED,
      req,
      user: { uid: userId, email: userEmail, name: req.user.name, role: req.user.role },
      details: { firstTimeChange: req.user.mustChangePassword || false },
      location: await getLocationFromIP(req.ipData?.raw || '0.0.0.0'),
    }))).catch(() => {});

    // Log audit event
    await logAuditSecurityEvent({
      eventType: 'PASSWORD_CHANGED',
      severity: 'info',
      description: `Password changed by user: ${userEmail}`,
      userId,
      metadata: {
        isFirstTimeChange: forced
      }
    });

    // Determine redirect URL based on role
    const roleRedirects = {
      'super admin': '/admin',
      'admin': '/admin',
      'compliance': '/admin',
      'claims': '/admin',
      'broker': '/dashboard',
      'default': '/dashboard'
    };

    const redirectUrl = roleRedirects[req.user.role] || '/dashboard';

    res.json({
      success: true,
      redirectUrl
    });

  } catch (error) {
    console.error('❌ Error changing password:', error);

    await logAuditSecurityEvent({
      eventType: 'PASSWORD_CHANGE_FAILED',
      severity: 'error',
      description: `Password change failed: ${error.message}`,
      userId: req.user.uid,
      metadata: {
        error: error.message
      }
    });

    res.status(500).json({
      success: false,
      error: 'Failed to change password',
      code: 'INTERNAL_SERVER_ERROR'
    });
  }
});

// ========== END USER MANAGEMENT ENDPOINTS ==========
};
