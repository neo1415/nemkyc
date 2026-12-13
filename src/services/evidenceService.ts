import { API_BASE_URL } from '@/config/constants';
import { checkEvidenceFile, type ClaimEvidenceFile, type EvidenceUpload } from '@/config/evidencePolicy';
import { getCSRFToken } from '@/utils/csrfToken';
import { getGuestSessionHeaders } from '@/utils/guestSession';

/**
 * Claim photos and videos (apps/backend/src/routes/claimEvidence.cjs). Uploads use
 * XMLHttpRequest because fetch cannot report upload progress.
 */

export interface UploadHandle {
  promise: Promise<EvidenceUpload>;
  cancel: () => void;
}

export class EvidenceUploadCancelled extends Error {
  constructor() {
    super('Upload cancelled');
    this.name = 'EvidenceUploadCancelled';
  }
}

export function uploadEvidence(file: File, onProgress: (fraction: number) => void): UploadHandle {
  const xhr = new XMLHttpRequest();
  let cancelled = false;
  const promise = (async () => {
    const policy = checkEvidenceFile(file);
    if (!policy.ok) throw new Error(policy.reason);
    const [csrfToken, guestHeaders] = await Promise.all([getCSRFToken().catch(() => ''), getGuestSessionHeaders()]);
    if (cancelled) throw new EvidenceUploadCancelled();
    const body = new FormData();
    body.append('file', file, file.name);
    return new Promise<EvidenceUpload>((resolve, reject) => {
      xhr.open('POST', `${API_BASE_URL}/api/public/evidence-upload`);
      xhr.withCredentials = true;
      if (csrfToken) xhr.setRequestHeader('CSRF-Token', csrfToken);
      Object.entries(guestHeaders).forEach(([name, value]) => xhr.setRequestHeader(name, value));
      xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress(event.loaded / event.total); };
      xhr.onabort = () => reject(new EvidenceUploadCancelled());
      xhr.onerror = () => reject(new Error('The upload stopped. Check your connection and try again.'));
      xhr.onload = () => {
        let result: Record<string, unknown> = {};
        try { result = JSON.parse(xhr.responseText || '{}'); } catch { /* not JSON */ }
        if (xhr.status === 201 && typeof result.url === 'string') {
          resolve({ url: result.url, name: String(result.name || file.name), contentType: String(result.contentType || file.type), size: Number(result.size || file.size) });
        } else {
          reject(new Error(typeof result.message === 'string' ? result.message : 'We could not add this file. Please try again.'));
        }
      };
      xhr.send(body);
    });
  })();
  return {
    promise,
    cancel: () => { cancelled = true; xhr.abort(); },
  };
}

async function authHeaders(): Promise<Record<string, string>> {
  const { auth } = await import('@/firebase/config');
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in again.');
  const [token, csrfToken] = await Promise.all([user.getIdToken(), getCSRFToken()]);
  return { Authorization: `Bearer ${token}`, 'CSRF-Token': csrfToken };
}

/** Adds uploaded photos and videos to a submitted claim. Returns the claim's full list. */
export async function addClaimEvidence(collection: string, id: string, files: EvidenceUpload[]): Promise<ClaimEvidenceFile[]> {
  const response = await fetch(`${API_BASE_URL}/api/claims/${encodeURIComponent(collection)}/${encodeURIComponent(id)}/evidence`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ files: files.map(({ url, name }) => ({ url, name })) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'We could not add these files. Please try again.');
  return data.evidenceFiles as ClaimEvidenceFile[];
}

/** The file itself, for a preview or a download (staff of the unit, or the claim's owner). */
export async function fetchEvidenceBlob(collection: string, id: string, key: string): Promise<Blob> {
  const response = await fetch(
    `${API_BASE_URL}/api/forms/${encodeURIComponent(collection)}/${encodeURIComponent(id)}/claim-documents/${encodeURIComponent(key)}`,
    { credentials: 'include', headers: await authHeaders() },
  );
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.message || result.error || 'The file could not be opened.');
  }
  return response.blob();
}
