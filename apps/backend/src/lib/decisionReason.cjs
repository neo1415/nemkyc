'use strict';

/**
 * The written reason staff must give when they reject a KYC, CDD or NFIU form or decline a claim.
 * The customer sees it on their submission and in the decision email, so it is checked here, on
 * the server, whatever the browser sent. Mirrored for the browser in src/lib/decisionReason.ts
 * (a test keeps the two limits equal).
 */
const REASON_MIN = 10;
const REASON_MAX = 1000;

/**
 * Trims the text, keeps line breaks (as \n) and drops other control characters.
 * Returns { ok: true, reason } or { ok: false, error } with a message staff can act on.
 */
function checkDecisionReason(raw) {
  if (typeof raw !== 'string') {
    return { ok: false, error: `Write the reason the customer will see (at least ${REASON_MIN} characters).` };
  }
  const reason = raw
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (reason.length < REASON_MIN) {
    return { ok: false, error: `Write the reason the customer will see (at least ${REASON_MIN} characters).` };
  }
  if (reason.length > REASON_MAX) {
    return { ok: false, error: `Keep the reason to ${REASON_MAX} characters or fewer.` };
  }
  return { ok: true, reason };
}

module.exports = { REASON_MIN, REASON_MAX, checkDecisionReason };
