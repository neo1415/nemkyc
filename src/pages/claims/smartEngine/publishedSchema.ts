/**
 * The schema a Smart claim page draws: the latest one published in the Form CMS
 * (GET /api/form-cms/public/:formId, apps/backend/src/routes/formCms.cjs), or the schema bundled
 * with the app when nothing is published, the request fails or is slow, or the published schema
 * doesn't pass the engine's checks. The page never waits longer than PUBLISHED_SCHEMA_TIMEOUT_MS.
 */
import { API_BASE_URL } from '@/config/constants';
import { answerKeyChanges, lintSchema, type FormSchema } from '@/formEngine';
import { smartClaimSchema, type SmartClaimFormId } from './smartClaimForms';

export const PUBLISHED_SCHEMA_TIMEOUT_MS = 4000;

export type LoadedSchema = { schema: FormSchema; source: 'published' | 'bundled'; revision: number | null };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Why a published schema can't be used, or null when it can. It must be this form, have the shape
 * the renderer needs, pass the engine's lint, and store exactly the answer keys the bundled schema
 * stores (the payload, staff screens and PDFs depend on them).
 */
export function publishedSchemaProblem(formId: SmartClaimFormId, candidate: unknown): string | null {
  if (!isRecord(candidate)) return 'not an object';
  if (candidate.id !== formId) return 'different form';
  if (typeof candidate.title !== 'string' || !Array.isArray(candidate.sections) || candidate.sections.length === 0) return 'missing title or sections';
  for (const section of candidate.sections) {
    if (!isRecord(section) || typeof section.id !== 'string' || !Array.isArray(section.fields)) return 'bad section';
    for (const field of section.fields) {
      if (!isRecord(field) || typeof field.key !== 'string' || typeof field.label !== 'string' || typeof field.type !== 'string' || typeof field.required !== 'boolean') return 'bad field';
      if (field.children !== undefined && !Array.isArray(field.children)) return 'bad field';
    }
  }
  const schema = candidate as unknown as FormSchema;
  try {
    const errors = lintSchema(schema).filter(issue => issue.level === 'error');
    if (errors.length) return `lint: ${errors[0].message}`;
    const keyChanges = answerKeyChanges(smartClaimSchema(formId), schema);
    if (keyChanges.length) return `keys: ${keyChanges[0].message}`;
  } catch {
    return 'could not be checked';
  }
  return null;
}

export async function loadSmartClaimSchema(formId: SmartClaimFormId, timeoutMs = PUBLISHED_SCHEMA_TIMEOUT_MS): Promise<LoadedSchema> {
  const bundled: LoadedSchema = { schema: smartClaimSchema(formId), source: 'bundled', revision: null };
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(resolve => {
    timer = setTimeout(() => { controller?.abort(); resolve(null); }, timeoutMs);
  });
  const request = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/form-cms/public/${encodeURIComponent(formId)}`, {
        method: 'GET', credentials: 'omit', signal: controller?.signal, headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null; // 404: nothing published yet
      const body: unknown = await res.json();
      if (!isRecord(body)) return null;
      const problem = publishedSchemaProblem(formId, body.schema);
      if (problem) {
        console.warn(`Published schema for ${formId} not used (${problem}); showing the bundled form.`);
        return null;
      }
      return { schema: body.schema as FormSchema, source: 'published' as const, revision: typeof body.revision === 'number' ? body.revision : null };
    } catch {
      return null;
    }
  })();
  try {
    return (await Promise.race([request, timeout])) ?? bundled;
  } finally {
    clearTimeout(timer);
  }
}
