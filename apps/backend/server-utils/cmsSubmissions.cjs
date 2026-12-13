'use strict';

/**
 * Where answers to stand-alone Form CMS forms (forms made in the CMS, e.g. imported from a paper
 * form) are stored, by the form's area, so the existing per-collection access applies unchanged:
 *   claims                     -> cms-claim-submissions       claims staff (within their assignment) and admins
 *   kyc, cdd, nfiu, identity   -> cms-compliance-submissions  compliance and admins
 *   other                      -> cms-other-submissions       admins
 * firestore.rules mirrors this (server-only writes; owner and the right staff read).
 * src/config/cmsSubmissions.ts is the browser's copy; a test keeps the two in step.
 *
 * Each record: { formId, formTitle, formType (= title), cmsRevision, category, answers: {...},
 *   ticketId, status, submittedAt/createdAt/timestamp, submittedBy/submittedByUid/userUid (signed in),
 *   email (the form's first email answer, for the decision email) }.
 */

const crypto = require('node:crypto');

const CMS_COLLECTION_BY_AREA = {
  claims: 'cms-claim-submissions',
  compliance: 'cms-compliance-submissions',
  other: 'cms-other-submissions',
};
const CMS_SUBMISSION_COLLECTIONS = Object.values(CMS_COLLECTION_BY_AREA);
const COMPLIANCE_CATEGORIES = new Set(['kyc', 'cdd', 'nfiu', 'identity']);

function areaForCategory(category) {
  if (category === 'claims') return 'claims';
  if (COMPLIANCE_CATEGORIES.has(category)) return 'compliance';
  return 'other';
}

const collectionForCategory = (category) => CMS_COLLECTION_BY_AREA[areaForCategory(category)];
const isCmsSubmissionCollection = (collection) => CMS_SUBMISSION_COLLECTIONS.includes(collection);

/** "FRM-12345678": one prefix for every CMS form; uniqueness is checked in the target collection. */
function newTicketId() {
  return `FRM-${crypto.randomInt(10000000, 100000000)}`;
}

/** The first answer to an email question, for the decision email (it grants no access). */
function emailFromAnswers(schema, answers) {
  for (const s of (schema && schema.sections) || []) {
    for (const f of s.fields || []) {
      if (f.type !== 'email') continue;
      const v = String(answers[f.key] || '').trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return v;
    }
  }
  return null;
}

module.exports = {
  CMS_COLLECTION_BY_AREA, CMS_SUBMISSION_COLLECTIONS, areaForCategory, collectionForCategory,
  isCmsSubmissionCollection, newTicketId, emailFromAnswers,
};
