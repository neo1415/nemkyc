import { API_BASE_URL } from '@/config/constants';
import { getCSRFToken } from '@/utils/csrfToken';
import { auth } from '@/firebase/config';
import type { FieldError, FormRevision, FormSchema, LintIssue, SchemaChange } from '@/formEngine';

/** Backend contract: apps/backend/src/routes/formCms.cjs */

export type FormDefinition = {
  formId: string; title: string; category: FormSchema['category']; collection: string; route: string;
  publishedRevision: number | null; draftRevision: number | null; draftSeq?: number; updatedAt: string; updatedBy: string;
};
export type StoredRevision = FormRevision & { updatedBy?: string; updatedAt?: string; approvedRevisionHash?: string | null; approvedAt?: string };
export type RevisionSummary = Pick<StoredRevision, 'revision' | 'status' | 'changeNote' | 'createdBy' | 'createdAt' | 'publishedBy' | 'publishedAt' | 'approvedBy'>;
export type FormDetail = { def: FormDefinition; draft: StoredRevision | null; published: StoredRevision | null; history: RevisionSummary[]; changes: SchemaChange[]; issues: LintIssue[] };

export class FormCmsError extends Error {
  constructor(message: string, readonly status: number, readonly problems: string[] = []) { super(message); this.name = 'FormCmsError'; }
}

async function call<T>(method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown, signedIn = true): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (signedIn) {
    const user = auth.currentUser;
    if (!user) throw new FormCmsError('Please sign in again.', 401);
    headers.Authorization = `Bearer ${await user.getIdToken()}`;
  }
  if (method !== 'GET') headers['CSRF-Token'] = await getCSRFToken();
  const res = await fetch(`${API_BASE_URL}${path}`, { method, credentials: 'include', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new FormCmsError(data.error || data.message || 'The request failed. Please try again.', res.status, data.problems ?? []);
  return data as T;
}

const id = encodeURIComponent;

export const formCmsApi = {
  list: () => call<{ forms: FormDefinition[] }>('GET', '/api/form-cms'),
  get: (formId: string) => call<FormDetail>('GET', `/api/form-cms/${id(formId)}`),
  /** base: the draft revision and save sequence the editor loaded; a mismatch returns 409. */
  saveDraft: (formId: string, schema: FormSchema, base: { revision: number | null; seq: number }, changeNote?: string) =>
    call<{ revision: number; seq: number; issues: LintIssue[]; changes: SchemaChange[] }>('PUT', `/api/form-cms/${id(formId)}/draft`, { schema, baseRevision: base.revision, baseSeq: base.seq, changeNote }),
  approve: (formId: string) => call<{ ok: true }>('POST', `/api/form-cms/${id(formId)}/approve`, {}),
  publish: (formId: string, changeNote?: string) => call<{ published: number }>('POST', `/api/form-cms/${id(formId)}/publish`, { changeNote }),
  restore: (formId: string, revision: number) => call<{ revision: number }>('POST', `/api/form-cms/${id(formId)}/restore/${revision}`, {}),
  publicSchema: (formId: string) => call<{ formId: string; revision: number; schema: FormSchema }>('GET', `/api/form-cms/public/${id(formId)}`, undefined, false),
  validate: (formId: string, answers: Record<string, unknown>) =>
    call<{ ok: boolean; errors: FieldError[]; revision: number }>('POST', `/api/form-cms/${id(formId)}/validate`, { answers }, false),
};
