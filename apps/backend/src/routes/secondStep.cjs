'use strict';

/**
 * The emailed sign-in code for staff (src/lib/staffEmailTwoStep.cjs).
 *
 *   GET  /api/auth/second-step          is a code still owed by this sign-in? { required, emailHint }
 *   POST /api/auth/second-step/start    make sure a code was sent (a remembered device skips it)
 *   POST /api/auth/second-step/resend   "Send a new code" (at most 1 per 30 s and 5 per 15 min)
 *   POST /api/auth/second-step/verify   { code, remember }   finish signing in
 *
 * These four use requireAuthPendingSecondStep: every other authenticated route answers 403
 * SECOND_STEP_REQUIRED until the code is right. POST /api/logout needs no authentication.
 *
 *   POST /api/staff/settings/two-step/forget-devices   forget this person's remembered devices
 *   PUT  /api/staff/settings/two-step                   { enabled }: staff turn it off/on for themselves
 *   PUT  /api/users/:userId/email-two-step              super admin: { enabled } for another staff user
 *
 * Every change is written to the audit log and the events log: who changed it, for whom, when.
 */
const { maskEmail, STAFF_ROLES } = require('../lib/staffEmailTwoStep.cjs');

const ERRORS = {
  'send-failed': { status: 503, code: 'CODE_NOT_SENT', error: 'We couldn’t send your code. Try again or contact IT.' },
  'rate-limited': { status: 429, code: 'CODE_SEND_LIMIT', error: 'You asked for a lot of codes. Wait a moment, then send a new one.' },
  wrong: { status: 400, code: 'CODE_WRONG', error: 'That code is not right. Check the email and try again.' },
  expired: { status: 400, code: 'CODE_EXPIRED', error: 'That code has expired. Send a new code and use that one.' },
  'too-many': { status: 429, code: 'CODE_TOO_MANY_TRIES', error: 'Too many wrong tries for that code. Send a new code and use that one.' },
  none: { status: 400, code: 'CODE_EXPIRED', error: 'That code has expired. Send a new code and use that one.' },
};

/**
 * The remembered-device check and "send the code" step, shared by /api/exchange-token (auth.cjs)
 * and the /start and /resend routes below.
 */
function helpers(ctx) {
  const { admin, db, logAuditSecurityEvent, staffEmailTwoStep: twoStep } = ctx;
  const ipOf = (req) => req.ipData?.masked || null;

  async function profileName(uid) {
    const snap = await db.collection('userroles').doc(uid).get().catch(() => null);
    const data = snap?.exists ? snap.data() : {};
    return data.name || data.displayName || '';
  }

  /** A remembered device on this browser lets the sign-in through without a code. */
  async function rememberedDeviceAllows(req, uid) {
    const cookie = req.cookies?.[twoStep.deviceCookieName];
    if (!cookie) return false;
    let validAfter = 0;
    try {
      const record = await admin.auth().getUser(uid);
      validAfter = record.tokensValidAfterTime ? Date.parse(record.tokensValidAfterTime) || 0 : 0;
    } catch {
      return false; // Cannot tell whether the password changed since: ask for the code.
    }
    return twoStep.checkDevice(cookie, uid, { validAfter });
  }

  /** Skips the code for a remembered device, otherwise sends one (`force`: "Send a new code"). */
  async function beginSecondStep(req, { uid, email, authTime, force = false }) {
    if (!force && await rememberedDeviceAllows(req, uid)) {
      await twoStep.grantPass(uid, authTime, 'device');
      await Promise.resolve(logAuditSecurityEvent?.({
        eventType: 'STAFF_2FA_DEVICE_USED',
        severity: 'info',
        description: `Sign-in code skipped on a remembered device for ${maskEmail(email)}`,
        userId: uid,
        metadata: { ip: ipOf(req) },
      })).catch(() => {});
      return { passed: true, via: 'device' };
    }
    const result = await twoStep.sendCode({ uid, email, name: await profileName(uid), authTime, force, ip: ipOf(req) });
    return { passed: false, emailHint: maskEmail(email), ...result };
  }

  return { beginSecondStep, rememberedDeviceAllows, ipOf };
}

module.exports = function register(app, ctx) {
  const {
    db,
    markSecondStepPassed,
    normalizeRole,
    requireAuth,
    requireAuthPendingSecondStep,
    requireClaims,
    requireSuperAdmin,
    sensitiveOperationLimiter,
    staffEmailTwoStep: twoStep,
  } = ctx;
  const { beginSecondStep, ipOf } = helpers(ctx);

  /** Events log entry for a change (the audit entry is written by setEmailTwoStep). */
  async function recordChange(req, { targetUid, targetEmail, targetName, enabled }) {
    const self = targetUid === req.user.uid;
    await Promise.resolve(ctx.logAction?.({
      action: enabled ? 'staff-two-step-on' : 'staff-two-step-off',
      severity: enabled ? 'info' : 'warning',
      actorUid: req.user.uid,
      actorDisplayName: req.user.name || req.user.email,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      targetType: 'user',
      targetId: targetUid,
      targetName: targetName || targetEmail,
      details: { setting: 'Two-step sign-in (email code)', enabled, changedBy: self ? 'self' : 'super admin', targetEmail },
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: { changedAt: new Date().toISOString() },
    })).catch(() => {});
  }

  const parseEnabled = (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      res.status(400).json({ success: false, error: 'Say whether two-step sign-in should be on or off.', code: 'VALIDATION_ERROR' });
      return null;
    }
    return enabled;
  };

  function answer(res, outcome) {
    if (outcome.passed) return res.json({ success: true, required: false, via: outcome.via });
    if (outcome.reason) {
      const e = ERRORS[outcome.reason];
      return res.status(e.status).json({ success: false, code: e.code, error: e.error, emailHint: outcome.emailHint, retryAfterSeconds: outcome.retryAfterSeconds || 0 });
    }
    return res.json({ success: true, required: true, method: 'email', emailHint: outcome.emailHint, sent: outcome.sent, retryAfterSeconds: outcome.retryAfterSeconds || 0 });
  }

  app.get('/api/auth/second-step', requireAuthPendingSecondStep, (req, res) => {
    res.json({ required: req.secondStepPending === true, method: 'email', emailHint: maskEmail(req.user.email) });
  });

  for (const [path, force] of [['/api/auth/second-step/start', false], ['/api/auth/second-step/resend', true]]) {
    app.post(path, requireAuthPendingSecondStep, async (req, res) => {
      if (!req.secondStepPending) return res.json({ success: true, required: false });
      if (!req.user.authTime) return res.status(401).json({ success: false, code: 'SIGN_IN_AGAIN', error: 'Please sign in again.' });
      try {
        answer(res, await beginSecondStep(req, { uid: req.user.uid, email: req.user.email, authTime: req.user.authTime, force }));
      } catch (error) {
        console.error('[staff-2fa] could not start the sign-in code step:', error.message);
        const { status, ...body } = ERRORS['send-failed'];
        res.status(status).json({ success: false, ...body });
      }
    });
  }

  app.post('/api/auth/second-step/verify', requireAuthPendingSecondStep, async (req, res) => {
    if (!req.secondStepPending) return res.json({ success: true, required: false });
    if (!req.user.authTime) return res.status(401).json({ success: false, code: 'SIGN_IN_AGAIN', error: 'Please sign in again.' });
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    if (!/^\s*\d{3}\s?\d{3}\s*$/.test(code)) {
      return res.status(400).json({ success: false, code: 'CODE_INCOMPLETE', error: 'Enter the 6-digit code from the email.' });
    }
    try {
      const result = await twoStep.verifyCode({ uid: req.user.uid, authTime: req.user.authTime, code, email: req.user.email, ip: ipOf(req) });
      if (!result.ok) {
        const e = ERRORS[result.reason];
        return res.status(e.status).json({ success: false, code: e.code, error: e.error, attemptsLeft: result.attemptsLeft });
      }
      if (req.authCredential?.type === 'session') await markSecondStepPassed(req.authCredential.sessionId);
      else if (req.cookies?.__session) await markSecondStepPassed(req.cookies.__session);
      if (req.body?.remember !== false) {
        const cookie = await twoStep.rememberDevice({ uid: req.user.uid, userAgent: req.headers['user-agent'], ip: ipOf(req), email: req.user.email });
        res.cookie(twoStep.deviceCookieName, cookie, twoStep.deviceCookieOptions());
      }
      res.json({ success: true, required: false });
    } catch (error) {
      console.error('[staff-2fa] checking a sign-in code failed:', error.message);
      res.status(500).json({ success: false, error: 'Your code could not be checked. Try again.' });
    }
  });

  app.post('/api/staff/settings/two-step/forget-devices', requireAuth, requireClaims, sensitiveOperationLimiter, async (req, res) => {
    try {
      const count = await twoStep.forgetDevices(req.user.uid, { reason: 'forgotten from settings' });
      res.clearCookie(twoStep.deviceCookieName, { ...twoStep.deviceCookieOptions(), maxAge: undefined });
      res.json({ success: true, forgotten: count });
    } catch (error) {
      console.error('[staff-2fa] forgetting remembered devices failed:', error.message);
      res.status(500).json({ success: false, error: 'Your remembered devices were not forgotten. Try again.' });
    }
  });

  /** Staff turn the emailed code off or back on for their own account (settings page). */
  app.put('/api/staff/settings/two-step', requireAuth, requireClaims, sensitiveOperationLimiter, async (req, res) => {
    const enabled = parseEnabled(req, res);
    if (enabled === null) return;
    try {
      await twoStep.setEmailTwoStep(req.user.uid, enabled, { by: req.user.uid, byEmail: req.user.email, targetEmail: req.user.email });
      await recordChange(req, { targetUid: req.user.uid, targetEmail: req.user.email, targetName: req.user.name, enabled });
      if (!enabled) res.clearCookie(twoStep.deviceCookieName, { ...twoStep.deviceCookieOptions(), maxAge: undefined });
      res.json({ success: true, emailTwoStepOff: !enabled });
    } catch (error) {
      console.error('[staff-2fa] changing own two-step sign-in failed:', error.message);
      res.status(500).json({ success: false, error: 'Two-step sign-in was not changed. Try again.' });
    }
  });

  /**
   * A super admin turns email two-step sign-in off (or back on) for another staff user from the
   * users table. Their own is changed on their settings page like everyone else's.
   */
  app.put('/api/users/:userId/email-two-step', requireAuth, requireSuperAdmin, async (req, res) => {
    const { userId } = req.params;
    const enabled = parseEnabled(req, res);
    if (enabled === null) return;
    if (userId === req.user.uid) {
      return res.status(400).json({ success: false, code: 'USE_SETTINGS_PAGE', error: 'Change your own two-step sign-in on your Settings page.' });
    }
    try {
      const snap = await db.collection('userroles').doc(userId).get();
      if (!snap.exists) return res.status(404).json({ success: false, error: 'User not found', code: 'USER_NOT_FOUND' });
      const target = snap.data();
      if (!STAFF_ROLES.includes(normalizeRole(target.role))) {
        return res.status(400).json({ success: false, code: 'NOT_STAFF', error: 'Two-step sign-in by email is only for staff accounts.' });
      }
      await twoStep.setEmailTwoStep(userId, enabled, { by: req.user.uid, byEmail: req.user.email, targetEmail: target.email });
      await recordChange(req, { targetUid: userId, targetEmail: target.email, targetName: target.name, enabled });
      res.json({ success: true, emailTwoStepOff: !enabled });
    } catch (error) {
      console.error('[staff-2fa] changing a user\'s two-step sign-in failed:', error.message);
      res.status(500).json({ success: false, error: 'Two-step sign-in was not changed. Try again.', code: 'INTERNAL_SERVER_ERROR' });
    }
  });
};

module.exports.helpers = helpers;
module.exports.ERRORS = ERRORS;
