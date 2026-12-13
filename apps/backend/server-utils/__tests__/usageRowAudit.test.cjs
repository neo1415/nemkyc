// The dry-run report on OLD api-usage-logs rows (redesign/ANALYTICS-BUGS.md AN-05, AN-06, AN-10).
// Nothing here rewrites a row; the report only counts what a back-fill would touch.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Timestamp } = require('firebase-admin/firestore');
const { summariseRowAudit } = require('../usageRowAudit.cjs');

const at = iso => Timestamp.fromDate(new Date(iso));

test('finds old rows without cost, billed mismatches saved as free, and UTC day keys', () => {
  const rows = [
    // Old match with no stored cost.
    { apiProvider: 'datapro', success: true, timestamp: at('2026-12-02T10:00:00Z'), date: '2026-12-02' },
    // Old mismatch saved as a free failure. At 23:30 UTC it is already the 3rd in Lagos, but its key says the 2nd.
    { apiProvider: 'datapro', success: false, cost: 0, errorCode: 'FIELD_MISMATCH', timestamp: at('2026-12-02T23:30:00Z'), date: '2026-12-02' },
    // New row: has cost, billable and a Lagos day key.
    { apiProvider: 'datapro', success: false, cost: 100, billable: true, errorCode: 'FIELD_MISMATCH', timestamp: at('2026-12-02T23:30:00Z'), date: '2026-12-03' },
    // Outage: a genuine free failure, not a mismatch.
    { apiProvider: 'datapro', success: false, cost: 0, errorCode: 'NETWORK_ERROR', timestamp: at('2026-12-02T10:00:00Z'), date: '2026-12-02' },
  ];
  assert.deepEqual(summariseRowAudit(rows), {
    rows: 4, missingCost: 1, unbilledMismatch: 1, utcDayKey: 1, missingTimestamp: 0, extraSpendIfBilled: 100,
  });
});
