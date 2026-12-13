'use strict';

/**
 * Authentication: logout, Firebase ID-token exchange and MFA status. Extracted from server.js.
 * Sign-in itself happens in the browser with the Firebase SDK (the old /api/login custom-token
 * endpoint was removed, audit S-04). Session minting/lookup lives in src/lib/sessions.cjs and arrives through ctx.
 */

const { MFA_REQUIRED_RESPONSE } = require('../lib/mfaPolicy.cjs');
const secondStepRoutes = require('./secondStep.cjs');

module.exports = function register(app, ctx) {
  const {
    admin,
    createSession,
    db,
    destroySession,
    guestSubmissions,
    getLocationFromIP,
    invalidateSessionCache,
    isAdminOrCompliance,
    isMfaMissingFor,
    logAction,
    logger,
    normalizeRole,
    requireAuth,
    resolveAssignedClaimCollections,
    staffEmailTwoStep,
  } = ctx;
  const { beginSecondStep } = secondStepRoutes.helpers(ctx);

// ============= AUTHENTICATION BACKEND ENDPOINTS =============

app.post('/api/logout', async (req, res) => {
  const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    path: '/'
  };
  const candidates = [req.cookies?.__session];
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    candidates.push(authHeader.substring(7));
  }
  for (const candidate of candidates) {
    if (candidate) {
      invalidateSessionCache(candidate);
      await destroySession(candidate);
    }
  }
  res.clearCookie('__session', cookieOptions);
  res.json({ success: true });
});

// The browser signs in with the Firebase SDK and sends the ID token here; the backend verifies it,
// logs the sign-in and mints an opaque session (cookie, with a Bearer copy for blocked cookies).
app.post('/api/exchange-token', async (req, res) => {
  // Skip general logging - this endpoint has its own detailed logging
  req.skipGeneralLogging = true;
  
  try {
    console.log('🔄 Token exchange request received from origin:', req.headers.origin);
    console.log('🔄 Request headers:', {
      'user-agent': req.headers['user-agent'],
      'content-type': req.headers['content-type'],
      'x-timestamp': req.headers['x-timestamp']
    });

    const { idToken } = req.body;
    
    if (!idToken) {
      console.error('❌ Token exchange failed: ID token is required');
      return res.status(400).json({ error: 'ID token is required' });
    }

    console.log('🔍 Verifying Firebase ID token...');
    
    // Verify the Firebase ID token (revoked tokens and disabled accounts are refused, audit S-05)
    const decodedToken = await admin.auth().verifyIdToken(idToken, true);
    const email = decodedToken.email;
    const uid = decodedToken.uid;
    
    console.log('✅ Token verified successfully for user:', email);

    // Forms this person sent as a guest join their account once Firebase says the email is proven.
    if (decodedToken.email_verified && email) {
      await guestSubmissions.claimForVerifiedEmail({ email, uid })
        .catch((error) => console.error('Attaching guest submissions failed:', error.message));
    }
    
    // Get user from Firestore userroles collection
    let userDoc = await db.collection('userroles').doc(uid).get();
    let userData;
    
    if (!userDoc.exists) {
      console.log('⚠️ User not found in userroles collection, checking users collection...');
      
      // Fallback: Check 'users' collection for role
      const usersDoc = await db.collection('users').doc(uid).get();
      
      if (usersDoc.exists) {
        const usersData = usersDoc.data();
        console.log('🔍 Found user in users collection with role:', usersData.role);
        
        // `users/{uid}` is client-writable, so its role is never trusted (audit S-01): copying it
        // let any free account make itself a broker. The account starts as `default`; any other
        // role it claimed is kept as a request for an admin to grant in user management.
        const claimedRole = normalizeRole(usersData.role || 'default');
        userData = {
          name: usersData.name || usersData.displayName || email.split('@')[0],
          email: email,
          role: 'default',
          phone: usersData.phone || null,
          dateCreated: new Date(),
          dateModified: new Date(),
          lastActivity: Date.now()
        };
        if (claimedRole !== 'default') {
          userData.roleRequest = { role: claimedRole, status: 'pending', source: 'users-collection', requestedAt: new Date() };
          if (claimedRole === 'broker') userData.brokerRequest = { status: 'pending', requestedAt: new Date() };
          console.warn('⚠️ Role claimed in users collection not granted; recorded for admin review:', { uid, claimedRole });
        }

        await db.collection('userroles').doc(uid).set(userData);
        console.log('✅ Created userroles document with role: default');
      } else {
        console.error('❌ User not found in userroles or users collection:', uid);
        return res.status(401).json({ error: 'User not found. Please contact administrator.' });
      }
    } else {
      userData = userDoc.data();
    }

    if (userData.disabled === true) {
      return res.status(403).json({ error: 'Account disabled', message: 'Your account has been disabled. Please contact an administrator.' });
    }
    
    // A temporary password stops working when it expires (audit S-16): the expiry was written
    // when the password was issued but never checked.
    const accountDoc = await db.collection('users').doc(uid).get().catch(() => null);
    const account = accountDoc?.exists ? accountDoc.data() : {};
    const tempExpiry = account.temporaryPasswordExpiresAt?.toMillis?.();
    if (account.mustChangePassword === true && tempExpiry && tempExpiry < Date.now()) {
      return res.status(403).json({
        success: false,
        code: 'TEMPORARY_PASSWORD_EXPIRED',
        error: 'Your temporary password has expired. Please ask an administrator to send you a new one.',
        message: 'Your temporary password has expired. Please ask an administrator to send you a new one.'
      });
    }

    // Staff roles listed in MFA_REQUIRED_ROLES get no session without a second factor (audit S-04).
    // The browser shows the set-up screen on this code; the factor is enrolled with the Firebase SDK.
    const secondFactor = decodedToken.firebase?.sign_in_second_factor || null;
    if (isMfaMissingFor(userData.role, secondFactor)) {
      console.log('🔐 Token exchange refused: two-step sign-in required for', email);
      return res.status(403).json({ ...MFA_REQUIRED_RESPONSE, success: false, requireMFAEnrollment: true });
    }

    // Staff then owe the emailed sign-in code (STAFF_EMAIL_2FA, on by default): the session is
    // minted as 'pending', and requireAuth refuses it on every other route until the code is right.
    // A remembered device on this browser skips the code.
    const authTime = decodedToken.auth_time || null;
    let secondStep = null;
    let secondStepBody = null;
    if (await staffEmailTwoStep.isPending({ uid, role: normalizeRole(userData.role), authTime, secondFactor })) {
      const outcome = await beginSecondStep(req, { uid, email, authTime });
      if (!outcome.passed) {
        secondStep = 'pending';
        secondStepBody = {
          method: 'email',
          emailHint: outcome.emailHint,
          sent: outcome.sent === true || outcome.alreadySent === true,
          error: outcome.reason ? secondStepRoutes.ERRORS[outcome.reason].error : undefined,
          errorCode: outcome.reason ? secondStepRoutes.ERRORS[outcome.reason].code : undefined,
          retryAfterSeconds: outcome.retryAfterSeconds || 0,
        };
      }
    }

    // Get or create login metadata document
    const loginMetaRef = db.collection('loginMetadata').doc(uid);
    const loginMetaDoc = await loginMetaRef.get();
    
    let loginCount = 1;
    
    if (loginMetaDoc.exists) {
      const metaData = loginMetaDoc.data();
      loginCount = (metaData.loginCount || 0) + 1;
    }
    
    await loginMetaRef.set({
      loginCount: loginCount,
      lastLoginAt: admin.firestore.FieldValue.serverTimestamp(),
      email: email,
      role: userData.role
    }, { merge: true });
    
    // ✅ CRITICAL: Update lastActivity in userroles to prevent immediate session expiration
    await db.collection('userroles').doc(uid).update({
      lastActivity: Date.now()
    }).catch(err => logger.error('Failed to update lastActivity on login:', err));
    
    console.log('✅ Login #' + loginCount + ' for user:', email);
    
    // Log successful login (token exchange)
    const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
    await logAction({
      action: 'login', // Changed from 'login-success' for consistency
      actorUid: uid,
      actorDisplayName: userData.name || email.split('@')[0],
      actorEmail: email,
      actorPhone: userData.phone || null,
      actorRole: userData.role,
      targetType: 'user',
      targetId: uid,
      details: { 
        loginMethod: 'token-exchange',
        loginCount: loginCount,
        secondFactor,
        secondStep: secondStep || (staffEmailTwoStep.appliesToRole(normalizeRole(userData.role)) ? 'passed-or-exempt' : 'not-required'),
        success: true
      },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      location: location,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: { loginTimestamp: new Date().toISOString() }
    });
    

    // Set httpOnly session cookie with user UID for subsequent authenticated requests
    // Note: For localhost cross-port (8080 -> 3001), we use 'lax' which works for same-site different ports
    const sessionId = await createSession(uid, req, { secondFactor, authTime, secondStep });
    res.cookie('__session', sessionId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production', // Secure only in production (HTTPS required)
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax', // 'none' required for cross-origin in production
      maxAge: 2 * 60 * 60 * 1000, // 2 hours (reduced from 24 hours for better security)
      path: '/',
      // Don't set domain for localhost - let browser handle it
    });

    console.log('🍪 Session cookie set for UID:', uid);
    console.log('🔧 Cookie config:', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: '2 hours',
      path: '/'
    });

    const assignedClaimCollections = resolveAssignedClaimCollections({
      email,
      role: userData.role,
      assignedClaimCollections: userData.assignedClaimCollections,
      claimAccessAll: userData.claimAccessAll
    });

    res.json({
      success: true,
      role: userData.role,
      user: { uid, email, displayName: userData.name },
      loginCount: loginCount,
      assignedClaimCollections,
      claimAccessAll: userData.claimAccessAll === true,
      ...(secondStepBody ? { secondStepRequired: true, secondStep: secondStepBody } : {})
    });

  } catch (error) {
    console.error('Token exchange error:', error);
    if (String(error?.code || '').startsWith('auth/')) {
      // Revoked, expired or disabled-account tokens: the user has to sign in again.
      return res.status(401).json({ error: 'Please sign in again' });
    }
    res.status(500).json({ error: 'Token exchange failed' });
  }
});


// MFA enrollment check endpoint
app.get('/api/auth/mfa-status/:uid', requireAuth, async (req, res) => {
  try {
    const { uid } = req.params;
    
    if (!uid) {
      return res.status(400).json({ error: 'UID is required' });
    }

    if (req.user.uid !== uid && !isAdminOrCompliance(req.user.role)) {
      return res.status(403).json({ error: 'You may only view your own MFA status' });
    }

    // Get user's MFA enrollment status
    const userRecord = await admin.auth().getUser(uid);
    const enrolledFactors = userRecord.multiFactor?.enrolledFactors || [];
    
    res.json({
      success: true,
      mfaEnrolled: enrolledFactors.length > 0,
      enrolledFactors: enrolledFactors.map(factor => ({
        uid: factor.uid,
        factorId: factor.factorId,
        displayName: factor.displayName,
        enrollmentTime: factor.enrollmentTime
      }))
    });

  } catch (error) {
    console.error('MFA status check error:', error);
    res.status(500).json({ error: 'Failed to check MFA status' });
  }
});
};

/**
 * POST /api/register. Registered from a later point in server.js than the routes above (after the
 * verification proxies) because Express registration order is behaviour and is checked against
 * scripts/route-table.baseline.jsonl; moving it would change the route table.
 */
module.exports.signup = function signup(app, ctx) {
  const {
    admin,
    body,
    db,
    getLocationFromIP,
    handleValidationErrors,
    logAction,
  } = ctx;

/**
 * Validation chains for user registration
 */
const validateUserRegistration = [
  body('email')
    .trim()
    .notEmpty().withMessage('Email is required')
    .isEmail().withMessage('Invalid email format')
    .normalizeEmail(),
  
  body('password')
    .notEmpty().withMessage('Password is required')
    .isString().withMessage('Password must be a string')
    .isLength({ min: 8 }).withMessage('Password must be at least 8 characters')
    .matches(/^(?=.*[A-Za-z])(?=.*\d)/)
    .withMessage('Password must contain at least one letter and one number'),
  
  body('displayName')
    .trim()
    .notEmpty().withMessage('Display name is required')
    .isString().withMessage('Display name must be a string')
    .isLength({ min: 2, max: 100 }).withMessage('Display name must be 2-100 characters'),
  
  body('role')
    .optional()
    .trim()
    .isIn(['default', 'user', 'broker', 'claims', 'compliance', 'admin', 'super admin'])
    .withMessage('Invalid role'),
  
  body('dateOfBirth')
    .optional()
    .trim()
    .isISO8601().withMessage('Invalid date format (use YYYY-MM-DD)'),
  
  handleValidationErrors
];


// Register endpoint with event logging
// ✅ VALIDATED: Input validation applied
app.post('/api/register', validateUserRegistration, async (req, res) => {
  try {
    const { email, password, displayName, role = 'user', dateOfBirth, userType } = req.body;

    // Self-registration always yields the default role. The broker role unlocks identity lists,
    // paid bulk verification, NEM-branded outreach email and every company's CAC files, so a
    // broker sign-up is recorded as a request that an admin grants from user management.
    const actualRole = 'default';
    const brokerRequested = userType === 'broker';

    // Create user in Firebase Auth
    const userRecord = await admin.auth().createUser({
      email: email,
      password: password,
      displayName: displayName,
      emailVerified: false
    });

    // Set role in userroles collection with date of birth
    const userRoleData = {
      email: email,
      role: actualRole, // Use the determined role
      displayName: displayName,
      name: displayName,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    };
    if (brokerRequested) {
      userRoleData.brokerRequest = { status: 'pending', requestedAt: admin.firestore.FieldValue.serverTimestamp() };
    }

    // Add date of birth if provided
    if (dateOfBirth) {
      userRoleData.dateOfBirth = dateOfBirth;
    }
    
    await db.collection('userroles').doc(userRecord.uid).set(userRoleData);

    // Initialize login metadata
    await db.collection('loginMetadata').doc(userRecord.uid).set({
      loginCount: 0,
      email: email,
      role: actualRole, // Use the determined role
      lastLoginAt: null,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });

    // 📝 LOG THE REGISTRATION EVENT
    const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
    await logAction({
      action: 'register',
      actorUid: userRecord.uid,
      actorDisplayName: displayName,
      actorEmail: email,
      actorRole: actualRole, // Use the determined role
      targetType: 'user',
      targetId: userRecord.uid,
      details: {
        registrationMethod: 'email-password',
        assignedRole: actualRole, // Use the determined role
        userType: userType || 'regular' // Log the userType for audit
      },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      location: location,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: {
        registrationTimestamp: new Date().toISOString()
      }
    });

    res.status(201).json({ 
      success: true,
      message: 'User registered successfully',
      brokerApprovalPending: brokerRequested,
      user: {
        uid: userRecord.uid,
        email: userRecord.email,
        displayName: userRecord.displayName
      }
    });

  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});
};
