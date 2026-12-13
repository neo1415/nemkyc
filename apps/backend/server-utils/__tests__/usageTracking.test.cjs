// What a verification call costs and how it is recorded (redesign/ANALYTICS-BUGS.md:
// AN-05, AN-06, AN-12, AN-14, AN-16, AN-18, AN-22, AN-30). Fixtures are small enough to check by hand.
const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../usageMetrics.cjs');
const tracker = require('../apiUsageTracker.cjs');
const scan = require('../auditLogScan.cjs');
const docAi = require('../documentAiUsage.cjs');

const MOCK = 'MOCK_IDENTITY_PROVIDERS';
function withEnv(env, fn) {
  const saved = {};
  for (const key of Object.keys(env)) {
    saved[key] = process.env[key];
    if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key];
  }
  try { return fn(); } finally {
    for (const key of Object.keys(saved)) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
}
const broker = { userId: 'broker-1', userName: 'Broker One', userEmail: 'b1@example.com' };
const noOwner = { userId: 'unknown', userName: 'Unknown User', userEmail: 'unknown' };
const nin = { apiProvider: 'datapro', apiType: 'nin_verification', maskedField: 'ninMasked', maskedValue: '0000*******' };
const cac = { apiProvider: 'verifydata', apiType: 'cac_verification', maskedField: 'rcNumberMasked', maskedValue: 'RC00*******' };

test('AN-05: the price comes from the configured tariff, not a fixed 100', () => {
  withEnv({ NIN_VERIFICATION_COST: '65', CAC_VERIFICATION_COST: '120', [MOCK]: undefined }, () => {
    assert.equal(tracker.calculateCost('datapro', true), 65);
    assert.equal(tracker.calculateCost('verifydata', true), 120);
    assert.equal(tracker.calculateCost('datapro', false), 0);
    assert.equal(tracker.buildUsageRow(nin, { success: true }, broker).cost, 65);
  });
  withEnv({ NIN_VERIFICATION_COST: undefined, CAC_VERIFICATION_COST: undefined, [MOCK]: undefined }, () => {
    assert.equal(tracker.calculateCost('datapro', true), 100); // default tariff
  });
});

test('AN-06: a billed lookup that did not match is a failed match but is paid for', () => {
  withEnv({ NIN_VERIFICATION_COST: undefined, [MOCK]: undefined }, () => {
    const mismatch = tracker.buildUsageRow(nin, { success: false, billable: true, errorCode: 'FIELD_MISMATCH' }, broker);
    assert.deepEqual(
      [mismatch.success, mismatch.billable, mismatch.providerStatus, mismatch.cost],
      [false, true, 'ok', 100]
    );
    const outage = tracker.buildUsageRow(nin, { success: false, errorCode: 'NETWORK_ERROR' }, broker);
    assert.deepEqual([outage.success, outage.billable, outage.providerStatus, outage.cost], [false, false, 'error', 0]);
    const match = tracker.buildUsageRow(nin, { success: true }, broker);
    assert.deepEqual([match.success, match.billable, match.providerStatus, match.cost], [true, true, 'ok', 100]);
  });
});

test('AN-22: mock lookups are tagged and cost nothing', () => {
  withEnv({ [MOCK]: 'true' }, () => {
    const row = tracker.buildUsageRow(cac, { success: true }, broker);
    assert.equal(row.mock, true);
    assert.equal(row.cost, 0);
    assert.equal(tracker.callCost('datapro', true), 0);
  });
  // Even a mock row that carries a price is counted as free.
  assert.equal(m.rowCost({ apiProvider: 'datapro', success: true, cost: 100, mock: true }), 0);
});

test('AN-14: a call with no list is credited to the person who made it, else to "unknown"', () => {
  const own = tracker.buildUsageRow(nin, { success: true, listId: 'l1' }, broker);
  assert.deepEqual([own.userId, own.userEmail], ['broker-1', 'b1@example.com']);
  const signedIn = tracker.buildUsageRow(nin, { success: true, actorUid: 'u9', actorEmail: 'u9@example.com' }, noOwner);
  assert.deepEqual([signedIn.userId, signedIn.userEmail], ['u9', 'u9@example.com']);
  const guest = tracker.buildUsageRow(nin, { success: true }, noOwner);
  assert.equal(guest.userId, 'unknown');
  // A list owner wins over the person who triggered the call.
  assert.equal(tracker.buildUsageRow(nin, { success: true, actorUid: 'u9' }, broker).userId, 'broker-1');
});

// One day of calls: A matched, B mismatched (billed), C outage, D mock, E cache hit, F other tariff.
const day = [
  { apiProvider: 'datapro', success: true, providerStatus: 'ok', cost: 100, userId: 'u1' },                       // A
  { apiProvider: 'datapro', success: false, billable: true, providerStatus: 'ok', cost: 100, userId: 'u1' },      // B
  { apiProvider: 'datapro', success: false, providerStatus: 'error', cost: 0, userId: 'u2' },                     // C
  { apiProvider: 'verifydata', success: true, providerStatus: 'ok', cost: 100, mock: true, userId: 'u2' },        // D
  { apiProvider: 'datapro', success: true, source: 'cache', cost: 0, userId: 'u2' },                              // E
  { apiProvider: 'verifydata', success: true, providerStatus: 'ok', cost: 50, userId: 'u1' },                     // F
];

test('AN-06/18/22: the numbers count provider calls, show cache hits apart and bill what was billed', () => {
  const s = m.summariseUsage(day);
  // Provider calls: A B C D F = 5 (E is a cache hit). Matched: A D F = 3. Not matched: B C = 2.
  assert.deepEqual([s.totalCalls, s.successfulCalls, s.failedCalls, s.cacheHits], [5, 3, 2, 1]);
  // Datapro A B C = 3 calls, cost 100 + 100 + 0; VerifyData D F = 2 calls, cost 0 (mock) + 50.
  assert.deepEqual([s.dataproCalls, s.dataproCost, s.verifydataCalls, s.verifydataCost, s.totalCost], [3, 200, 2, 50, 250]);
  // Only C got no answer from the provider: 4 of 5 answered. Match rate is 3 of 5.
  assert.deepEqual([s.providerErrors, s.availabilityRate, s.successRate, s.mockCalls], [1, 80, 60, 1]);
});

test('AN-14: every call is credited to exactly one user', () => {
  const byUser = m.groupByUser(day.concat({ apiProvider: 'datapro', success: true }));
  assert.deepEqual([...byUser.keys()], ['u1', 'u2', 'unknown']);
  // u1: A B F = 3 calls, cost 250. u2: C D (E is a cache hit) = 2 calls, cost 0.
  const u1 = m.summariseUsage(byUser.get('u1'));
  const u2 = m.summariseUsage(byUser.get('u2'));
  assert.deepEqual([u1.totalCalls, u1.totalCost, u2.totalCalls, u2.totalCost, u2.cacheHits], [3, 250, 2, 0, 1]);
});

test('AN-18: a cache hit is written as a free, non-billable row', async () => {
  const writes = [];
  const db = { collection: name => ({ add: async data => writes.push({ name, data }) }) };
  await tracker.trackCacheHit(db, { apiProvider: 'datapro', maskedValue: '0000*******', actorUid: 'u9', actorEmail: 'u9@example.com' });
  const [{ name, data }] = writes;
  assert.equal(name, 'api-usage-logs');
  assert.deepEqual(
    [data.source, data.billable, data.cost, data.userId, data.ninMasked, data.date],
    ['cache', false, 0, 'u9', '0000*******', m.lagosDateKey(new Date())]
  );
});

test('AN-16/AN-23: the pending row written before a lookup is not an attempt outcome', () => {
  const audit = [
    { eventType: 'verification_attempt', result: 'pending' },
    { eventType: 'verification_attempt', result: 'success' },
    { eventType: 'verification_attempt', result: 'pending' },
    { eventType: 'verification_attempt', result: 'failure' },
  ];
  const r = m.summariseErrorRate(audit);
  assert.deepEqual([r.total, r.failed, r.errorRate], [2, 1, 0.5]);
});

// ----- audit-log list (AN-12, AN-16) -----

function auditRow(id, fields) {
  return { id, data: () => ({ eventType: 'verification_attempt', verificationType: 'NIN', createdAt: new Date('2026-12-02T10:00:00Z'), ...fields }) };
}
// 1,200 newest-first rows: every 10th is a failure, every 7th a CAC lookup, every 50th a pending row.
const history = Array.from({ length: 1200 }, (_, i) => auditRow(`r${i}`, {
  result: i % 50 === 0 ? 'pending' : i % 10 === 0 ? 'failure' : 'success',
  verificationType: i % 7 === 0 ? 'CAC' : 'NIN',
}));
const pagesOf = rows => async after => {
  const from = after ? rows.findIndex(r => r.id === after.id) + 1 : 0;
  return { docs: rows.slice(from, from + scan.PAGE_SIZE) };
};

test('AN-12: filters apply to the whole period, not the newest 1,000 rows', async () => {
  // Failures: i = 10, 20, ... 1190 except multiples of 50 (those are pending) = 119 - 23 = 96.
  const failed = await scan.collectMatching({ fetchPage: pagesOf(history), filters: { status: 'failure' }, limit: 5000 });
  assert.equal(failed.logs.length, 96);
  assert.equal(failed.truncated, false);
  assert.ok(failed.logs.some(l => l.id === 'r1190')); // beyond row 1,000: the old route never saw it
  // Datapro failures: failures that are not CAC rows (multiples of 7).
  const datapro = await scan.collectMatching({ fetchPage: pagesOf(history), filters: { provider: 'datapro', status: 'failure' }, limit: 5000 });
  const expected = history.filter((_, i) => i % 10 === 0 && i % 50 !== 0 && i % 7 !== 0).length;
  assert.equal(datapro.logs.length, expected);
});

test('AN-12/16: a limit says so; pending rows are hidden unless asked for', async () => {
  const some = await scan.collectMatching({ fetchPage: pagesOf(history), filters: {}, limit: 100 });
  assert.equal(some.logs.length, 100);
  assert.equal(some.truncated, true);
  assert.ok(some.logs.every(l => l.status !== 'pending'));
  const pending = await scan.collectMatching({ fetchPage: pagesOf(history), filters: { status: 'pending' }, limit: 5000 });
  assert.equal(pending.logs.length, 24); // i = 0, 50, ... 1150
  // Other event types and unrelated rows are not verification events.
  assert.equal(scan.toAuditEntry('x', { eventType: 'security_event' }), null);
  assert.equal(scan.toAuditEntry('x', { eventType: 'api_call', apiName: 'datapro', success: false }).status, 'failure');
});

// ----- Google Document AI (AN-30) -----

test('AN-30: Document AI calls and pages are counted; cost only when a price is set', () => {
  const row = { documentType: 'cac', mimeType: 'application/pdf', pages: 3, success: true, userId: 'u1' };
  assert.deepEqual(docAi.buildDocumentAiRow(row, {}).cost, null); // no price set: never an invented cost
  assert.equal(docAi.buildDocumentAiRow(row, { DOCUMENT_AI_COST_PER_PAGE: '7.5' }).cost, 22.5);
  assert.equal(docAi.buildDocumentAiRow({ ...row, pages: undefined }, {}).pages, 0);
  const rows = [
    { pages: 3, success: true, cost: 22.5 },
    { pages: 1, success: true, cost: 7.5 },
    { pages: 0, success: false, cost: 0 },
  ];
  assert.deepEqual(docAi.summariseDocumentAi(rows), { calls: 3, failedCalls: 1, pages: 4, cost: 30 });
  assert.deepEqual(docAi.summariseDocumentAi([{ pages: 2, success: true, cost: null }]), { calls: 1, failedCalls: 0, pages: 2, cost: null });
});
