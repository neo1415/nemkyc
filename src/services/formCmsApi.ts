import { API_BASE_URL } from '@/config/constants';
import { getCSRFToken } from '@/utils/csrfToken';
import { getGuestSessionHeaders } from '@/utils/guestSession';
import { auth } from '@/firebase/config';
import type { FieldError, FormRevision, FormSchema, LintIssue, SchemaChange } from '@/formEngine';
import type { CmsSubmissionRecord } from '@/config/cmsSubmissions';

/** Backend contract: apps/backend/src/routes/formCms.cjs */

/** A question the form reader was unsure about (backend formImport/toSchema.cjs). */
export type ImportUnsure = { key: string; label: string; reason: string };
/** How a form imported from a document was made. */
export type ImportInfo = {
  fileName: string; fileType: string; method: 'pdf-text' | 'docx' | 'ocr'; provider: 'mock' | 'gemini'; model: string | null;
  uncertain: ImportUnsure[]; notes: string[]; importedAt: string; importedBy: string;
};
export type FormDefinition = {
  formId: string; title: string; category: FormSchema['category']; collection: string; route: string;
  publishedRevision: number | null; draftRevision: number | null; draftSeq?: number; updatedAt: string; updatedBy: string;
  /** Made in the CMS with no hand-written customer page; its public page is /forms/:formId. */
  standalone?: boolean;
  origin?: 'document-import';
  importInfo?: ImportInfo;
};
export type ImportResult = { formId: string; revision: number; title: string; fields: number; uncertain: ImportUnsure[]; notes: string[]; provider: string; method: string };
export type StoredRevision = FormRevision & { updatedBy?: string; updatedAt?: string; approvedRevisionHash?: string | null; approvedAt?: string };
export type RevisionSummary = Pick<StoredRevision, 'revision' | 'status' | 'changeNote' | 'createdBy' | 'createdAt' | 'publishedBy' | 'publishedAt' | 'approvedBy'>;
export type FormDetail = { def: FormDefinition; draft: StoredRevision | null; published: StoredRevision | null; history: RevisionSummary[]; changes: SchemaChange[]; issues: LintIssue[] };

export class FormCmsError extends Error {
  constructor(message: string, readonly status: number, readonly problems: string[] = []) { super(message); this.name = 'FormCmsError'; }
}

async function call<T>(method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown, signedIn = true, extraHeaders: Record<string, string> = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...extraHeaders };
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

/** Sends a paper form (PDF, .docx, JPG or PNG) to be read into a new draft form. Admins only. */
async function importDocument(file: File, category: FormSchema['category']): Promise<ImportResult> {
  const user = auth.currentUser;
  if (!user) throw new FormCmsError('Please sign in again.', 401);
  const body = new FormData();
  body.append('category', category);
  body.append('file', file, file.name);
  const headers: Record<string, string> = { Authorization: `Bearer ${await user.getIdToken()}` };
  const csrf = await getCSRFToken().catch(() => '');
  if (csrf) headers['CSRF-Token'] = csrf;
  const res = await fetch(`${API_BASE_URL}/api/form-cms/import`, { method: 'POST', credentials: 'include', headers, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new FormCmsError(data.error || 'We couldn\'t read the document. Please try again.', res.status, data.problems ?? []);
  return data as ImportResult;
}

/** Every record in a CMS submissions collection, newest first (the API pages by 100). */
async function listCmsSubmissions(collection: string): Promise<CmsSubmissionRecord[]> {
  const rows: CmsSubmissionRecord[] = [];
  for (let page = 1; page <= 50; page++) {
    const r = await call<{ data: CmsSubmissionRecord[]; pagination: { totalPages: number } }>('GET', `/api/forms/${id(collection)}?limit=100&page=${page}`);
    rows.push(...r.data);
    if (page >= (r.pagination?.totalPages ?? 1)) break;
  }
  return rows;
}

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
  importDocument,
  /**
   * Answers to a stand-alone form's public page. Signed-in customers send their token, so the
   * record is theirs and shows on their dashboard.
   */
  submitPublic: async (formId: string, answers: Record<string, unknown>) =>
    call<{ ok: true; id: string; ticketId: string; collection: string; revision: number }>('POST', `/api/form-cms/public/${id(formId)}/submit`, { answers }, !!auth.currentUser, await getGuestSessionHeaders()),
  /** The questions of a revision customers answered (published or archived). */
  revisionSchema: (formId: string, revision: number) =>
    call<{ formId: string; revision: number; schema: FormSchema }>('GET', `/api/form-cms/public/${id(formId)}/revisions/${revision}`, undefined, false),
  /**
   * Answers to forms made in the CMS, through the generic submission endpoints (apps/backend/src/
   * routes/forms.cjs), which check the staff member may open the collection.
   */
  submissions: listCmsSubmissions,
  submission: (collection: string, submissionId: string) =>
    call<CmsSubmissionRecord>('GET', `/api/forms/${id(collection)}/${id(submissionId)}`),
  /** Saves a status on the server; approving or rejecting emails the customer. */
  setSubmissionStatus: (collection: string, submissionId: string, status: 'processing' | 'approved' | 'rejected', reason?: string) => {
    const uid = auth.currentUser?.uid ?? '';
    return call<{ success: boolean; emailSent: boolean | null }>('PUT', `/api/forms/${id(collection)}/${id(submissionId)}/status`, { status, updaterUid: uid, ...(reason ? { reason } : {}) });
  },
  validate: (formId: string, answers: Record<string, unknown>) =>
    call<{ ok: boolean; errors: FieldError[]; revision: number }>('POST', `/api/form-cms/${id(formId)}/validate`, { answers }, false),
};
