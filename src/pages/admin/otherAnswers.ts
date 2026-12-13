/**
 * The staff record viewer lays answers out with a per-form mapping (src/config/formMappings.ts).
 * Any saved answer the mapping does not list used to be invisible to staff (audit U-03). This
 * returns those answers so the viewer can show them under "Other answers": every stored value is
 * then visible, whatever form version or mapping produced it.
 */

/** Record keys that are bookkeeping, not customer answers. They are shown elsewhere or not at all. */
export const SYSTEM_KEYS = new Set([
  'id', 'collection', 'status', 'createdAt', 'updatedAt', 'submittedAt', 'timestamp', 'ticketId',
  'formType', 'formId', 'formVariant', 'submittedBy', 'submittedByUid', 'userUid', 'userId', 'uid',
  'claim', 'lastClaimStep', 'infoRequest', 'idempotencyKeyHash', 'guestClaimedAt', 'statusHistory', 'lastUpdated', 'updatedBy', 'reviewFlags',
  // Staff decisions (decisions.cjs) and claim photos and videos have sections of their own.
  'decision', 'decisionHistory', 'updaterName', 'evidenceFiles',
  // Identity verification. `identityCheck` and `verified` are written by the server (audit S-08)
  // and shown in the viewer's notice. On records saved before that fix, `verified` was the
  // browser's own claim and `verificationData` a copy of the registry record: neither is a
  // customer answer, and neither should be read as proof, so they are not listed.
  'identityCheck', 'verified', 'verificationData',
]);

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === '' ||
  (Array.isArray(v) && v.every(x => x === '' || x === null || x === undefined)) ||
  (typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !('toDate' in (v as object)) && Object.keys(v as object).length === 0);

/** Keys of `data` with a value that the mapped sections did not show, in stored order. */
export function otherAnswerKeys(data: Record<string, unknown>, shownKeys: Iterable<string>): string[] {
  const shown = new Set(shownKeys);
  return Object.keys(data).filter(k => !shown.has(k) && !SYSTEM_KEYS.has(k) && !k.startsWith('_') && !isEmpty(data[k]));
}
