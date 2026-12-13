import type { GridValidRowModel } from '@mui/x-data-grid';
import { pluralOf, type StaffBulkAction } from './StaffGridToolbar';
import { rolesFor } from '../../config/staffAccess';
import { checkDecisionReason, type SubmissionDecisionEntry } from '../../lib/decisionReason';
import { bulkDecideSubmissions, bulkDeleteSubmissions, runGrouped } from '../../services/bulkActionsApi';

/**
 * The bulk actions of a submissions table, built on the server's bulk routes:
 * - Delete, for the roles that may delete one record (admin, super admin).
 * - Change status (Processing, Approved, Rejected), on KYC, CDD and NFIU tables only, for the roles
 *   that may decide one record. Claims move through the claim steps one at a time instead.
 */

export interface SubmissionBulkOptions<R extends GridValidRowModel> {
  /** The Firestore collection, or a function for tables that merge several. */
  collection: string | ((row: R) => string);
  /** The document id, when the row id is not (rows merged from several collections). */
  idOf?: (row: R) => string;
  noun?: string;
  /** Offer Change status (KYC, CDD and NFIU tables). */
  decisions?: boolean;
  onDeleted?: (ids: string[]) => void;
  onStatusChanged?: (ids: string[], status: string) => void;
}

const STATUS_CHOICES = [
  { value: 'processing', label: 'Processing' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
] as const;

const statusWord = (value?: string) => STATUS_CHOICES.find((c) => c.value === value)?.label.toLowerCase() ?? 'changed';
const plural = (count: number, noun: string) => `${count.toLocaleString('en-NG')} ${count === 1 ? noun : pluralOf(noun)}`;

export function submissionBulkActions<R extends GridValidRowModel>({
  collection,
  idOf,
  noun = 'submission',
  decisions = false,
  onDeleted,
  onStatusChanged,
}: SubmissionBulkOptions<R>): StaffBulkAction<R>[] {
  const collectionOf = (row: R) => (typeof collection === 'function' ? collection(row) : collection);
  const items = (rows: R[]) => rows.map((row) => ({ id: idOf ? idOf(row) : String(row.id), collection: collectionOf(row) }));

  const actions: StaffBulkAction<R>[] = [];
  if (decisions) {
    actions.push({
      key: 'status',
      label: 'Change status',
      roles: rolesFor('kycCdd'),
      choices: STATUS_CHOICES,
      choiceLabel: 'New status',
      needsReason: (choice) => choice === 'rejected',
      checkReason: (_choice, reason) => {
        const checked = checkDecisionReason(reason);
        return checked.ok ? null : checked.error;
      },
      confirmTitle: (count) => `Change the status of ${plural(count, noun)}?`,
      confirmBody: (_count, choice) =>
        choice === 'approved' || choice === 'rejected'
          ? 'Each customer gets the same email as when you decide one form.'
          : 'Customers are not emailed when a form is marked processing.',
      confirmLabel: (count, choice) => `Mark ${count} as ${statusWord(choice)}`,
      doneMessage: (done, choice) => `${plural(done, noun)} marked as ${statusWord(choice)}`,
      run: (rows, { choice, reason }) =>
        runGrouped(items(rows), (name, ids) => bulkDecideSubmissions(name, ids, choice as SubmissionDecisionEntry['status'], reason)),
      onDone: (ids, choice) => onStatusChanged?.(ids, choice ?? ''),
    });
  }
  actions.push({
    key: 'delete',
    label: 'Delete',
    tone: 'danger',
    roles: rolesFor('deleteRecords'),
    confirmTitle: (count) => `Delete ${plural(count, noun)}?`,
    confirmBody: () => 'They are removed for good, with their answers. This cannot be undone.',
    confirmLabel: (count) => `Delete ${plural(count, noun)}`,
    doneMessage: (done) => `${plural(done, noun)} deleted`,
    run: (rows) => runGrouped(items(rows), bulkDeleteSubmissions),
    onDone: (ids) => onDeleted?.(ids),
  });
  return actions;
}
