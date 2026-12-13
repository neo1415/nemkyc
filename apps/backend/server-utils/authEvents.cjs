'use strict';

/**
 * Sign-in, sign-out and password events for the staff events log (eventLogs).
 *
 * One entry per thing a person did, in words staff can read: "login" for a sign-in that worked,
 * "failed-login" for a wrong password, "login-blocked" when the password was right but the
 * server refused a session (two-step sign-in not set up, account disabled, ...), "logout", and
 * the password events. Passwords are never logged; a failed sign-in records only the email
 * typed and Firebase's reason code, mapped to a short text.
 */

const AUTH_ACTIONS = Object.freeze({
  LOGIN: 'login',
  FAILED_LOGIN: 'failed-login',
  LOGIN_BLOCKED: 'login-blocked',
  LOGOUT: 'logout',
  PASSWORD_CHANGED: 'password-change',
  PASSWORD_RESET_BY_ADMIN: 'password-reset-by-admin',
  PASSWORD_RESET_REQUESTED: 'password-reset-requested',
  PASSWORD_RESET_COMPLETED: 'password-reset-completed',
});

/** Firebase sign-in error codes the browser may report, and what they mean in plain words. */
const FAILED_SIGN_IN_REASONS = Object.freeze({
  'auth/wrong-password': 'Wrong password',
  'auth/invalid-credential': 'Wrong email or password',
  'auth/invalid-login-credentials': 'Wrong email or password',
  'auth/user-not-found': 'No account with this email',
  'auth/invalid-email': 'Email address not valid',
  'auth/user-disabled': 'Account disabled',
  'auth/too-many-requests': 'Too many tries; sign-in paused for a while',
  'auth/invalid-verification-code': 'Wrong two-step code',
  'auth/missing-password': 'No password typed',
});

/** Why the server refused a session after the password was accepted. */
const BLOCKED_SIGN_IN_REASONS = Object.freeze({
  MFA_REQUIRED: 'Two-step sign-in must be set up first',
  ACCOUNT_DISABLED: 'Account disabled',
  TEMPORARY_PASSWORD_EXPIRED: 'Temporary password expired',
  USER_NOT_FOUND: 'No staff or customer record for this sign-in',
  INVALID_TOKEN: 'Sign-in token not accepted (expired or revoked)',
});

const SEVERITY = Object.freeze({
  [AUTH_ACTIONS.FAILED_LOGIN]: 'warning',
  [AUTH_ACTIONS.LOGIN_BLOCKED]: 'warning',
});

/** A lower-cased email, or null when the text is not one. Never longer than 254 characters. */
function cleanEmail(raw) {
  const email = String(raw === null || raw === undefined ? '' : raw).trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  return email;
}

/** { code, text } for a failed sign-in; unknown codes are kept out of the log as "other". */
function failedSignInReason(code) {
  const key = String(code || '');
  if (Object.prototype.hasOwnProperty.call(FAILED_SIGN_IN_REASONS, key)) {
    return { code: key, text: FAILED_SIGN_IN_REASONS[key] };
  }
  return { code: 'other', text: 'Sign-in did not work' };
}

function blockedSignInReason(code) {
  return { code, text: BLOCKED_SIGN_IN_REASONS[code] || 'Sign-in refused' };
}

/**
 * The logAction() payload for one auth event.
 * @param {object} p
 * @param {string} p.action one of AUTH_ACTIONS
 * @param {object} p.req the Express request (IP, browser)
 * @param {{uid?:string,email?:string,name?:string,role?:string,phone?:string}} [p.user]
 * @param {string} [p.email] the email typed, when there is no known user
 * @param {{code:string,text:string}} [p.reason]
 * @param {object} [p.details] extra details (never a password)
 * @param {string} [p.location]
 * @param {{uid?:string,email?:string}} [p.target] the account acted on, when it is not the actor's own
 */
function authEvent({ action, req, user = null, email = null, reason = null, details = {}, location, target = null }) {
  const actorEmail = user?.email || email || null;
  const event = {
    action,
    severity: SEVERITY[action] || 'info',
    actorUid: user?.uid || null,
    actorDisplayName: user?.name || (actorEmail ? actorEmail.split('@')[0] : null),
    actorEmail,
    actorPhone: user?.phone || null,
    actorRole: user?.role || null,
    targetType: 'user',
    targetId: target?.uid || user?.uid || actorEmail || 'unknown',
    targetName: target ? (target.email || null) : actorEmail,
    details: {
      ...details,
      ...(reason ? { reason: reason.code, reasonText: reason.text } : {}),
      success: action !== AUTH_ACTIONS.FAILED_LOGIN && action !== AUTH_ACTIONS.LOGIN_BLOCKED,
    },
    requestMethod: req?.method || null,
    requestPath: req?.path || null,
    ipMasked: req?.ipData?.masked,
    ipHash: req?.ipData?.hash,
    rawIP: req?.ipData?.raw,
    userAgent: req?.headers?.['user-agent'] || 'Unknown',
    correlationId: req?.correlationId,
  };
  if (location !== undefined) event.location = location;
  return event;
}

module.exports = {
  AUTH_ACTIONS,
  BLOCKED_SIGN_IN_REASONS,
  FAILED_SIGN_IN_REASONS,
  authEvent,
  blockedSignInReason,
  cleanEmail,
  failedSignInReason,
};
