'use strict';

/**
 * Authentication: logout, Firebase ID-token exchange and MFA status. Extracted from server.js.
 * Sign-in itself happens in the browser with the Firebase SDK (the old /api/login custom-token
 * endpoint was removed, audit S-04). Session minting/lookup lives in src/lib/sessions.cjs and arrives through ctx.
 */

const { MFA_REQUIRED_RESPONSE } = require('../lib/mfaPolicy.cjs');
const { SESSION_MAX_AGE_MS } = require('../lib/sessions.cjs');
const { temporaryPasswordState } = require('../../server-utils/staffInvites.cjs');
const secondStepRoutes = require('./secondStep.cjs');
const {
  AUTH_ACTIONS,
  authEvent,
  blockedSignInReason,
  cleanEmail,
  failedSignInReason,
} = require('../../server-utils/authEvents.cjs');

module.exports = function register(app, ctx) {
  const {
    admin,
    allowMissingSecondFactor = (_req, _res, next) => next(),
    authEventLimiter = (_req, _res, next) => next(),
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
    resolveSession,
  } = ctx;
  const { beginSecondStep } = secondStepRoutes.helpers(ctx);

/** Writes one sign-in/sign-out event; a logging failure never changes the answer. */
const recordAuthEvent = async (req, fields) => {
  try {
    const location = await getLocationFromIP(req.ipData?.raw || '0.0.0.0');
    await logAction(authEvent({ req, location, ...fields }));
  } catch (error) {
    console.error('Could not record the sign-in event:', error.message);
  }
};

/** Who a sign-out belongs to: the Firebase ID token if one was sent, else the server session. */
async function whoIsSigningOut(req) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = await admin.auth().verifyIdToken(authHeader.substring(7));
      return { uid: decoded.uid, email: decoded.email || null };
    } catch { /* not an ID token, or expired: fall back to the cookie */ }
  }
  const sessionId = req.cookies?.__session;
  if (sessionId && typeof resolveSession === 'function') {
    const session = await resolveSession(sessionId).catch(() => null);
    if (session?.uid) return { uid: session.uid, email: null };
  }
  return null;
}

const PASS_CARRY_WINDOW_MS = 10 * 60 * 1000;
async function carriesPassAfterPasswordChange(req, { uid, account, authTime }) {
  const changedAt = account?.passwordChangedAt?.toMillis?.();
  if (!changedAt || Date.now() - changedAt > PASS_CARRY_WINDOW_MS) return false;
  if (authTime * 1000 < changedAt - 60 * 1000) return false; // a sign-in from before the change
  const sessionId = req.cookies?.__session;
  if (!sessionId || typeof resolveSession !== 'function') return false;
  const session = await resolveSession(sessionId).catch(() => null);
  if (!session || session.uid !== uid || session.secondStep === 'pending') return false;
  if (session.secondFactor) return true;
  return session.authTime ? staffEmailTwoStep.hasPass(uid, session.authTime) : false;
}

async function withProfile(who) {
  if (!who?.uid) return who;
  const doc = await db.collection('userroles').doc(who.uid).get().catch(() => null);
  const data = doc?.exists ? doc.data() : {};
  return { uid: who.uid, email: who.email || data.email || null, name: data.name || null, role: data.role ? normalizeRole(data.role) : null };
}

// ============= AUTHENTICATION BACKEND ENDPOINTS =============

app.post('/api/logout', async (req, res) => {
  // Logged here with the person's name; the general request log only saw an anonymous POST.
  req.skipGeneralLogging = true;
  const signedOut = await withProfile(await whoIsSigningOut(req).catch(() => null)).catch(() => null);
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
  // A sign-out with no session left (already expired) is not an event worth a row.
  if (signedOut?.uid) await recordAuthEvent(req, { action: AUTH_ACTIONS.LOGOUT, user: signedOut });
  res.json({ success: true });
});

/**
 * POST /api/public/auth-events: what only the browser knows, because Firebase checks passwords
 * there: a sign-in that failed (wrong password, unknown email, wrong two-step code) and a password
 * reset finished from the emailed link. Takes the email typed and Firebase's error code, nothing
 * else; a password sent by mistake is ignored. Limited per network (authEventLimiter).
 */
app.post('/api/public/auth-events', authEventLimiter, async (req, res) => {
  req.skipGeneralLogging = true;
  const type = String(req.body?.type || '');
  const email = cleanEmail(req.body?.email);
  if (!email || !['sign-in-failed', 'password-reset-completed'].includes(type)) {
    return res.status(400).json({ error: 'Unknown event' });
  }
  if (type === 'sign-in-failed') {
    await recordAuthEvent(req, {
      action: AUTH_ACTIONS.FAILED_LOGIN,
      email,
      reason: failedSignInReason(req.body?.code),
      details: { loginMethod: req.body?.method === 'two-step' ? 'two-step-code' : 'password', reportedBy: 'browser' },
    });
  } else {
    await recordAuthEvent(req, {
      action: AUTH_ACTIONS.PASSWORD_RESET_COMPLETED,
      email,
      details: { method: 'emailed-link', reportedBy: 'browser' },
    });
  }
  return res.status(202).json({ success: true });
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
        await recordAuthEvent(req, { action: AUTH_ACTIONS.LOGIN_BLOCKED, user: { uid, email }, reason: blockedSignInReason('USER_NOT_FOUND') });
        return res.status(401).json({ error: 'User not found. Please contact administrator.' });
      }
    } else {
      userData = userDoc.data();
    }

    const signedInUser = { uid, email, name: userData.name || null, role: normalizeRole(userData.role), phone: userData.phone || null };
    if (userData.disabled === true) {
      await recordAuthEvent(req, { action: AUTH_ACTIONS.LOGIN_BLOCKED, user: signedInUser, reason: blockedSignInReason('ACCOUNT_DISABLED') });
      return res.status(403).json({ error: 'Account disabled', message: 'Your account has been disabled. Please contact an administrator.' });
    }
    
    // A temporary password stops working when it expires (audit S-16): the expiry was written
    // when the password was issued but never checked.
    const accountDoc = await db.collection('users').doc(uid).get().catch(() => null);
    const account = accountDoc?.exists ? accountDoc.data() : {};
    const tempExpiry = account.temporaryPasswordExpiresAt?.toMillis?.();
    const mustChangePassword = account.mustChangePassword === true || userData.mustChangePassword === true;
    // Staff added from "Add staff": the temporary password's expiry is kept with its hash.
    const invite = mustChangePassword
      ? await db.collection('staffInvites').doc(uid).get().then((d) => (d.exists ? d.data() : null)).catch(() => null)
      : null;
    const inviteExpired = temporaryPasswordState(invite) === 'expired';
    if (mustChangePassword && ((tempExpiry && tempExpiry < Date.now()) || inviteExpired)) {
      await recordAuthEvent(req, { action: AUTH_ACTIONS.LOGIN_BLOCKED, user: signedInUser, reason: blockedSignInReason('TEMPORARY_PASSWORD_EXPIRED') });
      logAction({
        action: 'staff-temp-password-expired',
        actorUid: uid, actorEmail: email, actorRole: userData.role,
        targetType: 'user', targetId: uid, details: { at: 'sign-in' },
        ipMasked: req.ipData?.masked, ipHash: req.ipData?.hash, userAgent: req.headers['user-agent'] || 'Unknown',
      });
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
    // A first sign-in with a temporary password gets a session that can only change the password
    // (requireAuth refuses everything else); the two-step check applies once they have.
    if (!mustChangePassword && isMfaMissingFor(userData.role, secondFactor)) {
      console.log('🔐 Token exchange refused: two-step sign-in required for', email);
      await recordAuthEvent(req, { action: AUTH_ACTIONS.LOGIN_BLOCKED, user: signedInUser, reason: blockedSignInReason('MFA_REQUIRED') });
      return res.status(403).json({ ...MFA_REQUIRED_RESPONSE, success: false, requireMFAEnrollment: true });
    }

    // Staff then owe the emailed sign-in code (STAFF_EMAIL_2FA, on by default): the session is
    // minted as 'pending', and requireAuth refuses it on every other route until the code is right.
    // A remembered device on this browser skips the code.
    const authTime = decodedToken.auth_time || null;
    let secondStep = null;
    let secondStepBody = null;
    // Signing in again right after a password change, in a browser whose session already passed
    // the code: the change ended the old Firebase sign-in (and forgot remembered devices), and the
    // browser signs in again with the new password. That sign-in keeps the pass rather than
    // emailing a second code within minutes.
    if (authTime && await carriesPassAfterPasswordChange(req, { uid, account, authTime })) {
      await staffEmailTwoStep.grantPass(uid, authTime, 'password-change').catch(() => {});
    }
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
    
    // One "login" row per sign-in that got a session.
    await recordAuthEvent(req, {
      action: AUTH_ACTIONS.LOGIN,
      user: signedInUser,
      details: { loginMethod: decodedToken.firebase?.sign_in_provider || 'password', loginCount, secondFactor, secondStep: secondStep || (staffEmailTwoStep.appliesToRole(normalizeRole(userData.role)) ? 'passed-or-exempt' : 'not-required') },
    });
    

    // Set httpOnly session cookie with user UID for subsequent authenticated requests
    // Note: For localhost cross-port (8080 -> 3001), we use 'lax' which works for same-site different ports
    const sessionId = await createSession(uid, req, { secondFactor, authTime, secondStep });
    res.cookie('__session', sessionId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production', // Secure only in production (HTTPS required)
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax', // 'none' required for cross-origin in production
      // The session's absolute limit (src/lib/sessions.cjs); it ends sooner after 2 idle hours.
      maxAge: SESSION_MAX_AGE_MS,
      path: '/',
      // Don't set domain for localhost - let browser handle it
    });

    console.log('🍪 Session cookie set for UID:', uid);
    console.log('🔧 Cookie config:', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: '12 hours (2 hours idle)',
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
      mustChangePassword,
      assignedClaimCollections,
      claimAccessAll: userData.claimAccessAll === true,
      ...(secondStepBody ? { secondStepRequired: true, secondStep: secondStepBody } : {})
    });

  } catch (error) {
    console.error('Token exchange error:', error);
    if (String(error?.code || '').startsWith('auth/')) {
      // Revoked, expired or disabled-account tokens: the user has to sign in again.
      await recordAuthEvent(req, { action: AUTH_ACTIONS.LOGIN_BLOCKED, reason: blockedSignInReason('INVALID_TOKEN'), details: { firebaseCode: String(error.code) } });
      return res.status(401).json({ error: 'Please sign in again' });
    }
    res.status(500).json({ error: 'Token exchange failed' });
  }
});


// MFA enrollment check endpoint
// Answers 200 for a staff member who still has to set up two-step sign-in (mfaRequired: true), so
// the browser's check is not a refused request: that 403 used to land in the events log as a
// warning on every such sign-in and page load.
app.get('/api/auth/mfa-status/:uid', allowMissingSecondFactor, requireAuth, async (req, res) => {
  try {
    const { uid } = req.params;
    
    if (!uid) {
      return res.status(400).json({ error: 'UID is required' });
    }

    const mfaRequired = isMfaMissingFor(req.user.role, req.user.secondFactor);
    // Until the second factor is set up, this route answers only about the caller themself.
    if (req.user.uid !== uid && (mfaRequired || !isAdminOrCompliance(req.user.role))) {
      return res.status(403).json({ error: 'You may only view your own MFA status' });
    }

    // Get user's MFA enrollment status
    const userRecord = await admin.auth().getUser(uid);
    const enrolledFactors = userRecord.multiFactor?.enrolledFactors || [];
    
    res.json({
      success: true,
      mfaRequired,
      ...(mfaRequired ? { code: 'MFA_REQUIRED' } : {}),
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
