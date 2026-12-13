'use strict';

/**
 * Keeps national identifiers out of plain sight in `identity-entries` (audit S-10).
 *
 * An uploaded list row is stored in `entry.data` with every column. The NIN, BVN and CAC/RC
 * columns used to stay there in plain text, next to the encrypted copies. Now:
 *   - the number is stored once, encrypted, in a top-level field (`nin`, `bvn`, `cac`);
 *   - the column in `entry.data` keeps only a mask with the last four characters, for display.
 *
 * Readers call identityNumberOf(), which also understands entries written before this change
 * (plain text in `data` or at the top level), so nothing breaks before the clean-up script
 * (scripts/strip-plaintext-identity.cjs) has run.
 *
 * A column called just "Registration Number" is left alone: in a list of motor policies it is a
 * number plate, and a company's RC number is public record. Columns named CAC or RC number are
 * treated as the CAC number.
 */

/** Column names, lower-cased with spaces, dashes and underscores removed, per identifier. */
const COLUMN_NAMES = {
  nin: ['nin', 'ninnumber', 'nationalidentificationnumber', 'nationalidnumber'],
  bvn: ['bvn', 'bvnnumber', 'bvnumber', 'bankverificationnumber'],
  cac: ['cac', 'cacnumber', 'rcnumber', 'cacregistrationnumber'],
};
const KINDS = Object.keys(COLUMN_NAMES);

const EMPTY_VALUES = new Set(['', 'n/a', 'na', '-', 'nil', 'none']);
const isBlank = (value) => value === null || value === undefined || EMPTY_VALUES.has(String(value).trim().toLowerCase());

const isEncryptedValue = (value) => Boolean(value) && typeof value === 'object'
  && typeof value.encrypted === 'string' && typeof value.iv === 'string';

/** 'nin' | 'bvn' | 'cac', or null for any other column. */
function identityColumnKind(columnName) {
  const normalised = String(columnName || '').toLowerCase().replace(/[\s_-]/g, '');
  return KINDS.find((kind) => COLUMN_NAMES[kind].includes(normalised)) || null;
}

/** '12345678901' -> '*******8901'. Short values are masked completely. */
function maskIdentityNumber(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (text.length <= 4) return '*'.repeat(text.length);
  return '*'.repeat(text.length - 4) + text.slice(-4);
}

/** True for a value this module has already masked. */
const isMasked = (value) => typeof value === 'string' && /^\*+[^*]{0,4}$/.test(value);

/** The plain-text identity values still present in a stored row: [{ column, kind, value }]. */
function plaintextIdentityColumns(data) {
  const found = [];
  for (const [column, value] of Object.entries(data || {})) {
    const kind = identityColumnKind(column);
    if (!kind || isBlank(value) || isMasked(value) || typeof value === 'object') continue;
    found.push({ column, kind, value: String(value).trim() });
  }
  return found;
}

/**
 * Splits an uploaded row into what may be stored.
 * @returns { data, encrypted } where `data` is the row with identity columns masked and
 *   `encrypted` holds one encrypted value per identifier found ({ nin, bvn, cac }).
 * Throws if encryption fails: the caller must not store the row (fail closed, never plain text).
 */
function protectIdentityColumns(row, encryptData) {
  const data = { ...row };
  const encrypted = {};
  for (const { column, kind, value } of plaintextIdentityColumns(row)) {
    if (!encrypted[kind]) encrypted[kind] = encryptData(value);
    data[column] = maskIdentityNumber(value);
  }
  return { data, encrypted };
}

/**
 * The entry's NIN / BVN / CAC number in plain text, or null when it has none.
 * Reads the encrypted top-level field; falls back to plain text left by older code.
 * Throws if the encrypted value cannot be decrypted.
 */
function identityNumberOf(entry, kind, decryptData) {
  const stored = entry?.[kind];
  if (isEncryptedValue(stored)) return decryptData(stored.encrypted, stored.iv);
  if (typeof stored === 'object' && stored !== null) return null;
  if (!isBlank(stored) && !isMasked(stored)) return String(stored).trim();
  const legacy = plaintextIdentityColumns(entry?.data).find((column) => column.kind === kind);
  return legacy ? legacy.value : null;
}

/** Masked form of the entry's number for screens ('*******8901'), or null. Never throws. */
function maskedIdentityNumberOf(entry, kind, decryptData) {
  try {
    const number = identityNumberOf(entry, kind, decryptData);
    return number ? maskIdentityNumber(number) : null;
  } catch {
    return '[unreadable]';
  }
}

/**
 * Field-by-field match results without the values. The provider matchers return
 * { field: { api, excel, matched } }, where `api` is the registry's value (name, date of birth,
 * phone). Only the yes/no is kept on the entry.
 */
function matchOutcomeOnly(details) {
  if (!details || typeof details !== 'object') return null;
  const outcome = {};
  for (const [field, result] of Object.entries(details)) {
    if (result && typeof result === 'object') outcome[field] = { matched: Boolean(result.matched) };
  }
  return outcome;
}

module.exports = {
  identityColumnKind,
  identityNumberOf,
  isEncryptedValue,
  isMasked,
  maskIdentityNumber,
  maskedIdentityNumberOf,
  matchOutcomeOnly,
  plaintextIdentityColumns,
  protectIdentityColumns,
};
