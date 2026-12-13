import { Timestamp, type DocumentData } from 'firebase/firestore';
import { API_BASE_URL } from '@/config/constants';
import { getCSRFToken } from '@/utils/csrfToken';
import { auth } from '@/firebase/config';

/**
 * Submission records through the backend (apps/backend/src/routes/forms.cjs) instead of reading
 * Firestore from the browser. Identity and bank numbers are stored encrypted, so only the server can
 * read them:
 *   - lists (tables, CSV) carry masks such as "*******8901";
 *   - one record (viewers, PDFs, edits) carries the real values, for staff allowed that form type
 *     or the customer who owns it. Each opening is audit-logged on the server.
 * Dates come back as Firestore Timestamps, as they did from getDocs/getDoc.
 */

export class SubmissionApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = 'SubmissionApiError'; }
}

export type SubmissionRecord = DocumentData & { id: string; collection?: string };

async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, body?: unknown): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new SubmissionApiError('Please sign in again.', 401);
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` };
  if (method !== 'GET') headers['CSRF-Token'] = await getCSRFToken();
  const res = await fetch(`${API_BASE_URL}${path}`, { method, credentials: 'include', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new SubmissionApiError(data.error || data.message || 'The request failed. Please try again.', res.status);
  return data as T;
}

const enc = encodeURIComponent;

/** Firestore Timestamps arrive as { _seconds, _nanoseconds }; turn them back into Timestamps. */
export function reviveTimestamps<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reviveTimestamps) as T;
  if (value && typeof value === 'object') {
    const v = value as Record<string, unknown>;
    const keys = Object.keys(v);
    if (keys.length === 2 && typeof v._seconds === 'number' && typeof v._nanoseconds === 'number') {
      return new Timestamp(v._seconds, v._nanoseconds) as T;
    }
    return Object.fromEntries(keys.map((k) => [k, reviveTimestamps(v[k])])) as T;
  }
  return value;
}

/** Every record in these collections, newest first, with identity and bank numbers masked. */
export async function listSubmissions(collections: string | string[]): Promise<SubmissionRecord[]> {
  const names = Array.isArray(collections) ? collections : [collections];
  const { data } = await call<{ data: SubmissionRecord[] }>('POST', '/api/forms/multiple', { collections: names });
  return reviveTimestamps(data);
}

/** One record with its real values, or null when it does not exist. */
export async function getSubmission(collection: string, id: string): Promise<SubmissionRecord | null> {
  try {
    return reviveTimestamps(await call<SubmissionRecord>('GET', `/api/forms/${enc(collection)}/${enc(id)}`));
  } catch (error) {
    if (error instanceof SubmissionApiError && error.status === 404) return null;
    throw error;
  }
}

/** Staff correction of one answer; the server re-encrypts identity and bank numbers. */
export async function editSubmissionAnswer(collection: string, id: string, field: string, value: unknown): Promise<void> {
  await call('PATCH', `/api/forms/${enc(collection)}/${enc(id)}/answers`, { field, value });
}

/** Status change through the server (it records the decision and emails the customer). */
export async function setSubmissionStatus(collection: string, id: string, status: string): Promise<void> {
  await call('PUT', `/api/forms/${enc(collection)}/${enc(id)}/status`, { status, updaterUid: auth.currentUser?.uid ?? '' });
}

/** The shape of a Firestore document snapshot, so screens keep their existing mapping code. */
export type SubmissionDoc = { id: string; exists: () => boolean; data: () => DocumentData };

const asDoc = (record: SubmissionRecord): SubmissionDoc => {
  const { id, collection: _collection, ...data } = record;
  return { id, exists: () => true, data: () => data };
};

/** listSubmissions as a query snapshot ({ docs, empty, size }). */
export async function listSubmissionDocs(collections: string | string[]): Promise<{ docs: SubmissionDoc[]; empty: boolean; size: number }> {
  const docs = (await listSubmissions(collections)).map(asDoc);
  return { docs, empty: docs.length === 0, size: docs.length };
}

/** getSubmission as a document snapshot (exists() is false when there is no such record). */
export async function getSubmissionDoc(collection: string, id: string): Promise<SubmissionDoc> {
  const record = await getSubmission(collection, id);
  return record ? asDoc(record) : { id, exists: () => false, data: () => ({}) };
}
