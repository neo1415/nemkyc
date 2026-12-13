'use strict';

/**
 * Staff settings page (/admin/settings).
 *
 *   GET  /api/staff/settings                 the signed-in staff member's profile and email choices
 *   PUT  /api/staff/settings/profile         { name, phone }   name and phone on their account
 *   PUT  /api/staff/settings/notifications   { newClaim?, newComplianceSubmission? }   true or false
 *   GET  /api/staff/settings/system          super admin only: what is switched on, as yes/no
 *
 * `twoStep` in the settings says whether the emailed sign-in code is on for this person; "Forget
 * remembered devices" is POST /api/staff/settings/two-step/forget-devices and the on/off switch is
 * PUT /api/staff/settings/two-step (routes/secondStep.cjs).
 *
 * Password changes reuse POST /api/users/change-password. The system view never returns a key,
 * password, address or id: only whether something is set (`systemSettingsSummary`).
 */
const prefs = require('../../server-utils/staffNotificationPrefs.cjs');
const { parseRequiredRoles } = require('../lib/mfaPolicy.cjs');
const { isSwitchOn } = require('../lib/staffEmailTwoStep.cjs');

const NAME_PATTERN = /^[\p{L}][\p{L}\p{M} .'()-]{1,79}$/u;
const PHONE_PATTERN = /^\+?[0-9][0-9 ()-]{6,19}$/;

/** Checks { name, phone }. Phone may be empty (it is optional). */
function checkProfileUpdate(body) {
  const name = typeof body?.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : '';
  if (!NAME_PATTERN.test(name)) {
    return { ok: false, field: 'name', error: 'Enter your name using letters, spaces, hyphens, apostrophes or brackets (2 to 80 characters).' };
  }
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
  if (phone && !PHONE_PATTERN.test(phone)) {
    return { ok: false, field: 'phone', error: 'Enter a phone number using digits, spaces and + ( ) - only, for example +234 803 123 4567.' };
  }
  return { ok: true, name, phone };
}

const set = (value) => Boolean(value && String(value).trim());

/** What a super admin may see about the server's set-up: yes/no answers and fixed words only. */
function systemSettingsSummary(env = process.env, normalizeRole = (r) => r) {
  const mode = String(env.VERIFICATION_MODE || 'mock').toLowerCase();
  const emailConfigured = set(env.EMAIL_USER) && (set(env.EMAIL_PASS) || set(env.EMAIL_REFRESH_TOKEN));
  const suppressAll = String(env.EMAIL_SUPPRESS_PATTERN || '').split(',').map((s) => s.trim()).includes('@');
  return {
    environment: ['production', 'staging', 'test'].includes(env.NODE_ENV) ? env.NODE_ENV : 'development',
    usingEmulators: set(env.FIRESTORE_EMULATOR_HOST),
    email: {
      configured: emailConfigured,
      sending: emailConfigured && !suppressAll,
      someAddressesHeldBack: set(env.EMAIL_SUPPRESS_PATTERN) && !suppressAll,
    },
    verification: {
      mode: mode === 'datapro' ? 'live' : mode === 'mock' ? 'mock' : 'other',
      mockProviders: env.MOCK_IDENTITY_PROVIDERS === 'true',
    },
    providers: {
      ninLookup: set(env.DATAPRO_SERVICE_ID),
      cacLookup: set(env.VERIFYDATA_SECRET_KEY),
      paystack: set(env.PAYSTACK_SECRET_KEY),
      documentReading: set(env.DOCUMENT_AI_PROCESSOR_ID) && (set(env.GOOGLE_CREDENTIALS_JSON) || set(env.GOOGLE_APPLICATION_CREDENTIALS)),
      humanCheck: set(env.TURNSTILE_SECRET_KEY),
    },
    twoStepSignInRoles: [...parseRequiredRoles(env.MFA_REQUIRED_ROLES, normalizeRole)],
    staffEmailCodes: isSwitchOn(env),
    eventsLog: env.ENABLE_EVENTS_LOGGING === 'true',
    ipLocation: env.ENABLE_IP_GEOLOCATION === 'true',
    sharedRateLimits: env.SHARED_RATE_LIMITS === 'true' || env.NODE_ENV === 'production',
  };
}

function register(app, ctx) {
  const { admin, db, requireAuth, requireClaims, requireSuperAdmin, sensitiveOperationLimiter, normalizeRole, staffEmailTwoStep } = ctx;
  const roleOf = (req) => normalizeRole(req.user.role);

  async function loadSettings(req) {
    const [roleSnap, settingsSnap] = await Promise.all([
      db.collection('userroles').doc(req.user.uid).get(),
      db.collection(prefs.COLLECTION).doc(req.user.uid).get(),
    ]);
    const profile = roleSnap.exists ? roleSnap.data() : {};
    const role = roleOf(req);
    const stored = settingsSnap.exists ? settingsSnap.data().notifications : {};
    const storedTwoStep = settingsSnap.exists ? settingsSnap.data().twoStep || {} : {};
    const turnedOff = storedTwoStep.emailOff === true;
    const switchedOn = Boolean(staffEmailTwoStep?.enabled);
    const all = prefs.withDefaults(stored);
    const keys = prefs.notificationKeysFor(role);
    return {
      profile: {
        name: profile.name || profile.displayName || '',
        phone: profile.phoneNumber || profile.phone || '',
        email: req.user.email || profile.email || '',
        role,
      },
      notifications: Object.fromEntries(keys.map((key) => [key, all[key]])),
      notificationOptions: keys.map((key) => ({ key, label: prefs.NOTIFICATIONS[key].label })),
      twoStep: {
        on: switchedOn && !turnedOff,
        method: 'email',
        // Off for everyone (STAFF_EMAIL_2FA=off), or for this person by themselves or a super admin.
        offReason: !switchedOn ? 'switched-off' : turnedOff ? (storedTwoStep.changedBySelf === true ? 'turned-off-by-user' : 'turned-off-by-admin') : null,
        rememberedDevices: staffEmailTwoStep ? await staffEmailTwoStep.countDevices(req.user.uid).catch(() => 0) : 0,
      },
    };
  }

  app.get('/api/staff/settings', requireAuth, requireClaims, async (req, res) => {
    try {
      res.json(await loadSettings(req));
    } catch (error) {
      console.error('Reading staff settings failed:', error.message);
      res.status(500).json({ error: 'Your settings could not be loaded' });
    }
  });

  app.put('/api/staff/settings/profile', requireAuth, requireClaims, sensitiveOperationLimiter, async (req, res) => {
    const checked = checkProfileUpdate(req.body);
    if (!checked.ok) return res.status(400).json({ error: checked.error, field: checked.field });
    try {
      const update = { name: checked.name, phoneNumber: checked.phone || null, updatedAt: admin.firestore.FieldValue.serverTimestamp() };
      await Promise.all([
        db.collection('userroles').doc(req.user.uid).set(update, { merge: true }),
        db.collection('users').doc(req.user.uid).set(update, { merge: true }),
        admin.auth().updateUser(req.user.uid, { displayName: checked.name }),
      ]);
      res.json(await loadSettings(req));
    } catch (error) {
      console.error('Saving a staff profile failed:', error.message);
      res.status(500).json({ error: 'Your details were not saved' });
    }
  });

  app.put('/api/staff/settings/notifications', requireAuth, requireClaims, sensitiveOperationLimiter, async (req, res) => {
    const checked = prefs.checkNotificationUpdate(req.body, roleOf(req));
    if (!checked.ok) return res.status(400).json({ error: checked.error });
    try {
      const notifications = Object.fromEntries(Object.entries(checked.notifications).map(([key, value]) => [`notifications.${key}`, value]));
      const ref = db.collection(prefs.COLLECTION).doc(req.user.uid);
      // The email is kept with the choices so the senders can filter by address.
      await ref.set({ email: String(req.user.email || '').toLowerCase(), updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      await ref.update(notifications);
      res.json(await loadSettings(req));
    } catch (error) {
      console.error('Saving notification settings failed:', error.message);
      res.status(500).json({ error: 'Your email settings were not saved' });
    }
  });

  app.get('/api/staff/settings/system', requireAuth, requireSuperAdmin, (req, res) => {
    res.json(systemSettingsSummary(process.env, normalizeRole));
  });
}

module.exports = register;
module.exports.checkProfileUpdate = checkProfileUpdate;
module.exports.systemSettingsSummary = systemSettingsSummary;
