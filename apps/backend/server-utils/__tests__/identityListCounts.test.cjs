const test = require('node:test');
const assert = require('node:assert/strict');
const { counterFor, refreshListCounts, refreshListCountsQuietly } = require('../identityListCounts.cjs');

/** A small in-memory stand-in for the Firestore calls refreshListCounts makes. */
function fakeDb(entries) {
  const writes = [];
  const query = (filters) => ({
    where: (field, op, value) => query([...filters, { field, op, value }]),
    count: () => ({
      get: async () => {
        const n = entries.filter((entry) => filters.every(({ field, op, value }) =>
          op === 'in' ? value.includes(entry[field]) : entry[field] === value)).length;
        return { data: () => ({ count: n }) };
      },
    }),
  });
  return {
    writes,
    collection: (name) => ({
      where: (field, op, value) => query([{ field, op, value }]),
      doc: (id) => ({ update: async (data) => writes.push({ name, id, data }) }),
    }),
  };
}

test('each status belongs to one counter', () => {
  assert.equal(counterFor('verified'), 'verifiedCount');
  assert.equal(counterFor('verification_failed'), 'failedCount');
  assert.equal(counterFor('failed'), 'failedCount');
  assert.equal(counterFor('link_sent'), 'linkSentCount');
  for (const status of ['pending', 'email_failed', undefined]) assert.equal(counterFor(status), 'pendingCount');
});

test('counters are recounted from the entries of that list only', async () => {
  const db = fakeDb([
    { listId: 'a', status: 'verified' },
    { listId: 'a', status: 'verified' },
    { listId: 'a', status: 'link_sent' },
    { listId: 'a', status: 'verification_failed' },
    { listId: 'a', status: 'failed' },
    { listId: 'a', status: 'email_failed' },
    { listId: 'a', status: 'pending' },
    { listId: 'b', status: 'verified' },
  ]);
  const counts = await refreshListCounts(db, 'a', () => 'now');
  assert.deepEqual(counts, { verifiedCount: 2, failedCount: 2, linkSentCount: 1, pendingCount: 2 });
  assert.deepEqual(db.writes, [{ name: 'identity-lists', id: 'a', data: { ...counts, updatedAt: 'now' } }]);
});

test('a customer who confirms after a link was sent leaves "link sent"', async () => {
  const entries = [{ listId: 'a', status: 'link_sent' }];
  const db = fakeDb(entries);
  assert.equal((await refreshListCounts(db, 'a', () => 'now')).linkSentCount, 1);
  entries[0].status = 'verified';
  assert.deepEqual(await refreshListCounts(db, 'a', () => 'now'),
    { verifiedCount: 1, failedCount: 0, linkSentCount: 0, pendingCount: 0 });
});

test('the quiet version logs instead of throwing', async () => {
  const db = { collection: () => { throw new Error('offline'); } };
  const original = console.error;
  console.error = () => {};
  try {
    assert.equal(await refreshListCountsQuietly(db, 'a', () => 'now'), null);
  } finally {
    console.error = original;
  }
});

test('remediation batches: approved counts as confirmed, rejected as did not match', async () => {
  const { REMEDIATION_BATCH, refreshCounts } = require('../identityListCounts.cjs');
  const entries = ['verified', 'approved', 'rejected', 'verification_failed', 'review_required',
    'email_sent', 'email_sent', 'pending', 'link_expired'].map((status) => ({ batchId: 'b', status }));
  const db = fakeDb([...entries, { batchId: 'other', status: 'verified' }]);
  const counts = await refreshCounts(db, REMEDIATION_BATCH, 'b', () => 'now');
  assert.deepEqual(counts, { verifiedCount: 2, failedCount: 2, reviewRequiredCount: 1, emailSentCount: 3, pendingCount: 1 });
  assert.equal(db.writes[0].name, 'remediation-batches');
  assert.equal(counterFor('approved', REMEDIATION_BATCH), 'verifiedCount');
});
