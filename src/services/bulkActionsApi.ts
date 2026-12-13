import { API_BASE_URL } from '@/config/constants';
import { getCSRFToken } from '@/utils/csrfToken';
import { auth } from '@/firebase/config';
import type { SubmissionDecisionEntry } from '@/lib/decisionReason';

/**
 * Staff table actions that go through the backend, so the server checks the role and writes the
 * event log (apps/backend/src/routes/bulkActions.cjs and DELETE /api/forms/:collection/:id).
 */
export interface BulkItemResult {
  id: string;
  ok: boolean;
  error?: string;
  emailSent?: boolean | null;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in again.');
  const [token, csrfToken] = await Promise.all([user.getIdToken(), getCSRFToken().catch(() => '')]);
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(csrfToken ? { 'CSRF-Token': csrfToken } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || 'That did not work. Try again.');
  return data as T;
}

const seg = encodeURIComponent;

/** Deletes one submission (admins and super admins). */
export async function deleteSubmission(collection: string, id: string): Promise<void> {
  await call('DELETE', `/api/forms/${seg(collection)}/${seg(id)}`);
}

/** Deletes many submissions of one collection; the result says which were not deleted. */
export async function bulkDeleteSubmissions(collection: string, ids: string[]): Promise<BulkItemResult[]> {
  const data = await call<{ results: BulkItemResult[] }>('POST', `/api/forms/${seg(collection)}/bulk-delete`, { ids });
  return data.results;
}

/** Sets the same decision on many KYC, CDD or NFIU forms of one collection. */
export async function bulkDecideSubmissions(
  collection: string,
  ids: string[],
  status: SubmissionDecisionEntry['status'],
  reason?: string,
): Promise<BulkItemResult[]> {
  const data = await call<{ results: BulkItemResult[] }>('POST', `/api/forms/${seg(collection)}/bulk-decision`, {
    ids,
    status,
    ...(reason ? { reason } : {}),
  });
  return data.results;
}

/**
 * Runs a bulk call per collection (tables that merge several collections) in batches of 100, and
 * turns a failed request into a failed result for each of its records.
 */
export async function runGrouped(
  items: { id: string; collection: string }[],
  perCollection: (collection: string, ids: string[]) => Promise<BulkItemResult[]>,
): Promise<BulkItemResult[]> {
  const groups = new Map<string, string[]>();
  for (const item of items) groups.set(item.collection, [...(groups.get(item.collection) ?? []), item.id]);
  const results: BulkItemResult[] = [];
  for (const [collection, ids] of groups) {
    for (let start = 0; start < ids.length; start += 100) {
      const chunk = ids.slice(start, start + 100);
      try {
        results.push(...(await perCollection(collection, chunk)));
      } catch (error) {
        const message = (error as Error)?.message || 'Not saved. Try again.';
        results.push(...chunk.map((id) => ({ id, ok: false, error: message })));
      }
    }
  }
  return results;
}

/**
 * Runs a single-record backend call for each record in turn, for areas without a bulk route
 * (remediation batches, customer lists). The server checks the role on every call, as for a
 * single action, and logs each one.
 */
export async function runEachItem<T extends { id: string }>(items: T[], perItem: (item: T) => Promise<void>): Promise<BulkItemResult[]> {
  const results: BulkItemResult[] = [];
  for (const item of items) {
    try {
      await perItem(item);
      results.push({ id: item.id, ok: true });
    } catch (error) {
      results.push({ id: item.id, ok: false, error: (error as Error)?.message || 'Not saved. Try again.' });
    }
  }
  return results;
}
