/**
 * Which customer forms are drawn by the form engine (src/formEngine) instead of their
 * hand-written page. Off unless listed, so a deploy without the variable changes nothing.
 *
 *   VITE_FORM_ENGINE_FORMS=smart-students-protection-claim,smart-motorist-protection-claim
 *
 * Ids are the form ids in src/formEngine/seed. Only forms that have an engine page take notice.
 */
export const parseEngineForms = (raw: string | undefined): ReadonlySet<string> =>
  new Set((raw ?? '').split(',').map(id => id.trim()).filter(Boolean));

const enabled = parseEngineForms(import.meta.env.VITE_FORM_ENGINE_FORMS as string | undefined);

export const usesFormEngine = (formId: string): boolean => enabled.has(formId);
