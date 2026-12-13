'use strict';

/**
 * Forms whose customer page is drawn from the Form CMS's published schema (the five Smart claims,
 * src/pages/claims/smartEngine). The page falls back to the schema bundled with the app when
 * nothing is published; the same bundled schemas are copied here by
 * scripts/build-form-engine-cjs.mjs (liveEngineForms.generated.json).
 *
 * formType is what the page sends to /api/submit-form (src/pages/claims/smartEngine/smartClaimForms.ts).
 */

const engine = require('../src/lib/formEngine.generated.cjs');
const BASELINE = require('../src/lib/liveEngineForms.generated.json');

const FORM_TYPES = {
  'smart-motorist-protection-claim': 'Smart Motorist Protection Claim',
  'smart-students-protection-claim': 'Smart Students Protection Claim',
  'smart-traveller-protection-claim': 'Smart Traveller Protection Claim',
  'smart-artisan-protection-claim': 'Smart Artisan Protection Claim',
  'smart-generation-z-protection-claim': 'Smart Generation Z Protection Claim',
};

const FORM_IDS_BY_TYPE = Object.fromEntries(Object.entries(FORM_TYPES).map(([id, type]) => [type.toLowerCase(), id]));

const isLiveForm = (formId) => Object.prototype.hasOwnProperty.call(BASELINE, formId);
const baselineSchema = (formId) => (isLiveForm(formId) ? BASELINE[formId] : null);
const formIdForType = (formType) => FORM_IDS_BY_TYPE[String(formType || '').trim().toLowerCase()] || null;

/**
 * Publish blockers for a live form: the draft must store the same answer keys, with the same
 * types, as the bundled schema the customer page was built with. Comparing with the bundled
 * schema (not only the last published one) also catches a first publish that drops a key.
 */
function liveKeyIssues(formId, draftSchema) {
  const baseline = baselineSchema(formId);
  if (!baseline) return [];
  return engine.answerKeyChanges(baseline, draftSchema).map(p => ({ level: 'error', path: p.path, message: p.message }));
}

const liveKeyViolations = (formId, draftSchema) => liveKeyIssues(formId, draftSchema).map(i => i.message);

module.exports = { FORM_TYPES, isLiveForm, baselineSchema, formIdForType, liveKeyIssues, liveKeyViolations };
