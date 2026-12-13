/**
 * The written reason staff give when they reject a KYC, CDD or NFIU form or decline a claim.
 * Mirrors apps/backend/src/lib/decisionReason.cjs, which is what really decides; this copy only
 * lets the dialog say what is wrong before anything is sent. A test keeps the limits equal.
 */
export const REASON_MIN = 10;
export const REASON_MAX = 1000;

export type ReasonCheck = { ok: true; reason: string } | { ok: false; error: string };

export function checkDecisionReason(raw: unknown): ReasonCheck {
  if (typeof raw !== 'string') {
    return { ok: false, error: `Write the reason the customer will see (at least ${REASON_MIN} characters).` };
  }
  const reason = raw
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (reason.length < REASON_MIN) {
    return { ok: false, error: `Write the reason the customer will see (at least ${REASON_MIN} characters).` };
  }
  if (reason.length > REASON_MAX) {
    return { ok: false, error: `Keep the reason to ${REASON_MAX} characters or fewer.` };
  }
  return { ok: true, reason };
}

/** A staff decision on a KYC, CDD or NFIU form, as the server stores it (decisions.cjs). */
export interface SubmissionDecisionEntry {
  status: 'processing' | 'approved' | 'rejected';
  reason: string | null;
  byUid: string;
  byName: string;
  byRole: string | null;
  /** ISO date-time. */
  at: string;
}

const isEntry = (value: unknown): value is SubmissionDecisionEntry => {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return ['processing', 'approved', 'rejected'].includes(String(entry.status)) && typeof entry.at === 'string';
};

/** Every recorded decision on a record, newest first. Anything malformed is skipped. */
export function decisionHistoryOf(record: Record<string, unknown> | null | undefined): SubmissionDecisionEntry[] {
  const list = Array.isArray(record?.decisionHistory) ? record?.decisionHistory as unknown[] : [];
  const entries = list.filter(isEntry);
  if (entries.length === 0 && isEntry(record?.decision)) entries.push(record?.decision as SubmissionDecisionEntry);
  return [...entries].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** The rejection reason the customer should see: only when the record is rejected now. */
export function currentRejectionReason(record: Record<string, unknown> | null | undefined): string | null {
  if (!record || String(record.status || '').toLowerCase() !== 'rejected') return null;
  const decision = record.decision;
  if (!isEntry(decision) || decision.status !== 'rejected') return null;
  const reason = String(decision.reason || '').trim();
  return reason || null;
}
