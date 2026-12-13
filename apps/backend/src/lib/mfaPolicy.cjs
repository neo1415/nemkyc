'use strict';

/**
 * Two-step sign-in (MFA) policy for staff (audit S-04).
 *
 * MFA_REQUIRED_ROLES is a comma-separated list of staff roles that must sign in with a second
 * factor, e.g. "super admin,admin". Empty (the default) forces nobody, so the owner can turn it on
 * one role at a time after telling staff. Only staff roles can be listed: brokers and customers
 * are never forced.
 *
 * Firebase puts `firebase.sign_in_second_factor` (e.g. "totp") in the ID token when the user
 * passed a second factor; the backend copies it into the session it mints at /api/exchange-token.
 */

const STAFF_ROLES = ['super admin', 'admin', 'compliance', 'claims'];

function parseRequiredRoles(value, normalizeRole) {
  const roles = new Set();
  for (const raw of String(value || '').split(',')) {
    if (!raw.trim()) continue;
    const role = normalizeRole(raw);
    if (STAFF_ROLES.includes(role)) roles.add(role);
    else console.warn(`MFA_REQUIRED_ROLES: ignoring "${raw.trim()}" (only staff roles can be required)`);
  }
  return roles;
}

/** True when this role must use a second factor and the credential did not carry one. */
function isMfaMissing(role, secondFactor, requiredRoles) {
  return requiredRoles.has(role) && !secondFactor;
}

const MFA_REQUIRED_RESPONSE = Object.freeze({
  code: 'MFA_REQUIRED',
  error: 'Two-step sign-in required',
  message: 'Your role needs two-step sign-in. Set up an authenticator app, then sign in again.',
});

module.exports = { STAFF_ROLES, parseRequiredRoles, isMfaMissing, MFA_REQUIRED_RESPONSE };
