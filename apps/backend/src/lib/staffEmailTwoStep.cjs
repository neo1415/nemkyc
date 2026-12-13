'use strict';

/**
 * Two-step sign-in for staff by emailed code (the default second step; TOTP stays an optional
 * alternative, see mfaPolicy.cjs).
 *
 * A "sign-in" is one Firebase password sign-in: the user's uid plus the ID token's `auth_time`
 * (seconds). That moment stays the same in every ID token Firebase refreshes from it, and the
 * server session minted at /api/exchange-token records it too, so both credential types
 * (Bearer ID token and `__session` cookie) are checked against the same record: a "pass" for
 * (uid, auth_time), written once the code is right or a remembered device is shown. A new password
 * sign-in has a new auth_time and needs its own pass.
 *
 * Firestore (server only; firestore.rules has no match block for these, so clients are refused):
 *   staff-second-step-codes/{uid}      the one live code: HMAC only, expiry, tries, recent sends
 *   staff-second-step-passes/{uid_t}   sign-ins that passed the second step (expire after 12 hours)
 *   staff-remembered-devices/{sha256}  "remember this device" records, revocable
 *   staff-settings/{uid}.twoStep       { emailOff, changedBy, changedBySelf, changedAt }: the person's
 *                                      own choice (settings page) or a super admin's (users table)
 *
 * STAFF_EMAIL_2FA=off (emergency kill switch) turns all of this off: staff sign in with their
 * password only (TOTP via MFA_REQUIRED_ROLES still applies if set).
 */
const nodeCrypto = require('node:crypto');
const { renderEmail } = require('../../server-utils/emailLayout.cjs');

const STAFF_ROLES = ['super admin', 'admin', 'compliance', 'claims'];

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const RESEND_GAP_MS = 30 * 1000;
const SEND_WINDOW_MS = 15 * 60 * 1000;
const MAX_SENDS_PER_WINDOW = 5;
const PASS_TTL_MS = 12 * 60 * 60 * 1000;
const DEVICE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEVICE_COOKIE = 'nem_trusted_device';
const CACHE_TTL_MS = 60 * 1000;

const COLLECTIONS = Object.freeze({
  codes: 'staff-second-step-codes',
  passes: 'staff-second-step-passes',
  devices: 'staff-remembered-devices',
  settings: 'staff-settings',
});

const SECOND_STEP_REQUIRED_RESPONSE = Object.freeze({
  code: 'SECOND_STEP_REQUIRED',
  error: 'Sign-in code required',
  message: 'Enter the 6-digit code we emailed you to finish signing in.',
});

/** STAFF_EMAIL_2FA: on unless set to off/false/0/no. */
function isSwitchOn(env = process.env) {
  const value = String(env.STAFF_EMAIL_2FA ?? 'on').trim().toLowerCase();
  return !['off', 'false', '0', 'no', 'disabled'].includes(value);
}

/** The key that signs codes and device cookies: derived, never the raw secret. */
function deriveKey(env = process.env) {
  const secret = env.STAFF_2FA_SECRET || env.CSRF_SECRET || env.ENCRYPTION_KEY;
  if (!secret) {
    if (env.NODE_ENV === 'production') throw new Error('CSRF_SECRET (or STAFF_2FA_SECRET) must be set for staff sign-in codes');
    // Local only: codes and remembered devices stop working when the process restarts.
    return nodeCrypto.randomBytes(32);
  }
  return nodeCrypto.createHmac('sha256', String(secret)).update('nem-forms/staff-email-2fa/v1').digest();
}

function generateCode(randomInt = nodeCrypto.randomInt) {
  return String(randomInt(0, 1000000)).padStart(6, '0');
}

function hashCode(key, { uid, authTime, code }) {
  return nodeCrypto.createHmac('sha256', key).update(`code:${uid}:${authTime}:${code}`).digest('hex');
}

function sameHash(a, b) {
  const left = Buffer.from(String(a || ''), 'hex');
  const right = Buffer.from(String(b || ''), 'hex');
  return left.length === 32 && right.length === 32 && nodeCrypto.timingSafeEqual(left, right);
}

/** "jane.doe@nem-insurance.com" -> "j***@nem-insurance.com". */
function maskEmail(email) {
  const [local, domain] = String(email || '').split('@');
  if (!local || !domain) return '';
  return `${local[0]}***@${domain}`;
}

function signDevice(key, { deviceId, uid, expiresAt }) {
  return nodeCrypto.createHmac('sha256', key).update(`device:${deviceId}:${uid}:${expiresAt}`).digest('base64url');
}

function makeDeviceCookie(key, { deviceId, uid, expiresAt }) {
  return `v1.${deviceId}.${uid}.${expiresAt}.${signDevice(key, { deviceId, uid, expiresAt })}`;
}

/** Returns { deviceId, uid, expiresAt } for a well-signed, unexpired cookie, else null. */
function parseDeviceCookie(key, value, now = Date.now()) {
  const parts = String(value || '').split('.');
  if (parts.length !== 5 || parts[0] !== 'v1') return null;
  const [, deviceId, uid, expires, signature] = parts;
  const expiresAt = Number(expires);
  if (!/^[a-f0-9]{32}$/.test(deviceId) || !/^[A-Za-z0-9_-]{1,128}$/.test(uid) || !Number.isFinite(expiresAt)) return null;
  const expected = Buffer.from(signDevice(key, { deviceId, uid, expiresAt }));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !nodeCrypto.timingSafeEqual(expected, given)) return null;
  if (expiresAt <= now) return null;
  return { deviceId, uid, expiresAt };
}

const deviceDocId = (deviceId) => nodeCrypto.createHash('sha256').update(`device:${deviceId}`).digest('hex');

function deviceCookieOptions(env = process.env, maxAge = DEVICE_TTL_MS) {
  const production = env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure: production, // http://localhost cannot carry a Secure cookie; production is HTTPS.
    sameSite: production ? 'none' : 'lax', // Same as __session: the app and the API are on different sites.
    maxAge,
    path: '/api',
  };
}

/** The sign-in code email, in the shared layout. */
function codeEmail({ code, name }) {
  const mail = renderEmail({
    title: 'Your sign-in code',
    preheader: `${code} is your NEM Forms sign-in code. It works for 10 minutes.`,
    greeting: name ? `Hello ${name},` : 'Hello,',
    blocks: [
      { p: 'Use this code to finish signing in to NEM Forms:' },
      { facts: [['Sign-in code', code, { mono: true }]] },
      { p: 'It works once, for 10 minutes.' },
      { small: 'If you did not just try to sign in, someone may know your password. Change it from Settings and tell IT.' },
    ],
    footer: 'You get this email because two-step sign-in is on for NEM Forms staff accounts.',
  });
  return { subject: 'Your NEM Forms sign-in code', ...mail };
}

function createStaffEmailTwoStep({
  db,
  env = process.env,
  sendEmail,
  logAuditSecurityEvent = async () => {},
  logger = console,
  now = () => Date.now(),
  randomInt = nodeCrypto.randomInt,
}) {
  const key = deriveKey(env);
  const enabled = isSwitchOn(env);
  const exposeCodeInLog = env.NODE_ENV !== 'production';
  const passCache = new Map(); // `${uid}:${authTime}` -> expiresAt
  const exemptCache = new Map(); // uid -> { value, at }

  if (!enabled) {
    logger.warn?.('STAFF_EMAIL_2FA=off: staff sign in with their password only. Turn it back on once email works.');
  }

  const audit = (eventType, severity, description, userId, metadata = {}) =>
    Promise.resolve(logAuditSecurityEvent({ eventType, severity, description, userId, metadata })).catch(() => {});

  const appliesToRole = (role) => enabled && STAFF_ROLES.includes(role);
  const passId = (uid, authTime) => `${uid}_${authTime}`;

  async function isExempt(uid) {
    const cached = exemptCache.get(uid);
    if (cached && now() - cached.at < CACHE_TTL_MS) return cached.value;
    const snap = await db.collection(COLLECTIONS.settings).doc(uid).get();
    const value = snap.exists && snap.data()?.twoStep?.emailOff === true;
    exemptCache.set(uid, { value, at: now() });
    return value;
  }

  async function hasPass(uid, authTime) {
    if (!uid || !authTime) return false;
    const cacheKey = `${uid}:${authTime}`;
    const cached = passCache.get(cacheKey);
    if (cached && cached > now()) return true;
    const snap = await db.collection(COLLECTIONS.passes).doc(passId(uid, authTime)).get();
    if (!snap.exists) return false;
    const data = snap.data();
    if (!data || data.uid !== uid || !(data.expiresAt > now())) return false;
    passCache.set(cacheKey, Math.min(data.expiresAt, now() + CACHE_TTL_MS));
    return true;
  }

  async function grantPass(uid, authTime, method) {
    const at = now();
    await db.collection(COLLECTIONS.passes).doc(passId(uid, authTime)).set({ uid, authTime, method, verifiedAt: at, expiresAt: at + PASS_TTL_MS });
    passCache.set(`${uid}:${authTime}`, at + CACHE_TTL_MS);
  }

  /**
   * True when this sign-in still owes the emailed code: the switch is on, the role is staff, the
   * credential carried no TOTP factor, a super admin has not turned it off for this person, and
   * the sign-in has no pass yet.
   */
  async function isPending({ uid, role, authTime, secondFactor }) {
    if (!appliesToRole(role) || secondFactor) return false;
    if (await hasPass(uid, authTime)) return false;
    if (await isExempt(uid)) return false;
    return true;
  }

  /**
   * Makes sure the user has a live code for this sign-in. With `force` (Send a new code) a new
   * one replaces it, within the send limits. Returns
   *   { sent: true, retryAfterSeconds }                 a code went out now
   *   { sent: false, alreadySent: true, retryAfterSeconds } a live code exists (not forced)
   *   { sent: false, reason: 'rate-limited', retryAfterSeconds }
   *   { sent: false, reason: 'send-failed' }
   */
  async function sendCode({ uid, email, name, authTime, force = false, ip = null }) {
    const ref = db.collection(COLLECTIONS.codes).doc(uid);
    const snap = await ref.get();
    const current = snap.exists ? snap.data() : null;
    const at = now();
    const sends = (Array.isArray(current?.sends) ? current.sends : []).filter((t) => at - t < SEND_WINDOW_MS);
    const last = sends.length ? Math.max(...sends) : 0;
    const gapLeft = last ? RESEND_GAP_MS - (at - last) : 0;

    const live = current && current.authTime === authTime && !current.used && current.expiresAt > at && (current.attempts || 0) < MAX_ATTEMPTS;
    if (live && !force) {
      return { sent: false, alreadySent: true, retryAfterSeconds: Math.max(0, Math.ceil(gapLeft / 1000)) };
    }
    if (gapLeft > 0 || sends.length >= MAX_SENDS_PER_WINDOW) {
      const windowLeft = sends.length >= MAX_SENDS_PER_WINDOW ? SEND_WINDOW_MS - (at - Math.min(...sends)) : 0;
      const retryAfterSeconds = Math.ceil(Math.max(gapLeft, windowLeft) / 1000);
      await audit('STAFF_2FA_SEND_RATE_LIMITED', 'medium', `Sign-in code not sent to ${maskEmail(email)}: too many requests`, uid, { retryAfterSeconds, ip });
      return { sent: false, reason: 'rate-limited', retryAfterSeconds };
    }

    const code = generateCode(randomInt);
    await ref.set({
      uid,
      authTime,
      codeHash: hashCode(key, { uid, authTime, code }),
      expiresAt: at + CODE_TTL_MS,
      attempts: 0,
      used: false,
      createdAt: at,
      sends: [...sends, at],
    });

    if (exposeCodeInLog) {
      // Local and emulator testing only; never in production.
      console.log(`[staff-2fa] sign-in code for ${email}: ${code} (NODE_ENV=${env.NODE_ENV || 'unset'}, not logged in production)`);
    }

    const mail = codeEmail({ code, name });
    try {
      const info = await sendEmail(email, mail.subject, { html: mail.html, text: mail.text });
      if (info?.suppressed && !exposeCodeInLog) throw new Error('blocked by the email allow-list/suppression settings');
    } catch (error) {
      // Loud on purpose: staff cannot sign in while this fails. STAFF_EMAIL_2FA=off is the way out.
      logger.error?.(`STAFF SIGN-IN CODE EMAIL FAILED for ${maskEmail(email)}: ${error.message}. Staff cannot finish signing in until email works (emergency switch: STAFF_EMAIL_2FA=off).`);
      console.error(`[staff-2fa] SIGN-IN CODE EMAIL FAILED for ${maskEmail(email)}: ${error.message}`);
      // The failed send does not count against the user's limit.
      await ref.set({ sends }, { merge: true }).catch(() => {});
      await audit('STAFF_2FA_CODE_SEND_FAILED', 'high', `Sign-in code email to ${maskEmail(email)} failed`, uid, { error: String(error.message).slice(0, 200), ip });
      return { sent: false, reason: 'send-failed' };
    }

    await audit('STAFF_2FA_CODE_SENT', 'info', `Sign-in code emailed to ${maskEmail(email)}`, uid, { forced: Boolean(force), ip });
    return { sent: true, retryAfterSeconds: Math.ceil(RESEND_GAP_MS / 1000) };
  }

  /**
   * Checks a typed code for this sign-in. Returns { ok: true } (and writes the pass) or
   * { ok: false, reason: 'wrong' | 'expired' | 'too-many' | 'none', attemptsLeft? }.
   */
  async function verifyCode({ uid, authTime, code, email = '', ip = null }) {
    const ref = db.collection(COLLECTIONS.codes).doc(uid);
    const snap = await ref.get();
    const current = snap.exists ? snap.data() : null;
    const at = now();
    if (!current || current.used || current.authTime !== authTime || !current.codeHash) {
      await audit('STAFF_2FA_CODE_FAILED', 'medium', `Sign-in code check for ${maskEmail(email)}: no code waiting`, uid, { reason: 'none', ip });
      return { ok: false, reason: 'none' };
    }
    if (!(current.expiresAt > at)) {
      await audit('STAFF_2FA_CODE_FAILED', 'medium', `Sign-in code for ${maskEmail(email)} had expired`, uid, { reason: 'expired', ip });
      return { ok: false, reason: 'expired' };
    }
    const attempts = current.attempts || 0;
    if (attempts >= MAX_ATTEMPTS) {
      await audit('STAFF_2FA_CODE_FAILED', 'high', `Sign-in code for ${maskEmail(email)}: too many wrong tries`, uid, { reason: 'too-many', ip });
      return { ok: false, reason: 'too-many' };
    }
    const typed = String(code || '').replace(/\D/g, '');
    const right = typed.length === 6 && sameHash(hashCode(key, { uid, authTime, code: typed }), current.codeHash);
    if (!right) {
      const used = attempts + 1;
      await ref.set({ attempts: used }, { merge: true });
      const attemptsLeft = Math.max(0, MAX_ATTEMPTS - used);
      await audit('STAFF_2FA_CODE_FAILED', attemptsLeft === 0 ? 'high' : 'medium', `Wrong sign-in code for ${maskEmail(email)}`, uid, { reason: attemptsLeft === 0 ? 'too-many' : 'wrong', attemptsLeft, ip });
      return { ok: false, reason: attemptsLeft === 0 ? 'too-many' : 'wrong', attemptsLeft };
    }
    await ref.set({ used: true, usedAt: at, codeHash: null }, { merge: true });
    await grantPass(uid, authTime, 'email');
    await audit('STAFF_2FA_CODE_VERIFIED', 'info', `Sign-in code accepted for ${maskEmail(email)}`, uid, { ip });
    return { ok: true };
  }

  // ---------- remembered devices ----------

  /** Writes a device record and returns the cookie value. */
  async function rememberDevice({ uid, userAgent = '', ip = null, email = '' }) {
    const deviceId = nodeCrypto.randomBytes(16).toString('hex');
    const at = now();
    const expiresAt = at + DEVICE_TTL_MS;
    await db.collection(COLLECTIONS.devices).doc(deviceDocId(deviceId)).set({
      uid, createdAt: at, expiresAt, revoked: false, userAgent: String(userAgent).slice(0, 200), ip,
    });
    await audit('STAFF_2FA_DEVICE_REMEMBERED', 'info', `Device remembered for 30 days for ${maskEmail(email)}`, uid, { ip });
    return makeDeviceCookie(key, { deviceId, uid, expiresAt });
  }

  /**
   * True when the cookie is well signed, belongs to this uid, and its record is live: not revoked,
   * not expired, and made after the user's last password change (`validAfter`, ms; Firebase's
   * tokensValidAfterTime moves on every password change, including a reset done in the browser).
   */
  async function checkDevice(cookieValue, uid, { validAfter = 0 } = {}) {
    const parsed = parseDeviceCookie(key, cookieValue, now());
    if (!parsed || parsed.uid !== uid) return false;
    const snap = await db.collection(COLLECTIONS.devices).doc(deviceDocId(parsed.deviceId)).get();
    if (!snap.exists) return false;
    const record = snap.data();
    if (!record || record.uid !== uid || record.revoked === true || !(record.expiresAt > now())) return false;
    if (validAfter && record.createdAt < validAfter) return false;
    return true;
  }

  async function countDevices(uid) {
    const snap = await db.collection(COLLECTIONS.devices).where('uid', '==', uid).get();
    return snap.docs.filter((d) => d.data().revoked !== true && d.data().expiresAt > now()).length;
  }

  /** Revokes (deletes) every remembered device of one user. Returns how many. */
  async function forgetDevices(uid, { reason = 'user', by = uid } = {}) {
    if (!uid) return 0;
    const snap = await db.collection(COLLECTIONS.devices).where('uid', '==', uid).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
    await audit('STAFF_2FA_DEVICES_FORGOTTEN', 'info', `Remembered devices forgotten (${reason})`, uid, { count: snap.size, reason, performedBy: by });
    return snap.size;
  }

  /**
   * Turns the emailed code on or off for one staff user: by themselves (settings page) or by a
   * super admin (users table). Turning it off also forgets their devices. Audit-logged with who,
   * for whom and when.
   */
  async function setEmailTwoStep(uid, on, { by, byEmail, targetEmail } = {}) {
    const self = by === uid;
    await db.collection(COLLECTIONS.settings).doc(uid).set({
      twoStep: { emailOff: !on, changedBy: by || null, changedBySelf: self, changedAt: now() },
    }, { merge: true });
    exemptCache.delete(uid);
    if (!on) await forgetDevices(uid, { reason: 'two-step turned off', by });
    const who = self ? 'USER' : 'ADMIN';
    await audit(on ? `STAFF_2FA_TURNED_ON_BY_${who}` : `STAFF_2FA_TURNED_OFF_BY_${who}`, on ? 'info' : 'high',
      `Email two-step sign-in turned ${on ? 'on' : 'off'} for ${targetEmail || uid} by ${self ? 'themselves' : byEmail || by}`, uid,
      { performedBy: by, performedByEmail: byEmail, targetUserEmail: targetEmail, changedAt: new Date(now()).toISOString(), self });
  }

  const sweep = setInterval(() => {
    const at = now();
    for (const [k, exp] of passCache) if (exp <= at) passCache.delete(k);
    for (const [k, v] of exemptCache) if (at - v.at >= CACHE_TTL_MS) exemptCache.delete(k);
  }, 10 * 60 * 1000);
  sweep.unref?.();

  return {
    enabled,
    appliesToRole,
    isExempt,
    isPending,
    hasPass,
    grantPass,
    sendCode,
    verifyCode,
    rememberDevice,
    checkDevice,
    countDevices,
    forgetDevices,
    setEmailTwoStep,
    deviceCookieName: DEVICE_COOKIE,
    deviceCookieOptions: (maxAge) => deviceCookieOptions(env, maxAge),
  };
}

module.exports = {
  STAFF_ROLES,
  CODE_TTL_MS,
  MAX_ATTEMPTS,
  RESEND_GAP_MS,
  SEND_WINDOW_MS,
  MAX_SENDS_PER_WINDOW,
  PASS_TTL_MS,
  DEVICE_TTL_MS,
  DEVICE_COOKIE,
  COLLECTIONS,
  SECOND_STEP_REQUIRED_RESPONSE,
  isSwitchOn,
  deriveKey,
  generateCode,
  hashCode,
  maskEmail,
  makeDeviceCookie,
  parseDeviceCookie,
  deviceCookieOptions,
  codeEmail,
  createStaffEmailTwoStep,
};
