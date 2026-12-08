import type { FormRevision, FormSchema } from '@/formEngine';

/** The five Smart Protection claims: one engine schema each, sent and saved under the old names. */
export const SMART_CLAIM_FORMS = {
  'smart-motorist-protection-claim': { formType: 'Smart Motorist Protection Claim', draftKey: 'smartMotoristProtectionClaim' },
  'smart-students-protection-claim': { formType: 'Smart Students Protection Claim', draftKey: 'smartStudentsProtectionClaim' },
  'smart-traveller-protection-claim': { formType: 'Smart Traveller Protection Claim', draftKey: 'smartTravellerProtectionClaim' },
  'smart-artisan-protection-claim': { formType: 'Smart Artisan Protection Claim', draftKey: 'smartArtisanProtectionClaim' },
  'smart-generation-z-protection-claim': { formType: 'Smart Generation Z Protection Claim', draftKey: 'smartGenerationZProtectionClaim' },
} as const;

export type SmartClaimFormId = keyof typeof SMART_CLAIM_FORMS;

export const SMART_CLAIM_FORM_IDS = Object.keys(SMART_CLAIM_FORMS) as SmartClaimFormId[];

const revisions = import.meta.glob<FormRevision>('../../../formEngine/seed/smart-*-protection-claim.json', { eager: true, import: 'default' });

export function smartClaimSchema(formId: SmartClaimFormId): FormSchema {
  const revision = revisions[`../../../formEngine/seed/${formId}.json`];
  if (!revision) throw new Error(`No form schema for ${formId}`);
  return revision.schema;
}
