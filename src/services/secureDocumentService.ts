import { auth } from '@/firebase/config';
import { API_BASE_URL } from '@/config/constants';
import { getCSRFToken } from '@/utils/csrfToken';

export function downloadSubmissionDocument(
  collection: string,
  submissionId: string,
  fieldKey: string,
  suggestedFileName: string,
  /** Which file of a multi-file answer (Form CMS records). */
  index?: number,
): Promise<void> {
  const pick = index ? `?index=${index}` : '';
  return downloadFrom(
    `/api/forms/${encodeURIComponent(collection)}/${encodeURIComponent(submissionId)}/documents/${encodeURIComponent(fieldKey)}${pick}`,
    suggestedFileName,
  );
}

/**
 * A claim document the customer sent after staff asked for it (`key` is the requested document's
 * key), or an offer's discharge voucher (`key` is `dv-<offer version>`).
 */
export function downloadClaimDocument(
  collection: string,
  submissionId: string,
  key: string,
  suggestedFileName: string,
): Promise<void> {
  return downloadFrom(
    `/api/forms/${encodeURIComponent(collection)}/${encodeURIComponent(submissionId)}/claim-documents/${encodeURIComponent(key)}`,
    suggestedFileName,
  );
}

async function downloadFrom(path: string, suggestedFileName: string): Promise<void> {
  const csrfToken = await getCSRFToken();
  const idToken = await auth.currentUser?.getIdToken();
  const response = await fetch(
    `${API_BASE_URL}${path}`,
    {
      credentials: 'include',
      headers: {
        'CSRF-Token': csrfToken,
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
    },
  );

  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.message || result.error || 'Failed to download file');
  }

  const blobUrl = URL.createObjectURL(await response.blob());
  try {
    const anchor = document.createElement('a');
    anchor.href = blobUrl;
    anchor.download = suggestedFileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

/**
 * Why the browser could not read a submission. Firestore refuses a read of a document that does
 * not exist the same way it refuses someone else's (the ownership rule has no record to check),
 * so the server, which can tell the two apart, is asked: 404 means there is no such submission,
 * 403 means it belongs to another account. Anything else is reported as 'denied', as before.
 */
export async function whyUnreadable(collection: string, submissionId: string): Promise<'missing' | 'denied'> {
  try {
    const idToken = await auth.currentUser?.getIdToken();
    const response = await fetch(
      `${API_BASE_URL}/api/forms/${encodeURIComponent(collection)}/${encodeURIComponent(submissionId)}`,
      { credentials: 'include', headers: idToken ? { Authorization: `Bearer ${idToken}` } : {} },
    );
    return response.status === 404 ? 'missing' : 'denied';
  } catch {
    return 'denied';
  }
}
