/**
 * Which customer forms are drawn by the form engine (src/formEngine) instead of their
 * hand-written page.
 *
 * On this branch the five Smart Protection claims use the engine unless the variable says
 * otherwise (owner, 2026-12-08: "you can switch anything on" on the redesign branch). Before this
 * reaches production, decide whether to keep that default; see HANDOFF section 5.
 *
 *   VITE_FORM_ENGINE_FORMS=smart-students-protection-claim,smart-motorist-protection-claim
 *   VITE_FORM_ENGINE_FORMS=          (set but empty: every form uses its old page)
 *
 * Ids are the form ids in src/formEngine/seed. Only forms that have an engine page take notice.
 */
export const DEFAULT_ENGINE_FORMS = [
  'smart-motorist-protection-claim',
  'smart-students-protection-claim',
  'smart-traveller-protection-claim',
  'smart-artisan-protection-claim',
  'smart-generation-z-protection-claim',
].join(',');

export const parseEngineForms = (raw: string | undefined): ReadonlySet<string> =>
  new Set((raw ?? DEFAULT_ENGINE_FORMS).split(',').map(id => id.trim()).filter(Boolean));

const enabled = parseEngineForms(import.meta.env.VITE_FORM_ENGINE_FORMS as string | undefined);

export const usesFormEngine = (formId: string): boolean => enabled.has(formId);

/** Forms that have an engine page at all (the five Smart claims). */
const ENGINE_PAGE_FORMS: ReadonlySet<string> = parseEngineForms(DEFAULT_ENGINE_FORMS);
export const hasEnginePage = (formId: string): boolean => ENGINE_PAGE_FORMS.has(formId);

/**
 * What publishing a form in the Form CMS does for customers:
 *  - 'live': the customer page draws the published schema, so new visitors see it;
 *  - 'switched-off': the form has an engine page but this build shows the old page;
 *  - 'not-on-engine': the customer page is still hand-written, so publishing changes nothing there;
 *  - 'standalone': a form made in the CMS (e.g. imported from a document) with no hand-written
 *    page; its public page /forms/:formId draws the published schema.
 */
export type PublishReach = 'live' | 'switched-off' | 'not-on-engine' | 'standalone';
export const publishReach = (formId: string, enabledForms: ReadonlySet<string> = enabled, standalone = false): PublishReach =>
  standalone && !hasEnginePage(formId) ? 'standalone'
    : !hasEnginePage(formId) ? 'not-on-engine' : enabledForms.has(formId) ? 'live' : 'switched-off';
