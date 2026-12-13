// Analytics numbers (audit L-06, redesign/ANALYTICS-BUGS.md) and dates in API responses (L-07).
// Each fixture is small enough to check the expected answer by hand.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Timestamp } = require('firebase-admin/firestore');
const m = require('../usageMetrics.cjs');
const { sanitizeObject } = require('../securityMiddleware.cjs');

// Six calls over 1-3 Dec 2026.
const rows = [
  { apiProvider: 'datapro', success: true, cost: 100, date: '2026-12-01' },
  { apiProvider: 'datapro', success: false, cost: 0, date: '2026-12-01' },
  { apiProvider: 'verifydata', success: true, cost: 50, date: '2026-12-02' }, // a different stored tariff
  { apiProvider: 'verifydata', success: true, date: '2026-12-02' }, // old row without cost: ₦100
  { apiProvider: 'datapro', success: true, cost: 100, date: '2026-12-03' },
  { success: false, cost: null, date: '2026-12-03' }, // provider unknown
];

test('AN-03/05/07: totals, provider split and cost all come from the same rows', () => {
  assert.deepEqual(m.summariseUsage(rows), {
    totalCalls: 6, successfulCalls: 4, failedCalls: 2,
    dataproCalls: 3, verifydataCalls: 2, dataproSuccessCalls: 2, verifydataSuccessCalls: 2,
    dataproCost: 200, verifydataCost: 150, totalCost: 350,
    cacheHits: 0, providerErrors: 2, mockCalls: 0, // old rows have no providerStatus: a failure counts as a provider error
    successRate: 66.67, failureRate: 33.33, availabilityRate: 66.67,
  });
});

test('AN-01: provider and status filters change the numbers', () => {
  const datapro = m.summariseUsage(m.filterRows(rows, { provider: 'datapro', status: 'all' }));
  assert.equal(datapro.totalCalls, 3);
  assert.equal(datapro.totalCost, 200);
  const failed = m.summariseUsage(m.filterRows(rows, { provider: 'all', status: 'failure' }));
  assert.equal(failed.totalCalls, 2);
  assert.equal(failed.totalCost, 0);
  assert.equal(m.summariseUsage(m.filterRows(rows, { status: 'success' })).totalCalls, 4);
});

test('daily chart: one zero-filled entry per day, same cost rule', () => {
  const days = m.summariseByDay(rows, '2026-12-01', '2026-12-04');
  assert.deepEqual(days.map(d => [d.date, d.totalCalls, d.successfulCalls, d.totalCost]), [
    ['2026-12-01', 2, 1, 100],
    ['2026-12-02', 2, 2, 150],
    ['2026-12-03', 2, 1, 100],
    ['2026-12-04', 0, 0, 0],
  ]);
});

test('AN-10/11: days are Lagos days (UTC+1)', () => {
  assert.equal(m.lagosDateKey(new Date('2026-11-30T23:30:00Z')), '2026-12-01'); // 00:30 WAT on 1 Dec
  assert.equal(m.lagosDateKey(new Date('2026-12-01T22:59:59Z')), '2026-12-01');
  assert.equal(m.lagosMonthKey(new Date('2026-11-30T23:00:00Z')), '2026-12');
  const { start, end } = m.lagosRange('2026-12-01', '2026-12-02');
  assert.equal(start.toISOString(), '2026-11-30T23:00:00.000Z');
  assert.equal(end.toISOString(), '2026-12-02T23:00:00.000Z'); // exclusive: includes 23:59:59.999 WAT
});

test('AN-02: periods are exact ranges; the previous period has the same length', () => {
  assert.deepEqual(m.monthDateRange('2024-02'), { startDate: '2024-02-01', endDate: '2024-02-29' });
  assert.deepEqual(m.monthDateRange('2026-12'), { startDate: '2026-12-01', endDate: '2026-12-31' });
  assert.deepEqual(m.previousRange('2024-03-01', '2024-03-15'), { startDate: '2024-02-15', endDate: '2024-02-29' });
  assert.deepEqual(m.eachDateKey('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
});

test('AN-08: cost change compares with the previous period; nothing to compare gives 0', () => {
  assert.equal(m.percentChange(150, 100), 50);
  assert.equal(m.percentChange(50, 200), -75);
  assert.equal(m.percentChange(100, 0), 0);
});

test('AN-23: error rate reads verification attempts and their result', () => {
  const audit = [
    { eventType: 'verification_attempt', result: 'success' },
    { eventType: 'verification_attempt', result: 'failure' },
    { eventType: 'verification_attempt', result: 'error' },
    { eventType: 'api_call', result: 'failure' }, // not an attempt
  ];
  const r = m.summariseErrorRate(audit);
  assert.deepEqual([r.total, r.failed], [3, 2]);
  assert.equal(r.errorRate, 2 / 3);
  assert.deepEqual(m.summariseErrorRate([]), { errorRate: 0, total: 0, failed: 0 });
});

test('F1/AN-09: dates in API responses are ISO strings, not {}', () => {
  const when = new Date('2026-12-02T09:15:30.250Z');
  const out = sanitizeObject({
    createdAt: when,
    updatedAt: Timestamp.fromDate(when),
    nested: [{ at: when, serviceid: 'secret' }],
    broken: new Date('nope'),
    plain: { a: 1 },
  });
  assert.deepEqual(out, {
    createdAt: '2026-12-02T09:15:30.250Z',
    updatedAt: '2026-12-02T09:15:30.250Z',
    nested: [{ at: '2026-12-02T09:15:30.250Z' }],
    broken: null,
    plain: { a: 1 },
  });
});

test('AN-04: counters use atomic increments, so simultaneous calls are not lost', async () => {
  const { FieldValue } = require('firebase-admin/firestore');
  const { trackDataproAPICall } = require('../apiUsageTracker.cjs');
  const writes = [];
  const db = {
    collection: name => ({
      doc: id => ({
        set: async (data, options) => writes.push({ name, id, data, options }),
        get: async () => { throw new Error('counters must not be read and rewritten'); },
      }),
      add: async data => writes.push({ name, data }),
    }),
  };

  await trackDataproAPICall(db, { nin: '0000*******', success: false, listId: null });

  const counters = writes.filter(w => w.name === 'api-usage');
  assert.equal(counters.length, 2); // daily + monthly
  for (const w of counters) {
    assert.deepEqual(w.options, { merge: true });
    assert.ok(w.data.totalCalls.isEqual(FieldValue.increment(1)));
    assert.ok(w.data.failedCalls.isEqual(FieldValue.increment(1)));
    assert.ok(w.data.successCalls.isEqual(FieldValue.increment(0)));
  }
  const [log] = writes.filter(w => w.name === 'api-usage-logs');
  assert.equal(log.data.cost, 0);
  assert.equal(log.data.success, false);
  assert.equal(log.data.date, m.lagosDateKey(new Date()));
});
