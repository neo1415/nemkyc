'use strict';

/**
 * Adding staff: who may add which role, the temporary password and its expiry.
 *
 * The temporary password is random, shown once in the invite email and nowhere else. It is set as
 * the account's Firebase password (Firebase stores only a hash) and a scrypt hash of it is kept in
 * the server-only `staffInvites/{uid}` document, so the backend can check it at the forced first
 * change without the Firebase web API key, refuse it once it expires, and forget it once used.
 * The plain value is never stored, logged or returned by the API.
 */

const crypto = require('crypto');
const { departments: STAFF_DEPARTMENTS } = require('../src/config/staffDepartments.json');

/** How long a temporary password works. */
const TEMP_PASSWORD_TTL_MS = 72 * 60 * 60 * 1000;

const STAFF_ROLES = Object.freeze(['claims', 'compliance', 'admin', 'super admin']);

/**
 * Which staff roles each role may add, resend an invite to, reset or deactivate. Only a super
 * admin hands out (or takes away) admin and super admin; user management used to be super admin
 * only, and admins now add and look after claims and compliance staff.
 */
const MANAGEABLE_ROLES = Object.freeze({
  'super admin': STAFF_ROLES,
  admin: Object.freeze(['claims', 'compliance']),
});

function normalizeStaffRole(role) {
  const value = String(role || '').trim().toLowerCase();
  if (['superadmin', 'super-admin', 'super_admin', 'super admin'].includes(value)) return 'super admin';
  return value;
}

const isStaffRole = (role) => STAFF_ROLES.includes(normalizeStaffRole(role));

/** Roles `actorRole` may add, in the order the dialog lists them. */
function rolesManageableBy(actorRole) {
  return [...(MANAGEABLE_ROLES[normalizeStaffRole(actorRole)] || [])];
}

function canManageStaffRole(actorRole, targetRole) {
  return rolesManageableBy(actorRole).includes(normalizeStaffRole(targetRole));
}

/** The department as listed (any letter case in), or null when it is not on the list. */
function normalizeDepartment(value) {
  const wanted = String(value || '').trim().toLowerCase();
  return STAFF_DEPARTMENTS.find((d) => d.toLowerCase() === wanted) || null;
}

// No 0/O, 1/l/I: the password is read from an email and typed by hand.
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const ALPHABET = UPPER + LOWER + DIGITS;

/**
 * Twelve random characters in three groups, e.g. "Hk7q-Pm4x-Tz9b" (about 69 bits). Always has an
 * upper-case letter, a lower-case letter and a number, so it passes the password rule.
 */
function generateTemporaryPassword(randomInt = crypto.randomInt) {
  for (;;) {
    let chars = '';
    for (let i = 0; i < 12; i += 1) chars += ALPHABET[randomInt(0, ALPHABET.length)];
    if (/[A-Z]/.test(chars) && /[a-z]/.test(chars) && /[0-9]/.test(chars)) {
      return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
    }
  }
}

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

function hashTemporaryPassword(password, salt = crypto.randomBytes(16)) {
  const saltBuf = Buffer.isBuffer(salt) ? salt : Buffer.from(salt, 'hex');
  const hash = crypto.scryptSync(String(password), saltBuf, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return { algo: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, salt: saltBuf.toString('hex'), hash: hash.toString('hex') };
}

function verifyTemporaryPasswordHash(password, stored) {
  if (!stored || stored.algo !== 'scrypt' || typeof stored.salt !== 'string' || typeof stored.hash !== 'string') return false;
  const expected = Buffer.from(stored.hash, 'hex');
  const actual = crypto.scryptSync(String(password), Buffer.from(stored.salt, 'hex'), expected.length,
    { N: stored.N || SCRYPT.N, r: stored.r || SCRYPT.r, p: stored.p || SCRYPT.p });
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

const toMillis = (value) => {
  if (value == null) return null;
  if (typeof value === 'number') return value;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
};

/** The fields a new temporary password writes to `staffInvites/{uid}` (the hash, never the value). */
function buildTemporaryPasswordRecord(password, { now = Date.now(), issuedBy = null, ttlMs = TEMP_PASSWORD_TTL_MS } = {}) {
  return {
    tempPassword: hashTemporaryPassword(password),
    issuedAt: now,
    expiresAt: now + ttlMs,
    issuedBy,
  };
}

/** 'none' (no temporary password waiting), 'active' or 'expired'. */
function temporaryPasswordState(invite, now = Date.now()) {
  if (!invite || !invite.tempPassword) return 'none';
  const expiresAt = toMillis(invite.expiresAt);
  return expiresAt != null && expiresAt <= now ? 'expired' : 'active';
}

/** { ok: true } or { ok: false, reason: 'none' | 'expired' | 'wrong' }. Expiry is checked first. */
function checkTemporaryPassword(password, invite, now = Date.now()) {
  const state = temporaryPasswordState(invite, now);
  if (state !== 'active') return { ok: false, reason: state };
  return verifyTemporaryPasswordHash(password, invite.tempPassword) ? { ok: true } : { ok: false, reason: 'wrong' };
}

/** "Wednesday 16 December 2026 at 14:05" in Lagos time, for the email. */
function formatExpiry(ms) {
  const d = new Date(ms);
  const weekday = d.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'Africa/Lagos' });
  const date = `${weekday} ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' })}`;
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' });
  return `${date} at ${time}`;
}

/** A plain reason for a failed send, without addresses or server details. */
function describeSendFailure(result) {
  if (result?.suppressed) return 'This address is blocked by the email settings.';
  return 'The email server did not accept the message.';
}

module.exports = {
  STAFF_DEPARTMENTS,
  STAFF_ROLES,
  MANAGEABLE_ROLES,
  TEMP_PASSWORD_TTL_MS,
  normalizeStaffRole,
  isStaffRole,
  rolesManageableBy,
  canManageStaffRole,
  normalizeDepartment,
  generateTemporaryPassword,
  hashTemporaryPassword,
  verifyTemporaryPasswordHash,
  buildTemporaryPasswordRecord,
  temporaryPasswordState,
  checkTemporaryPassword,
  formatExpiry,
  describeSendFailure,
  toMillis,
};
