/**
 * Row-number columns ("S/N") that some uploads and old exports carry. They are bookkeeping, not
 * answers, so viewers and tables skip them.
 *
 * The check used to be `key.includes('sn')` / `label.includes('serial')`, which also hid real
 * answers: witnessName, employersName, agentsName, businessNature, otherOwnersName and intPassNo
 * (international passport number). Only these exact names count now.
 */
const SERIAL_KEYS = new Set(['sn', 's/n', 's_n', 'serialnumber', 'serial_number', 'serialno', 'rownumber', 'row_number']);
const SERIAL_LABELS = new Set(['s/n', 'sn', 's.n', 's.n.', 'serial number', 'serial no', 'serial no.', 'row number']);

export function isSerialNumberField(field: { key: string; label?: string }): boolean {
  if (SERIAL_KEYS.has(field.key.trim().toLowerCase())) return true;
  const label = field.label?.trim().toLowerCase();
  return label !== undefined && SERIAL_LABELS.has(label);
}
