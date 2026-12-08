'use strict';

/**
 * Decides, on the server, whether the identity on a submitted form is verified (audit S-08).
 *
 * The browser used to send `verified: true` with the form and the server saved it as it came.
 * Now anything the browser says about verification is thrown away, and the server compares the
 * submitted details with the registry result it holds for that NIN or RC number (the result was
 * saved by /api/autofill/verify-* when the form checked the number; see identityCache.cjs).
 *
 * The decision fails closed. Only a full match is "verified". A mismatch, a detail that cannot be
 * compared, or no registry result at all leaves the form unverified and flagged for manual review.
 * The submission itself is always accepted, so no customer answer is lost.
 */

const { matchCACData, matchNINData } = require('./identityMatch.cjs');

/** Verification fields only the server may write. Whatever the browser sent in them is dropped. */
const SERVER_ONLY_FIELDS = ['verified', 'verificationData', 'identityCheck'];

/** Which number and details each form carries. Same lists as src/hooks/useEnhancedFormSubmit.ts. */
const IDENTITY_FORMS = {
  NIN: {
    formTypes: ['individual kyc', 'individual nfiu', 'individual cdd', 'agents cdd'],
    number: (form) => form.NIN || form.NINNumber,
    entered: (form) => ({
      firstName: form.firstName,
      lastName: form.lastName,
      dateOfBirth: form.dateOfBirth,
      gender: form.gender,
    }),
    match: matchNINData,
  },
  CAC: {
    formTypes: [
      'corporate kyc', 'corporate nfiu', 'corporate cdd', 'naicom corporate cdd',
      'partners cdd', 'naicom partners cdd', 'brokers cdd',
    ],
    number: (form) => form.cacNumber || form.incorporationNumber || form.registrationNumber,
    entered: (form) => ({
      companyName: form.insured || form.companyName,
      registrationDate: form.dateOfIncorporationRegistration || form.incorporationDate,
      address: form.officeAddress || form.registeredCompanyAddress || form.registeredAddress || form.companyAddress,
    }),
    match: matchCACData,
  },
};

/** 'NIN', 'CAC', or null for forms with no identity check (claims). */
function identityKindFor(formType) {
  const name = String(formType || '').trim().toLowerCase();
  return Object.keys(IDENTITY_FORMS).find((kind) => IDENTITY_FORMS[kind].formTypes.includes(name)) || null;
}

/**
 * @param findRegistryRecord async (kind, number) => the registry record held for that number, or null
 * @returns null when the form has no identity check, otherwise
 *   { type, status: 'verified' | 'mismatch' | 'inconclusive' | 'not_checked', reason?, fields?, checkedAt }
 */
async function checkSubmissionIdentity({ formType, formData, findRegistryRecord, now = new Date() }) {
  const kind = identityKindFor(formType);
  if (!kind) return null;
  const rules = IDENTITY_FORMS[kind];
  const outcome = (status, extra = {}) => ({ type: kind, status, ...extra, checkedAt: now.toISOString() });

  const number = String(rules.number(formData || {}) || '').trim();
  if (!number) return outcome('not_checked', { reason: `The form has no ${kind === 'NIN' ? 'NIN' : 'RC number'}.` });

  let record;
  try {
    record = await findRegistryRecord(kind, number);
  } catch (error) {
    console.error(`Identity check: could not read the ${kind} registry result:`, error.message);
    return outcome('not_checked', { reason: `The ${kind} registry result could not be read.` });
  }
  if (!record) return outcome('not_checked', { reason: `There is no ${kind} registry result on file for this number.` });

  const verdict = rules.match(rules.entered(formData), record);
  if (verdict.matches) return outcome('verified');
  if (verdict.fields.length > 0) return outcome('mismatch', { fields: verdict.fields });
  return outcome('inconclusive', { reason: verdict.inconclusive.join(' ') });
}

/** One plain line for the staff "needs manual review" notice. Never contains registry values. */
function reviewReason(check) {
  if (check.status === 'mismatch') {
    return `${check.type} check: these details did not match the registry: ${check.fields.join(', ')}.`;
  }
  return `${check.type} not verified by the server. ${check.reason}`;
}

/**
 * The form data to save: the customer's answers, minus anything the browser claimed about
 * verification, plus the server's own decision.
 *
 * `reviewRequired` can only be raised by the browser (it asks for a manual document check), never
 * lowered: an unverified identity always sets it.
 */
function withServerIdentityDecision(formData, check) {
  const saved = { ...formData };
  for (const field of SERVER_ONLY_FIELDS) delete saved[field];
  if (!check) return saved;

  saved.identityCheck = check;
  saved.verified = check.status === 'verified';
  if (!saved.verified) {
    const earlier = Array.isArray(saved.reviewReasons) ? saved.reviewReasons : [];
    saved.reviewRequired = true;
    saved.reviewReasons = [...earlier, reviewReason(check)];
  }
  return saved;
}

module.exports = {
  SERVER_ONLY_FIELDS,
  checkSubmissionIdentity,
  identityKindFor,
  withServerIdentityDecision,
};
