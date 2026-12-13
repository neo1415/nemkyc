'use strict';

/**
 * What is wrong with OLD `api-usage-logs` rows (written before the cost/billable fields and Lagos
 * day keys existed). Used only by the dry-run report scripts/report-usage-rows.cjs: nothing here
 * writes, and no row is ever rewritten by the app. See redesign/ANALYTICS-BUGS.md AN-05, AN-06, AN-10.
 */

const { lagosDateKey } = require('./usageMetrics.cjs');

const LEGACY_TARIFF = require('./costCalculator.cjs').LEGACY_TARIFF.datapro;

function rowInstant(row) {
  const t = row.timestamp;
  if (t && typeof t.toDate === 'function') return t.toDate();
  if (t instanceof Date) return t;
  return null;
}

/** Flags for one row. */
function auditUsageRow(row) {
  const when = rowInstant(row);
  return {
    // No stored cost: the screens fall back to ₦100 per match.
    missingCost: row.cost === undefined || row.cost === null,
    // Written before `billable`: a billed "no match" was saved as a free failure.
    unbilledMismatch: row.billable === undefined && row.success === false && row.errorCode === 'FIELD_MISMATCH',
    // The row's day key is UTC (before 01:00 WAT it is the day before the Lagos day).
    utcDayKey: Boolean(when) && typeof row.date === 'string' && row.date !== lagosDateKey(when),
    missingTimestamp: !when,
  };
}

/** Totals over many rows, plus the spend the screens would gain if mismatches were billed. */
function summariseRowAudit(rows) {
  const t = { rows: 0, missingCost: 0, unbilledMismatch: 0, utcDayKey: 0, missingTimestamp: 0, extraSpendIfBilled: 0 };
  for (const row of rows) {
    const flags = auditUsageRow(row);
    t.rows++;
    for (const key of ['missingCost', 'unbilledMismatch', 'utcDayKey', 'missingTimestamp']) if (flags[key]) t[key]++;
    if (flags.unbilledMismatch) t.extraSpendIfBilled += LEGACY_TARIFF;
  }
  return t;
}

module.exports = { auditUsageRow, summariseRowAudit };
