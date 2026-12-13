'use strict';

/**
 * Authentication and authorization middleware, role helpers and the short-lived session cache,
 * moved verbatim from server.js. Returned functions keep their names (the route table and the
 * security policy tests identify handlers by name). `sessions` is the store from src/lib/sessions.cjs.
 */
const { parseRequiredRoles, isMfaMissing, MFA_REQUIRED_RESPONSE } = require('../lib/mfaPolicy.cjs');
const { ROLE_SETS } = require('./roleSets.cjs');
const { createStaffEmailTwoStep, SECOND_STEP_REQUIRED_RESPONSE } = require('../lib/staffEmailTwoStep.cjs');

/**
 * Someone signed in with a temporary password from an admin must choose their own before anything
 * else (staffInvites.cjs). Only these paths answer until they do; the flag is mirrored on userroles
 * by the server and users cannot clear it (firestore.rules).
 */
const PASSWORD_CHANGE_PATHS = new Set(['/api/users/change-password']);
const PASSWORD_CHANGE_REQUIRED_RESPONSE = Object.freeze({
  code: 'PASSWORD_CHANGE_REQUIRED',
  error: 'Password change required',
  message: 'Choose your own password before you continue.',
});
const requestPath = (req) => String(req.originalUrl || req.url || req.path || '').split('?')[0];
/** 'blocked' (refuse), 'allowed' (the change itself: skip the two-step check too) or 'none'. */
function passwordChangeGate(userData, req) {
  if (userData?.mustChangePassword !== true) return 'none';
  const path = requestPath(req);
  // The emailed sign-in code comes first, so its routes stay open too.
  return PASSWORD_CHANGE_PATHS.has(path) || path.startsWith('/api/auth/second-step') ? 'allowed' : 'blocked';
}


function createAuthMiddleware({ db, admin, logger, logAuditSecurityEvent, logSecurityEvent, sessions, env = process.env, emailTwoStep = null, sendEmail = null }) {
  const { resolveSession, destroyUserSessions } = sessions;
  // Staff two-step sign-in by emailed code (on unless STAFF_EMAIL_2FA=off). server.js passes the
  // shared instance; tests may let the middleware build its own from `env`.
  const staffEmailTwoStep = emailTwoStep || createStaffEmailTwoStep({
    db,
    env,
    logger,
    logAuditSecurityEvent,
    sendEmail: sendEmail || (async () => { throw new Error('email is not configured'); }),
  });

// ========================================
// SESSION CACHE (to reduce Firestore reads)
// ========================================
const sessionCache = new Map();
// Each instance caches sessions in its own memory. A disable or role change clears this instance's
// cache at once; other instances pick it up when their copy expires, so keep this short (P-08).
const SESSION_CACHE_TTL = 60 * 1000;

/**
 * Resolves a session id to the user's profile (cached briefly). Returns null for unknown,
 * malformed or expired sessions. The returned object always carries `uid`.
 */
async function getCachedSession(sessionToken, db) {
  const now = Date.now();
  const cached = sessionCache.get(sessionToken);
  if (cached && (now - cached.timestamp) < SESSION_CACHE_TTL) {
    return cached.data;
  }
  const session = await resolveSession(sessionToken);
  if (!session) {
    sessionCache.delete(sessionToken);
    return null;
  }
  const { uid } = session;
  const userDoc = await db.collection('userroles').doc(uid).get();
  if (!userDoc.exists) {
    sessionCache.delete(sessionToken);
    return null;
  }
  const userData = { ...userDoc.data(), uid, sessionSecondFactor: session.secondFactor, sessionAuthTime: session.authTime || null };
  sessionCache.set(sessionToken, { data: userData, timestamp: now });
  return userData;
}

/**
 * Invalidate session cache for a specific token
 * @param {string} sessionToken - The session token to invalidate
 */
function invalidateSessionCache(sessionToken) {
  sessionCache.delete(sessionToken);
}

/** Drops every cached session of one user (after a disable or role change). */
function invalidateUserSessionCache(uid) {
  for (const [token, cached] of sessionCache.entries()) {
    if (cached.data?.uid === uid) sessionCache.delete(token);
  }
}

/**
 * Ends every way a user is signed in (audit S-05): Firebase refresh tokens are revoked (ID tokens
 * minted before now fail `verifyIdToken(token, true)`), server sessions are deleted, and this
 * instance's session cache forgets them. Other backend instances may serve a cached session for
 * up to SESSION_CACHE_TTL; the deleted session cannot be resolved again after that.
 */
async function revokeUserAccess(uid) {
  await admin.auth().revokeRefreshTokens(uid);
  await destroyUserSessions(uid);
  invalidateUserSessionCache(uid);
}

/** Profile fields that route handlers need on req.user (claim scope for audit S-06). */
function claimScopeFields(userData) {
  return {
    claimAccessAll: userData.claimAccessAll === true,
    assignedClaimCollections: Array.isArray(userData.assignedClaimCollections) ? userData.assignedClaimCollections : [],
  };
}

function rejectDisabled(res) {
  return res.status(403).json({
    error: 'Account disabled',
    message: 'Your account has been disabled. Please contact an administrator.'
  });
}

/**
 * Clear expired cache entries (run periodically)
 */
function cleanupSessionCache() {
  const now = Date.now();
  for (const [token, cached] of sessionCache.entries()) {
    if ((now - cached.timestamp) >= SESSION_CACHE_TTL) {
      sessionCache.delete(token);
    }
  }
}

// Run cache cleanup every 10 minutes
setInterval(cleanupSessionCache, 10 * 60 * 1000).unref();

// ============= ROLE NORMALIZATION HELPER =============
/**
 * Normalize role strings to standard format for consistent comparison
 * Maps common role variants to canonical values
 */
const normalizeRole = (role) => {
  if (!role) return 'default';
  
  const roleLower = role.toLowerCase().trim();
  
  // Map super admin variants
  if (['superadmin', 'super-admin', 'super_admin', 'super admin'].includes(roleLower)) {
    return 'super admin';
  }
  
  // Map user variants
  if (['user', 'regular'].includes(roleLower)) {
    return 'default';
  }
  
  // Return other roles as-is (admin, compliance, claims, default)
  return roleLower;
};

/**
 * Check if a role is super admin (handles variants)
 */
const isSuperAdmin = (role) => {
  return normalizeRole(role) === 'super admin';
};

/**
 * Check if a role is admin or super admin
 */
const isAdminOrSuperAdmin = (role) => {
  const normalized = normalizeRole(role);
  return normalized === 'admin' || normalized === 'super admin';
};

/**
 * Check if a role is compliance, admin, or super admin
 */
const isAdminOrCompliance = (role) => {
  const normalized = normalizeRole(role);
  return normalized === 'compliance' || normalized === 'admin' || normalized === 'super admin';
};

/**
 * Check if a role is claims, compliance, admin, or super admin
 */
const isClaimsOrAdminOrCompliance = (role) => {
  const normalized = normalizeRole(role);
  return normalized === 'claims' || normalized === 'compliance' || normalized === 'admin' || normalized === 'super admin';
};

// Staff roles listed in MFA_REQUIRED_ROLES must have passed a second factor (audit S-04).
const mfaRequiredRoles = parseRequiredRoles(env.MFA_REQUIRED_ROLES, normalizeRole);
const isMfaMissingFor = (role, secondFactor) => isMfaMissing(normalizeRole(role), secondFactor, mfaRequiredRoles);

// ============= AUTHENTICATION & AUTHORIZATION MIDDLEWARE =============

/**
 * Staff who still owe the emailed sign-in code are refused here, on every authenticated route
 * (the same single enforcement point as S-04), with 403 SECOND_STEP_REQUIRED. Only the second-step
 * endpoints themselves use `requireAuthPendingSecondStep`, which lets such a sign-in through and
 * marks it with `req.secondStepPending`. Logout needs no authentication at all.
 */
async function checkSecondStep(req, res, { secondFactor, authTime, allowPendingSecondStep }) {
  const pending = await staffEmailTwoStep.isPending({ uid: req.user.uid, role: req.user.role, authTime, secondFactor });
  req.user.authTime = authTime || null;
  req.secondStepPending = pending;
  if (pending && !allowPendingSecondStep) {
    res.status(403).json(SECOND_STEP_REQUIRED_RESPONSE);
    return false;
  }
  return true;
}

/**
 * Put before requireAuth on the one route that reports two-step status: there, a staff member who
 * still has to set up two-step sign-in is let through so the route can answer "set it up" with a
 * 200, instead of the 403 every other staff route gives. That 403 was written to the events log
 * as a warning on each such sign-in and page load.
 */
function allowMissingSecondFactor(req, _res, next) {
  req.allowMissingSecondFactor = true;
  next();
}

/**
 * Middleware to require authentication
 * Verifies session cookie OR Firebase ID token and attaches user data to request
 */
const requireAuth = async (req, res, next) => authenticate(req, res, next, { allowPendingSecondStep: false });

/** requireAuth for the sign-in code endpoints only (verify, send again, status). */
const requireAuthPendingSecondStep = async (req, res, next) => authenticate(req, res, next, { allowPendingSecondStep: true });

async function authenticate(req, res, next, { allowPendingSecondStep }) {
  try {
    // Accept session token from cookie OR Authorization header (for localhost cross-port)
    let sessionToken = req.cookies.__session;
    let isFirebaseIdToken = false;
    
    // A Bearer Firebase ID token always wins over a possibly stale __session cookie.
    if (req.headers.authorization) {
      const authHeader = req.headers.authorization;
      if (authHeader.startsWith('Bearer ')) {
        sessionToken = authHeader.substring(7);
        console.log('🔑 Using token from Authorization header (localhost fallback)');
        
        // Try to verify as Firebase ID token first
        try {
          // checkRevoked: tokens of disabled users, and tokens minted before revokeUserAccess, fail.
          const decodedToken = await admin.auth().verifyIdToken(sessionToken, true);
          console.log('✅ Valid Firebase ID token for user:', decodedToken.uid);
          
          // Fetch user data from userroles collection using UID
          const userDoc = await db.collection('userroles').doc(decodedToken.uid).get();
          
          if (!userDoc.exists) {
            console.log('❌ User not found in userroles collection:', decodedToken.uid);
            return res.status(401).json({ 
              error: 'User not found',
              message: 'Your account is not properly configured. Please contact support.'
            });
          }
          
          const userData = userDoc.data();
          if (userData.disabled === true) return rejectDisabled(res);
          
          // Attach user data to request
          req.user = {
            ...userData,
            ...claimScopeFields(userData),
            uid: decodedToken.uid,
            email: decodedToken.email || userData.email,
            role: normalizeRole(userData.role),
            name: userData.name
          };

          req.user.secondFactor = decodedToken.firebase?.sign_in_second_factor || null;
          // Order: the emailed code (checkSecondStep below), then the forced password change, then the rest.
          const tokenGate = passwordChangeGate(userData, req);
          if (tokenGate === 'none' && isMfaMissingFor(req.user.role, req.user.secondFactor) && !req.allowMissingSecondFactor) {
            return res.status(403).json(MFA_REQUIRED_RESPONSE);
          }
          req.authCredential = { type: 'idToken', decodedToken };
          if (!(await checkSecondStep(req, res, {
            secondFactor: decodedToken.firebase?.sign_in_second_factor,
            authTime: decodedToken.auth_time,
            allowPendingSecondStep,
          }))) return;
          if (tokenGate === 'blocked') return res.status(403).json(PASSWORD_CHANGE_REQUIRED_RESPONSE);

          isFirebaseIdToken = true;
          return next();
        } catch (firebaseError) {
          console.log('⚠️ Not a valid Firebase ID token, trying as session token:', firebaseError.message);
          // Prefer the cookie session if one exists; otherwise fall through with the header value.
          if (req.cookies.__session) {
            sessionToken = req.cookies.__session;
          }
        }
      }
    }
    
    if (!sessionToken) {
      console.log('❌ No session token found in cookie or Authorization header');
      
      // Log unauthenticated access attempt
      try {
        await logAuditSecurityEvent({
          eventType: 'unauthenticated_verification_attempt',
          severity: 'medium',
          description: 'Attempted to access protected endpoint without authentication',
          userId: 'anonymous',
          ipAddress: req.ip || req.connection?.remoteAddress || 'unknown',
          metadata: {
            endpoint: req.path,
            method: req.method,
            userAgent: req.headers['user-agent']
          }
        });
      } catch (logError) {
        console.error('Failed to log security event:', logError);
      }
      
      return res.status(401).json({ 
        error: 'Authentication required',
        message: 'Please sign in to access this resource'
      });
    }

    // If we reach here and it's not a Firebase ID token, try as session token
    if (!isFirebaseIdToken) {
      // Get user data from cache or Firestore
      const userData = await getCachedSession(sessionToken, db);
      
      if (!userData) {
        console.log('❌ Auth failed: Invalid session token');
        
        // Log invalid session attempt
        try {
          await logAuditSecurityEvent({
            eventType: 'unauthenticated_verification_attempt',
            severity: 'medium',
            description: 'Attempted to access protected endpoint with invalid session token',
            userId: 'anonymous',
            ipAddress: req.ip || req.connection?.remoteAddress || 'unknown',
            metadata: {
              endpoint: req.path,
              method: req.method,
              userAgent: req.headers['user-agent']
            }
          });
        } catch (logError) {
          console.error('Failed to log security event:', logError);
        }
        
        return res.status(401).json({ 
          error: 'Invalid session',
          message: 'Your session has expired. Please sign in again.'
        });
      }
    }
    
    // ✅ SESSION TIMEOUT CHECK (2 hours of inactivity) - only for session tokens
    if (!isFirebaseIdToken) {
      const SESSION_TIMEOUT = 2 * 60 * 60 * 1000; // 2 hours (increased from 30 minutes)
      const ACTIVITY_UPDATE_INTERVAL = 5 * 60 * 1000; // Only update lastActivity every 5 minutes
      
      // Get user data from cache or Firestore
      const userData = await getCachedSession(sessionToken, db);
      if (userData.disabled === true) {
        invalidateSessionCache(sessionToken);
        return rejectDisabled(res);
      }
      
      // Check timeout if lastActivity exists
      if (userData.lastActivity) {
        const timeSinceLastActivity = Date.now() - userData.lastActivity;
        
        if (timeSinceLastActivity > SESSION_TIMEOUT) {
          logger.warn(`Session expired due to inactivity: ${userData.email}`);
          // Don't delete the userroles document! Just clear the session cookie
          invalidateSessionCache(sessionToken); // Clear from cache
          res.clearCookie('__session', {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
            path: '/'
          });
          return res.status(401).json({ 
            error: 'Session expired',
            message: 'Your session has expired due to inactivity. Please sign in again.'
          });
        }
        
        // Only update lastActivity if it's been more than 5 minutes since last update
        if (timeSinceLastActivity > ACTIVITY_UPDATE_INTERVAL) {
          // Update in background (don't await to avoid slowing down requests)
          db.collection('userroles').doc(userData.uid).update({
            lastActivity: Date.now()
          }).then(() => {
            // Invalidate cache so next request gets fresh data
            invalidateSessionCache(sessionToken);
          }).catch(err => logger.error('Failed to update lastActivity:', err));
        }
      } else {
        // ✅ MIGRATION: If lastActivity doesn't exist, set it now (for existing sessions)
        logger.info(`Initializing lastActivity for existing session: ${userData.email}`);
        db.collection('userroles').doc(userData.uid).update({
          lastActivity: Date.now()
        }).then(() => {
          invalidateSessionCache(sessionToken);
        }).catch(err => logger.error('Failed to initialize lastActivity:', err));
      }
      
      // Attach user data to request for use in route handlers
      req.user = {
        uid: userData.uid,
        email: userData.email,
        name: userData.name || userData.displayName,
        role: normalizeRole(userData.role),
        rawRole: userData.role, // Keep original for logging
        ...claimScopeFields(userData)
      };

      req.user.secondFactor = userData.sessionSecondFactor || null;
      // Order: the emailed code (checkSecondStep below), then the forced password change, then the rest.
      const sessionGate = passwordChangeGate(userData, req);
      if (sessionGate === 'none' && isMfaMissingFor(req.user.role, req.user.secondFactor) && !req.allowMissingSecondFactor) {
        return res.status(403).json(MFA_REQUIRED_RESPONSE);
      }
      req.authCredential = { type: 'session', sessionId: sessionToken };
      if (!(await checkSecondStep(req, res, {
        secondFactor: userData.sessionSecondFactor,
        authTime: userData.sessionAuthTime,
        allowPendingSecondStep,
      }))) return;
      if (sessionGate === 'blocked') return res.status(403).json(PASSWORD_CHANGE_REQUIRED_RESPONSE);

      console.log('✅ Auth success:', req.user.email, 'Role:', req.user.role);
    }
    // If Firebase ID token was used, req.user is already set above
    
    next();
    
  } catch (error) {
    console.error('Auth middleware error:', error);
    return res.status(500).json({ 
      error: 'Authentication error',
      message: 'An error occurred while verifying your session'
    });
  }
}

/**
 * Middleware to require specific roles
 * Must be used after requireAuth
 * Usage: requireRole('admin', 'super admin')
 */
/**
 * Customer forms may be submitted without an account. When the request carries a `guest`
 * identity and no credentials, the form is stored as a guest's (no account is made); any request that
 * does carry credentials goes through the normal requireAuth path so a stale cookie or token
 * is never silently downgraded to a guest.
 */
const requireAuthOrGuest = (req, res, next) => {
  const hasCredentials = Boolean(req.cookies?.__session) || Boolean(req.headers.authorization);
  const guest = req.body?.guest;
  if (!hasCredentials && guest && typeof guest === 'object') {
    req.user = null;
    return next();
  }
  return requireAuth(req, res, next);
};

/** Attaches req.user when credentials are sent; requests without any continue as guests. */
const optionalAuth = (req, res, next) => {
  const hasCredentials = Boolean(req.cookies?.__session) || Boolean(req.headers.authorization);
  if (!hasCredentials) {
    req.user = null;
    return next();
  }
  return requireAuth(req, res, next);
};

const requireRole = (...allowedRoles) => {
  const middleware = (req, res, next) => {
    if (!req.user) {
      console.log('❌ Role check failed: No user in request (requireAuth not called?)');
      return res.status(401).json({ 
        error: 'Authentication required',
        message: 'Please sign in to access this resource'
      });
    }

    // Normalize all allowed roles for comparison
    const normalizedAllowedRoles = allowedRoles.map(r => normalizeRole(r));
    const userRole = req.user.role; // Already normalized in requireAuth

    if (!normalizedAllowedRoles.includes(userRole)) {
      console.log('❌ Authorization failed:', req.user.email, 'has role', userRole, 'but needs one of', normalizedAllowedRoles);
      
      // Log authorization failure using audit logger
      logSecurityEvent({
        eventType: 'authorization_failure',
        severity: 'high',
        description: `User ${req.user.email} with role ${userRole} attempted to access resource requiring roles: ${allowedRoles.join(', ')}`,
        userId: req.user.uid,
        ipAddress: req.ipData?.masked || 'unknown',
        metadata: {
          requiredRoles: allowedRoles,
          userRole: userRole,
          rawRole: req.user.rawRole,
          email: req.user.email,
          path: req.path,
          method: req.method,
          userAgent: req.headers['user-agent']
        }
      }).catch(err => 
        console.error('Failed to log authorization failure:', err)
      );
      
      return res.status(403).json({ 
        error: 'Insufficient permissions',
        message: 'You do not have permission to access this resource',
        requiredRoles: allowedRoles
      });
    }

    console.log('✅ Authorization success:', req.user.email, 'has required role', userRole);
    next();
  };
  // Exposed so tests can assert authorization policy from the live route table.
  middleware.requiredRoles = allowedRoles;
  middleware.displayName = `requireRole(${allowedRoles.join('|')})`;
  return middleware;
};

/**
 * Middleware to require super admin role
 * Convenience wrapper for requireRole('super admin')
 */
const requireSuperAdmin = requireRole(...ROLE_SETS.superAdmin);

/**
 * Middleware to require admin or super admin role
 */
const requireAdmin = requireRole(...ROLE_SETS.admin);

/**
 * Middleware to require compliance, admin, or super admin role
 */
const requireCompliance = requireRole(...ROLE_SETS.compliance);

/**
 * Middleware to require claims, compliance, admin, or super admin role
 */
const requireClaims = requireRole(...ROLE_SETS.claims);

/**
 * Middleware to require broker, compliance, admin, or super admin role
 * Used for identity collection endpoints
 */
const requireBrokerOrAdmin = requireRole(...ROLE_SETS.brokerOrAdmin);

/**
 * Helper function to check if user can access a specific identity list
 * Brokers can only access their own lists, admins can access all
 */
const canAccessIdentityList = async (userId, userRole, listId) => {
  // Admins, super admins, and compliance can access all lists
  if (isAdminOrSuperAdmin(userRole) || normalizeRole(userRole) === 'compliance') {
    return true;
  }
  
  // Brokers can only access their own lists
  if (normalizeRole(userRole) === 'broker') {
    try {
      const listDoc = await db.collection('identity-lists').doc(listId).get();
      if (!listDoc.exists) {
        return false;
      }
      return listDoc.data().createdBy === userId;
    } catch (error) {
      console.error('Error checking list access:', error);
      return false;
    }
  }
  
  // Other roles cannot access identity lists
  return false;
};

/**
 * Access to one identity entry (and its CAC documents). Staff see all; a broker only entries in
 * lists they created. The entry id is resolved to its list first (audit S-03): passing an entry id
 * straight to canAccessIdentityList denied every broker and checked nothing.
 */
const canAccessIdentityEntry = async (userId, userRole, entryId) => {
  if (isAdminOrSuperAdmin(userRole) || normalizeRole(userRole) === 'compliance') return true;
  if (normalizeRole(userRole) !== 'broker' || typeof entryId !== 'string' || !entryId || entryId.includes('/')) return false;
  try {
    const entry = await db.collection('identity-entries').doc(entryId).get();
    if (!entry.exists || !entry.data().listId) return false;
    return canAccessIdentityList(userId, userRole, entry.data().listId);
  } catch (error) {
    console.error('Error checking identity entry access:', error);
    return false;
  }
};

/**
 * Middleware to check if user owns the resource or is admin
 * Checks if req.user.uid matches the resource's submittedBy field
 */
const requireOwnerOrAdmin = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Admins can access anything
    if (isAdminOrSuperAdmin(req.user.role)) {
      console.log('✅ Admin access granted:', req.user.email);
      return next();
    }

    // For regular users, check ownership
    // This will be used in routes that fetch documents
    req.requireOwnership = true;
    next();
    
  } catch (error) {
    console.error('Owner check error:', error);
    return res.status(500).json({ error: 'Authorization error' });
  }
};

  return {
    allowMissingSecondFactor,
    canAccessIdentityEntry,
    canAccessIdentityList,
    getCachedSession,
    invalidateSessionCache,
    invalidateUserSessionCache,
    revokeUserAccess,
    isAdminOrCompliance,
    isAdminOrSuperAdmin,
    isClaimsOrAdminOrCompliance,
    isMfaMissingFor,
    isSuperAdmin,
    normalizeRole,
    requireAdmin,
    requireAuth,
    requireAuthPendingSecondStep,
    staffEmailTwoStep,
    requireAuthOrGuest,
    optionalAuth,
    requireBrokerOrAdmin,
    requireClaims,
    requireCompliance,
    requireOwnerOrAdmin,
    requireRole,
    requireSuperAdmin,
  };
}

module.exports = { createAuthMiddleware, passwordChangeGate, PASSWORD_CHANGE_REQUIRED_RESPONSE };
