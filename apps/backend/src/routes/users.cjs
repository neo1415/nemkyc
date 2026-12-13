'use strict';

/**
 * User management: list/create/enable/disable users, role and claim-access updates, password reset
 * and change. Extracted verbatim from server.js; helpers used only here travel with it.
 */

const { checkCurrentPassword } = require('../../server-utils/currentPassword.cjs');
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

app.get('/api/users', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    // Verify session cookie
    const authUid = req.user.uid;

    // Get authenticated user's role
    const userDoc = await db.collection('userroles').doc(authUid).get();
    if (!userDoc.exists || !isSuperAdmin(userDoc.data().role)) {
      console.log('❌ Access denied - User role:', userDoc.exists ? userDoc.data().role : 'no doc', 'Normalized:', userDoc.exists ? normalizeRole(userDoc.data().role) : 'N/A');
      return res.status(403).json({ error: 'Forbidden: Super admin access required' });
    }
    console.log('✅ Super admin verified - Role:', userDoc.data().role, 'Normalized:', normalizeRole(userDoc.data().role));

    // Fetch all users from userroles collection
    const usersSnapshot = await db.collection('userroles').get();
    const withSecondFactor = await uidsWithSecondFactor();
    // Staff whose emailed sign-in code a super admin turned off (staff-settings, server-only).
    const emailTwoStepOff = new Set();
    try {
      const settingsSnapshot = await db.collection('staff-settings').get();
      settingsSnapshot.docs.forEach((d) => { if (d.data()?.twoStep?.emailOff === true) emailTwoStepOff.add(d.id); });
    } catch (error) {
      console.error('Could not read two-step settings:', error.message);
    }
    const users = usersSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data(),
      // Lets the screen offer "Turn off two-step sign-in"; null when Firebase Auth could not be read.
      mfaEnrolled: withSecondFactor ? withSecondFactor.has(doc.id) : null,
      emailTwoStepOff: emailTwoStepOff.has(doc.id),
    }));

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

    res.status(200).json({ data: users });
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

// ========== Task 4: Create User Endpoint ==========
/**
 * Create new user account
 * 
 * @route POST /api/users/create
 * @access Super Admin only
 * @rateLimit 10 creations per hour per super admin
 * 
 * Requirements: 1, 2, 3, 4, 5, 6, 7, 21, 23, 26, 27, 28
 */
app.post('/api/users/create', requireAuth, requireSuperAdmin, userCreationRateLimit, [
  body('fullName').trim().notEmpty().withMessage('Full name is required'),
  body('email').trim().isEmail().withMessage('Invalid email format'),
  body('role').trim().isIn(['default', 'broker', 'admin', 'compliance', 'claims', 'super admin']).withMessage('Invalid role'),
  body('claimAccessAll').optional().isBoolean().withMessage('claimAccessAll must be a boolean'),
  body('assignedClaimCollections').optional().isArray().withMessage('assignedClaimCollections must be an array')
], async (req, res) => {
  try {
    // Validate input
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: errors.array()[0].msg,
        code: 'VALIDATION_ERROR'
      });
    }

    const { fullName, email, role, claimAccessAll = false, assignedClaimCollections = [] } = req.body;
    const claimAccessResult = buildUserRoleClaimAccessUpdate(role, { claimAccessAll, assignedClaimCollections });

    if (!claimAccessResult.valid) {
      return res.status(400).json({
        success: false,
        error: claimAccessResult.error || 'Invalid claim access configuration',
        code: 'VALIDATION_ERROR'
      });
    }
    const superAdminId = req.user.uid;
    const superAdminEmail = req.user.email;

    console.log(`👤 User creation initiated by: ${superAdminEmail} (${superAdminId})`);
    console.log(`📝 Creating user: ${fullName} <${email}> with role: ${role}`);

    // Generate secure temporary password
    const temporaryPassword = generateSecurePassword();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000); // 7 days

    let firebaseUser = null;

    try {
      // Step 1: Create Firebase Authentication account
      firebaseUser = await admin.auth().createUser({
        email,
        password: temporaryPassword,
        displayName: fullName,
        emailVerified: false
      });

      console.log(`✅ Firebase Auth account created: ${firebaseUser.uid}`);

      // Step 2: Create Firestore documents atomically
      const batch = db.batch();

      // Create user document
      const userRef = db.collection('users').doc(firebaseUser.uid);
      batch.set(userRef, {
        uid: firebaseUser.uid,
        email,
        name: fullName,
        mustChangePassword: true,
        passwordChangedAt: null,
        temporaryPasswordExpiresAt: admin.firestore.Timestamp.fromDate(expiresAt),
        createdBy: superAdminId,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        disabled: false
      });

      // Create role document
      const roleRef = db.collection('userroles').doc(firebaseUser.uid);
      const roleDocument = {
        uid: firebaseUser.uid,
        email,
        name: fullName,
        role,
        dateCreated: admin.firestore.FieldValue.serverTimestamp(),
        dateModified: admin.firestore.FieldValue.serverTimestamp()
      };

      if (claimAccessResult.shouldInclude) {
        roleDocument.assignedClaimCollections = claimAccessResult.assignedClaimCollections;
        roleDocument.claimAccessAll = claimAccessResult.claimAccessAll;
      }

      batch.set(roleRef, roleDocument);

      await batch.commit();

      console.log(`✅ Firestore documents created for: ${firebaseUser.uid}`);

      // Step 3: Send welcome email (BLOCKING - must succeed for transaction to complete)
      const loginUrl = `${process.env.APP_URL || 'http://localhost:8080'}/signin`;
      const welcome = generateWelcomeEmail({
        fullName,
        email,
        temporaryPassword,
        loginUrl
      });

      // Send email with retry logic - MUST succeed or transaction fails
      const emailResult = await sendEmailWithRetry({
        to: email,
        subject: welcome.subject,
        html: welcome.html,
        text: welcome.text,
        userId: firebaseUser.uid
      });

      // If email failed, throw error to trigger rollback
      if (!emailResult.success) {
        throw new Error(`Email delivery failed: ${emailResult.error}`);
      }

      // Step 4: Log audit event
      await logAuditSecurityEvent({
        eventType: 'USER_CREATED',
        severity: 'info',
        description: `User account created: ${email}`,
        userId: firebaseUser.uid,
        ipAddress: req.ip || req.connection?.remoteAddress,
        metadata: {
          performedBy: superAdminId,
          performedByEmail: superAdminEmail,
          newUserEmail: email,
          newUserName: fullName,
          assignedRole: role,
          temporaryPasswordExpires: expiresAt.toISOString()
        }
      });

      console.log(`✅ User creation complete: ${email}`);

      res.status(200).json({
        success: true,
        user: {
          uid: firebaseUser.uid,
          email,
          role,
          assignedClaimCollections: claimAccessResult.shouldInclude ? claimAccessResult.assignedClaimCollections : null,
          claimAccessAll: claimAccessResult.shouldInclude ? claimAccessResult.claimAccessAll : false
        }
      });

    } catch (error) {
      // Rollback: Delete Firebase Auth account if Firestore operations failed
      if (firebaseUser) {
        try {
          await admin.auth().deleteUser(firebaseUser.uid);
          console.log(`✅ Rolled back Firebase Auth account for ${email}`);

          await logAuditSecurityEvent({
            eventType: 'USER_CREATION_ROLLBACK',
            severity: 'warning',
            description: 'Rolled back Firebase Auth account due to Firestore failure',
            userId: firebaseUser.uid,
            metadata: {
              email,
              error: error.message
            }
          });
        } catch (rollbackError) {
          console.error(`❌ Failed to rollback Firebase Auth account:`, rollbackError);

          await logAuditSecurityEvent({
            eventType: 'ROLLBACK_FAILED',
            severity: 'critical',
            description: 'Failed to rollback Firebase Auth account - manual cleanup required',
            userId: firebaseUser.uid,
            metadata: {
              email,
              originalError: error.message,
              rollbackError: rollbackError.message
            }
          });
        }
      }

      throw error;
    }

  } catch (error) {
    console.error('❌ User creation error:', error);

    // Log failure
    await logAuditSecurityEvent({
      eventType: 'USER_CREATION_FAILED',
      severity: 'warning',
      description: `Failed to create user: ${error.message}`,
      userId: req.user.uid,
      metadata: {
        attemptedEmail: req.body.email,
        error: error.message,
        errorCode: error.code
      }
    });

    // Map Firebase error codes to user-friendly messages
    const errorMessages = {
      'auth/email-already-exists': 'A user with this email already exists',
      'auth/invalid-email': 'The email address is invalid',
      'auth/operation-not-allowed': 'Email/password accounts are not enabled. Please contact support',
      'auth/weak-password': 'Password is too weak. Please use a stronger password'
    };

    // Check if error is email-related
    let errorMessage;
    let statusCode = 500;
    
    if (error.message && error.message.includes('Email delivery failed')) {
      errorMessage = 'Failed to send welcome email. User account was not created. Please check email configuration or try again later.';
      statusCode = 503; // Service Unavailable
    } else if (error.code === 'auth/email-already-exists') {
      errorMessage = errorMessages[error.code];
      statusCode = 409;
    } else {
      errorMessage = errorMessages[error.code] || 'An unexpected error occurred. Please try again or contact support';
    }

    res.status(statusCode).json({
      success: false,
      error: errorMessage,
      code: error.code || 'INTERNAL_SERVER_ERROR'
    });
  }
});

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

// ========== Task 7: Toggle User Status Endpoint ==========
/**
 * Enable or disable user account
 * 
 * @route PUT /api/users/:userId/status
 * @access Super Admin only
 * 
 * Requirements: 18
 */
app.put('/api/users/:userId/status', requireAuth, requireSuperAdmin, [
  param('userId').trim().notEmpty().withMessage('User ID is required'),
  body('disabled').isBoolean().withMessage('Disabled must be a boolean')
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

    const { userId } = req.params;
    const { disabled } = req.body;
    const superAdminId = req.user.uid;

    console.log(`🔒 ${disabled ? 'Disabling' : 'Enabling'} user account: ${userId}`);

    // Get user details
    const userDoc = await db.collection('users').doc(userId).get();
    if (!userDoc.exists) {
      return res.status(404).json({
        success: false,
        error: 'User not found',
        code: 'USER_NOT_FOUND'
      });
    }

    const userData = userDoc.data();

    // Update Firebase Auth account status. The flag is mirrored on userroles so requireAuth and
    // the security rules refuse the account at once; disabling also ends every session (audit S-05).
    await admin.auth().updateUser(userId, { disabled });
    await db.collection('userroles').doc(userId).set({ disabled }, { merge: true });
    if (disabled) {
      await revokeUserAccess(userId);
    } else {
      invalidateUserSessionCache(userId);
    }

    console.log(`✅ User account ${disabled ? 'disabled' : 'enabled'}: ${userId}`);

    // Log audit event
    await logAuditSecurityEvent({
      eventType: 'ACCOUNT_STATUS_CHANGED',
      severity: 'info',
      description: `User account ${disabled ? 'disabled' : 'enabled'}: ${userData.email}`,
      userId,
      metadata: {
        performedBy: superAdminId,
        action: disabled ? 'disable' : 'enable',
        userEmail: userData.email
      }
    });

    res.json({
      success: true
    });

  } catch (error) {
    console.error('❌ Error toggling user status:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update user status',
      code: 'INTERNAL_SERVER_ERROR'
    });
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

// ========== Task 8: Reset User Password Endpoint ==========
/**
 * Reset user password (super admin initiated)
 * 
 * @route POST /api/users/:userId/reset-password
 * @access Super Admin only
 * 
 * Requirements: 19, 22
 */
app.post('/api/users/:userId/reset-password', requireAuth, requireSuperAdmin, [
  param('userId').trim().notEmpty().withMessage('User ID is required')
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

    // Logged below as "Password reset by admin"; the general log called this POST "create user".
    req.skipGeneralLogging = true;
    const { userId } = req.params;
    const superAdminId = req.user.uid;
    const superAdminName = req.user.name;

    console.log(`🔑 Password reset initiated by: ${req.user.email} for user: ${userId}`);

    // Get user details
    const userDoc = await db.collection('users').doc(userId).get();
    if (!userDoc.exists) {
      return res.status(404).json({
        success: false,
        error: 'User not found',
        code: 'USER_NOT_FOUND'
      });
    }

    const userData = userDoc.data();

    // Generate new temporary password
    const temporaryPassword = generateSecurePassword();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    // Update Firebase Auth password
    await admin.auth().updateUser(userId, {
      password: temporaryPassword
    });

    // A new password forgets every remembered device (emailed sign-in code).
    await staffEmailTwoStep?.forgetDevices(userId, { reason: 'password reset by admin', by: superAdminId }).catch((err) => {
      console.error('Password reset: could not forget remembered devices:', err.message);
    });

    // Update Firestore user document
    await db.collection('users').doc(userId).update({
      mustChangePassword: true,
      temporaryPasswordExpiresAt: admin.firestore.Timestamp.fromDate(expiresAt),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });

    console.log(`✅ Password reset for user: ${userId}`);

    // Send password reset email
    const loginUrl = `${process.env.APP_URL || 'http://localhost:5173'}/auth/signin`;
    const resetMail = generatePasswordResetEmail({
      fullName: userData.name,
      email: userData.email,
      temporaryPassword,
      loginUrl,
      resetBy: superAdminName
    });

    sendEmailWithRetry({
      to: userData.email,
      subject: resetMail.subject,
      html: resetMail.html,
      text: resetMail.text,
      userId
    }).catch(error => {
      console.error(`❌ Failed to send password reset email to ${userData.email}:`, error.message);
    });

    // Log audit event
    await logAuditSecurityEvent({
      eventType: 'PASSWORD_RESET_BY_ADMIN',
      severity: 'info',
      description: `Password reset by admin for user: ${userData.email}`,
      userId,
      metadata: {
        performedBy: superAdminId,
        performedByEmail: req.user.email,
        targetUserEmail: userData.email,
        temporaryPasswordExpires: expiresAt.toISOString()
      }
    });
    await Promise.resolve(logAction(authEvent({
      action: AUTH_ACTIONS.PASSWORD_RESET_BY_ADMIN,
      req,
      user: { uid: superAdminId, email: req.user.email, name: superAdminName, role: req.user.role },
      target: { uid: userId, email: userData.email },
      details: { temporaryPasswordExpires: expiresAt.toISOString() },
      location: await getLocationFromIP(req.ipData?.raw || '0.0.0.0'),
    }))).catch(() => {});

    res.json({
      success: true
    });

  } catch (error) {
    console.error('❌ Error resetting password:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to reset password',
      code: 'INTERNAL_SERVER_ERROR'
    });
  }
});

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

    // Check the current password here rather than trusting the browser (audit S-16).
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

    // Update password in Firebase Auth
    await admin.auth().updateUser(userId, {
      password: newPassword
    });

    // Update Firestore user document
    await db.collection('users').doc(userId).update({
      mustChangePassword: false,
      passwordChangedAt: admin.firestore.FieldValue.serverTimestamp(),
      temporaryPasswordExpiresAt: admin.firestore.FieldValue.delete(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });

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
        isFirstTimeChange: req.user.mustChangePassword || false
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
