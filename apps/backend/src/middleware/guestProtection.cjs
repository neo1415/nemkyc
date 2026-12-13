'use strict';

/**
 * Abuse protection for the parts of the customer journey that work without an account: NIN/CAC
 * checks, document reading, document upload and guest submission.
 *
 * - Limits are keyed on req.ip (Express resolves it through the one trusted proxy hop), never on a
 *   raw X-Forwarded-For value the client can choose.
 * - Match-only identity checks for everyone except staff and approved brokers (audit S-02): the
 *   registry record stays on the server and only the verdict is returned. A free account is no
 *   more trusted than a guest, because anyone can make one. Trusted callers get the record for
 *   auto-fill, but never the phone number or birthplace, which no form needs.
 * - Optional Cloudflare Turnstile: when TURNSTILE_SECRET_KEY is set, a guest must first exchange a
 *   Turnstile token for a signed two-hour guest session (x-guest-session header). Unset = off.
 */
const crypto = require('node:crypto');
const { matchCACData, matchNINData } = require('../lib/identityMatch.cjs');
const { createSharedCounters } = require('../../server-utils/sharedCounters.cjs');

const GUEST_SESSION_HEADER = 'x-guest-session';
const GUEST_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

// Roles that may receive a registry record. Accounts reach these only through an admin.
const TRUSTED_LOOKUP_ROLES = new Set(['broker', 'compliance', 'admin', 'super admin']);
// Never sent to a browser, whoever asks.
const NEVER_DISCLOSED = ['phoneNumber', 'phone', 'telephoneno', 'birthlga', 'birthstate', 'birthPlace', 'photo', 'signature'];

const normaliseRole = (role) => String(role || '').trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/^superadmin$/, 'super admin');
/** True for a signed-in staff member or approved broker. */
const isTrustedLookupCaller = (req) => Boolean(req.user) && TRUSTED_LOOKUP_ROLES.has(normaliseRole(req.user.role));

const stripUndisclosed = (data) => {
  if (!data || typeof data !== 'object') return data;
  const copy = { ...data };
  for (const key of NEVER_DISCLOSED) delete copy[key];
  return copy;
};

const envInt = (name, fallback) => {
  const value = parseInt(process.env[name] || '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

// counters: shared across instances in production (server-utils/sharedCounters.cjs); this server's
// memory when not given.
function createGuestProtection({ rateLimit, secret, logVerificationAttempt = async () => {}, fetchImpl = globalThis.fetch, counters = createSharedCounters({ db: null }) }) {
  if (!secret) throw new Error('guestProtection needs a signing secret');
  const signingKey = crypto.createHash('sha256').update(`guest-session:${secret}`).digest();
  const turnstileEnabled = () => Boolean(process.env.TURNSTILE_SECRET_KEY);

  // ---------- guest sessions ----------

  const sign = (payload) => crypto.createHmac('sha256', signingKey).update(payload).digest('base64url');

  function issueGuestSession(now = Date.now()) {
    const payload = Buffer.from(JSON.stringify({ exp: now + GUEST_SESSION_TTL_MS, n: crypto.randomBytes(9).toString('base64url') }))
      .toString('base64url');
    return { token: `${payload}.${sign(payload)}`, expiresAt: now + GUEST_SESSION_TTL_MS };
  }

  function isValidGuestSession(token, now = Date.now()) {
    if (typeof token !== 'string' || token.length > 512) return false;
    const [payload, signature] = token.split('.');
    if (!payload || !signature) return false;
    const expected = Buffer.from(sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return false;
    try {
      const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return typeof exp === 'number' && exp > now;
    } catch {
      return false;
    }
  }

  /**
   * A stable id for the guest session on this request (its random nonce), or null when the header
   * is missing, forged or expired. Used only to attribute paid lookups to a guest and to link them
   * to the person once they submit or create an account (server-utils/usageAttribution.cjs).
   */
  function guestSessionIdOf(req, now = Date.now()) {
    const token = req && req.headers && req.headers[GUEST_SESSION_HEADER];
    if (!isValidGuestSession(token, now)) return null;
    try {
      const { n } = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
      return typeof n === 'string' && /^[A-Za-z0-9_-]{6,32}$/.test(n) ? n : null;
    } catch {
      return null;
    }
  }

  async function verifyTurnstile(token, ip) {
    if (typeof token !== 'string' || !token || token.length > 2048) return false;
    try {
      const response = await fetchImpl(TURNSTILE_VERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: token, remoteip: ip || '' }),
      });
      const result = await response.json();
      return result?.success === true;
    } catch (error) {
      console.error('Turnstile verification request failed:', error.message);
      return false;
    }
  }

  /** POST /api/public/guest-session: { turnstileToken } -> { token, expiresAt, humanCheck } */
  async function guestSessionHandler(req, res) {
    if (turnstileEnabled() && !(await verifyTurnstile(req.body?.turnstileToken, req.ip))) {
      return res.status(403).json({
        error: 'Human check failed',
        code: 'HUMAN_CHECK_FAILED',
        message: 'We could not confirm this request. Please refresh the page and try again.',
      });
    }
    return res.json({ ...issueGuestSession(), humanCheck: turnstileEnabled() });
  }

  /** Guests must carry a valid guest session when Turnstile is configured. Signed-in users pass. */
  function requireHumanCheck(req, res, next) {
    if (req.user || !turnstileEnabled()) return next();
    if (isValidGuestSession(req.headers[GUEST_SESSION_HEADER])) return next();
    return res.status(403).json({
      error: 'Human check required',
      code: 'HUMAN_CHECK_REQUIRED',
      message: 'Please refresh the page and try again.',
    });
  }

  // ---------- limits ----------

  const keyFor = (req) => (req.user?.uid ? `u:${req.user.uid}` : `ip:${req.ip}`);
  const limitHandler = (message) => (req, res) => {
    console.warn(`⚠️  Rate limit exceeded (${keyFor(req)}) on ${req.path}`);
    res.status(429).json({ error: 'Too many requests', code: 'RATE_LIMITED', message, retryAfter: 3600 });
  };

  // Every request counts. Guests are per IP; Nigerian carriers share addresses, so these stay
  // well above what one customer needs (a CDD form makes 1-3 identity checks).
  const identityLookupLimiter = rateLimit({
    name: 'identity-lookup',
    windowMs: 60 * 60 * 1000,
    max: (req) => (isTrustedLookupCaller(req) ? envInt('USER_HOURLY_LOOKUP_LIMIT', 60) : envInt('GUEST_HOURLY_LOOKUP_LIMIT', 20)),
    keyGenerator: keyFor,
    standardHeaders: true,
    legacyHeaders: false,
    handler: limitHandler('Too many verification attempts. Please try again in an hour.'),
  });

  // Each document is read once, plus retries; a CDD form has up to five documents.
  const documentReadLimiter = rateLimit({
    name: 'document-read',
    windowMs: 60 * 60 * 1000,
    max: (req) => (req.user ? envInt('USER_HOURLY_DOCUMENT_LIMIT', 120) : envInt('GUEST_HOURLY_DOCUMENT_LIMIT', 40)),
    keyGenerator: keyFor,
    standardHeaders: true,
    legacyHeaders: false,
    handler: limitHandler('Too many documents were checked from this connection. Please try again in an hour.'),
  });

  // The same number looked up repeatedly by guests is enumeration, not a customer correcting a typo.
  const PER_IDENTITY_WINDOW_MS = 60 * 60 * 1000;

  function perIdentityLimiter(field) {
    return async function perIdentityLimit(req, res, next) {
      if (isTrustedLookupCaller(req)) return next();
      const value = String(req.body?.[field] || '').trim();
      if (!value) return next();
      const key = crypto.createHash('sha256').update(`${field}:${value}`).digest('hex');
      const { count } = await counters.hit(`guest-identity:${key}`, { windowMs: PER_IDENTITY_WINDOW_MS });
      if (count > envInt('GUEST_PER_IDENTITY_HOURLY_LIMIT', 6)) {
        return limitHandler('This number has been checked too many times. Please try again in an hour.')(req, res);
      }
      return next();
    };
  }

  // Ceiling on guest identity lookups per UTC day, so a distributed abuser cannot run up the bill.
  const nextUtcMidnight = (t) => {
    const d = new Date(t);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  };
  async function guestDailyCap(req, res, next) {
    if (isTrustedLookupCaller(req)) return next();
    const { count } = await counters.hit('guest-daily-lookups', { resetAt: nextUtcMidnight });
    if (count > envInt('GUEST_DAILY_LOOKUP_CAP', 1500)) {
      console.error(`🚨 Guest daily identity lookup cap reached (${count - 1}); refusing until midnight UTC`);
      return res.status(503).json({
        error: 'Verification temporarily unavailable',
        code: 'DAILY_CAP_REACHED',
        message: 'Identity verification is temporarily unavailable. You can still submit; our team will verify your details.',
      });
    }
    return next();
  }

  /**
   * Document reading is a paid Google call (audit S-23). The hourly limit above is per connection;
   * this is one shared count a day for everyone who is not staff or a broker. Over it the browser
   * keeps the file and lets the customer continue (it treats a 429 as "check it by hand").
   */
  async function documentDailyCap(req, res, next) {
    if (isTrustedLookupCaller(req)) return next();
    const { count } = await counters.hit('guest-daily-document-reads', { resetAt: nextUtcMidnight });
    if (count > envInt('GUEST_DAILY_DOCUMENT_CAP', 300)) {
      console.error(`🚨 Daily document-reading cap reached (${count - 1}); refusing until midnight UTC`);
      return res.status(429).json({
        error: 'Daily limit reached',
        code: 'DAILY_CAP_REACHED',
        message: 'Automatic document checks are paused for today.',
      });
    }
    return next();
  }

  // ---------- match-only responses ----------

  const MATCH_REQUIREMENTS = {
    NIN: { required: ['firstName', 'lastName'], message: 'Please enter your first and last name before we verify your NIN.' },
    CAC: { required: ['companyName'], message: 'Please enter the company name before we verify the RC number.' },
  };

  /**
   * Untrusted callers (guests and ordinary accounts) must send what they typed in `match`; the
   * response replaces the registry record with { match: { matches, mismatches, warnings, fields } }.
   * Staff and brokers get the record (minus NEVER_DISCLOSED) and, when they sent `match`, the verdict.
   */
  function identityMatchResponse(kind) {
    const matcher = kind === 'NIN' ? matchNINData : matchCACData;
    const { required, message } = MATCH_REQUIREMENTS[kind];

    return function identityMatchOnly(req, res, next) {
      const entered = req.body?.match && typeof req.body.match === 'object' ? req.body.match : null;
      const trusted = isTrustedLookupCaller(req);
      if (!trusted && (!entered || required.some((field) => !String(entered[field] || '').trim()))) {
        return res.status(400).json({ status: false, code: 'MATCH_DETAILS_REQUIRED', message });
      }

      const originalJson = res.json.bind(res);
      res.json = (body) => {
        if (!body || typeof body !== 'object') return originalJson(body);
        const { data, ...rest } = body;
        const match = body.status === true && data && entered ? matcher(entered, data) : undefined;

        if (match && !match.matches) {
          logVerificationAttempt({
            verificationType: kind,
            identityNumber: kind === 'NIN' ? req.body.nin : req.body.rc_number,
            userId: req.user?.uid || 'anonymous',
            userEmail: req.user?.email || 'anonymous',
            ipAddress: req.ip || 'unknown',
            result: 'mismatch',
            errorCode: 'DETAILS_MISMATCH',
            errorMessage: `Mismatched fields: ${match.fields.join(', ')}`,
            metadata: { source: 'submission-check', userAgent: req.headers['user-agent'] },
          }).catch(() => {});
        }

        if (trusted) {
          const safe = { ...body, data: stripUndisclosed(data) };
          return originalJson(match ? { ...safe, match } : safe);
        }
        return originalJson(match ? { ...rest, match } : rest);
      };
      return next();
    };
  }

  return {
    GUEST_SESSION_HEADER,
    documentDailyCap,
    documentReadLimiter,
    guestDailyCap,
    guestSessionHandler,
    identityLookupLimiter,
    identityMatchResponse,
    isTrustedLookupCaller,
    isValidGuestSession,
    guestSessionIdOf,
    issueGuestSession,
    perIdentityLimiter,
    requireHumanCheck,
  };
}

module.exports = { createGuestProtection, GUEST_SESSION_HEADER };
