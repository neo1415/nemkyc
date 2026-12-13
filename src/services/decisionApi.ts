import { API_BASE_URL } from '@/config/constants';
import { getCSRFToken } from '@/utils/csrfToken';
import { auth } from '@/firebase/config';
import type { SubmissionDecisionEntry } from '@/lib/decisionReason';

/** Staff: save Processing / Approved / Rejected on a KYC, CDD or NFIU form (decisions.cjs). */
export interface DecisionResponse {
  status: SubmissionDecisionEntry['status'];
  decision: SubmissionDecisionEntry;
  decisionHistory: SubmissionDecisionEntry[];
}

export async function saveSubmissionDecision(
  collection: string,
  id: string,
  status: SubmissionDecisionEntry['status'],
  reason?: string,
): Promise<DecisionResponse> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in again.');
  const [token, csrfToken] = await Promise.all([user.getIdToken(), getCSRFToken().catch(() => '')]);
  const response = await fetch(`${API_BASE_URL}/api/forms/${encodeURIComponent(collection)}/${encodeURIComponent(id)}/decision`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(csrfToken ? { 'CSRF-Token': csrfToken } : {}),
    },
    body: JSON.stringify(reason === undefined ? { status } : { status, reason }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || 'The status was not saved. Try again.');
  return data as DecisionResponse;
}
