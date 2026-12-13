/**
 * Rules for a customer's attempts on an identity verification link (/verify/:token).
 *
 * Audit L-05: every failed attempt used to set status 'verification_failed', and the next submit
 * refused that status as "maximum attempts exceeded", so one typo locked the customer out for good.
 * The lock now depends only on the number of attempts used.
 *
 * Audit S-09: when the insurer pre-loaded the customer's NIN or RC number, the customer's typed
 * number was verified against... the pre-loaded one, and the typed one was stored. Now the typed
 * number must equal the pre-loaded one, and only the verified number is stored.
 */
const MAX_ATTEMPTS = 3;

const attemptsUsed = (entry) => Number(entry?.verificationAttempts) || 0;

/**
 * True when the customer may not try again. 'verification_failed' alone does not lock: entries the
 * old code marked failed after one attempt are unlocked until they really use all attempts.
 */
function isLockedOut(entry) {
  return entry?.status === 'failed' || attemptsUsed(entry) >= MAX_ATTEMPTS;
}

function attemptsRemaining(entry) {
  return Math.max(0, MAX_ATTEMPTS - attemptsUsed(entry));
}

/**
 * Status after a failed attempt. With attempts left, the entry goes back to 'link_sent' (the state
 * the customer was in before trying), so staff screens and filters keep working without a new status;
 * the attempt count and last error are stored separately.
 */
function statusAfterFailedAttempt(usedIncludingThisOne) {
  return usedIncludingThisOne >= MAX_ATTEMPTS ? 'verification_failed' : 'link_sent';
}

/** Digits for a NIN; for an RC number, upper-case without spaces and without an "RC" prefix. */
function normaliseIdentityNumber(type, value) {
  const s = String(value ?? '').trim();
  if (type === 'NIN') return s.replace(/\D/g, '');
  return s.toUpperCase().replace(/\s+/g, '').replace(/^(RC|BN|IT)[-:]?/, '');
}

function sameIdentityNumber(type, a, b) {
  const x = normaliseIdentityNumber(type, a);
  return x.length > 0 && x === normaliseIdentityNumber(type, b);
}

/**
 * The number the insurer pre-loaded for this entry, or null. `field` is entry.nin or entry.cac:
 * either an encrypted {encrypted, iv} object or (older uploads) plain text.
 */
function preloadedNumber(field, decrypt) {
  if (!field) return null;
  if (typeof field === 'string') return field.trim() || null;
  if (field.encrypted && field.iv) return decrypt(field.encrypted, field.iv);
  return null;
}

/** Provider answers that mean the customer's details are wrong. Anything else is our side. */
const CUSTOMER_FAULT_CODES = new Set(['NIN_NOT_FOUND', 'CAC_NOT_FOUND', 'NOT_FOUND', 'INVALID_FORMAT', 'INVALID_INPUT']);

/**
 * True when a failed check was not the customer's fault (provider down, our account or config), so
 * it must not use up one of their tries.
 */
function isServiceFailure(result) {
  if (!result || result.success) return false;
  if (Array.isArray(result.failedFields) && result.failedFields.length > 0) return false;
  // Only an explicit provider error code gives the try back; an unexplained failure still counts,
  // so the three-try limit cannot be dodged.
  return Boolean(result.errorCode) && !CUSTOMER_FAULT_CODES.has(result.errorCode);
}

/**
 * Short message for the public link page. It does not say which details differed: the page is
 * open to anyone holding the link, and naming the field would help someone guess. (The customer's
 * own email still explains in full.)
 */
function customerFailureMessage(type, result) {
  const what = type === 'NIN' ? 'NIN' : 'RC number';
  if (isServiceFailure(result)) {
    return "We couldn't reach the official register just now. This try has not been counted. Please try again in a few minutes.";
  }
  if (result && ['NIN_NOT_FOUND', 'CAC_NOT_FOUND', 'NOT_FOUND'].includes(result.errorCode)) {
    return `We couldn't find this ${what} on the official register. Please check it and try again.`;
  }
  return `The details we hold for you don't match the official record for this ${what}. Please check the number and try again. If it is right, contact us and we'll correct our records.`;
}

module.exports = {
  isServiceFailure,
  customerFailureMessage,
  MAX_ATTEMPTS,
  isLockedOut,
  attemptsRemaining,
  statusAfterFailedAttempt,
  normaliseIdentityNumber,
  sameIdentityNumber,
  preloadedNumber,
};
