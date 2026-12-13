'use strict';
// Audit S-16: the server checks the current password before changing it, through Firebase Auth's
// REST sign-in (the same call the browser makes). Admin SDK cannot check a password.

const OK_WITH_SECOND_FACTOR = 'mfaPendingCredential';
const WRONG = new Set(['INVALID_PASSWORD', 'INVALID_LOGIN_CREDENTIALS', 'EMAIL_NOT_FOUND', 'MISSING_PASSWORD']);

function signInUrl(env = process.env) {
  const key = env.FIREBASE_WEB_API_KEY || env.VITE_FIREBASE_API_KEY || (env.FIREBASE_AUTH_EMULATOR_HOST ? 'emulator-key' : '');
  if (!key) return null;
  const base = env.FIREBASE_AUTH_EMULATOR_HOST
    ? `http://${env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com`
    : 'https://identitytoolkit.googleapis.com';
  return `${base}/v1/accounts:signInWithPassword?key=${encodeURIComponent(key)}`;
}

/**
 * Returns { ok: true } when `password` is the current password of `uid`/`email`;
 * { ok: false, reason: 'wrong' | 'locked' | 'unavailable' } otherwise.
 */
async function checkCurrentPassword({ uid, email, password }, { fetchImpl = fetch, env = process.env } = {}) {
  const url = signInUrl(env);
  if (!url) return { ok: false, reason: 'unavailable' };
  let res;
  let body;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: false }),
    });
    body = await res.json().catch(() => ({}));
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  if (res.ok) {
    // A password-only account answers with its uid; a two-step account answers with a pending
    // second-factor credential, which also proves the password was right.
    if (body.localId && body.localId !== uid) return { ok: false, reason: 'wrong' };
    if (body.localId || body[OK_WITH_SECOND_FACTOR]) return { ok: true };
    return { ok: false, reason: 'unavailable' };
  }
  const code = String(body?.error?.message || '').split(' ')[0].split(':')[0].trim();
  if (WRONG.has(code)) return { ok: false, reason: 'wrong' };
  if (code === 'TOO_MANY_ATTEMPTS_TRY_LATER' || code === 'USER_DISABLED') return { ok: false, reason: 'locked' };
  return { ok: false, reason: 'unavailable' };
}

module.exports = { checkCurrentPassword, signInUrl };
