'use strict';
// Audit P-02: the dashboard reads only the fields it counts, only from collections the staff
// member may see, and shares one read per minute.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDashboardRecords, FIELDS, SUBMISSION_COLLECTIONS } = require('../../src/routes/dashboard.cjs');

function fakeDb(docsByCollection, { failing = [] } = {}) {
  const calls = { reads: [], selects: [], counts: 0 };
  return {
    calls,
    collection(name) {
      return {
        select(...fields) {
          calls.selects.push(fields);
          return {
            async get() {
              calls.reads.push(name);
              if (failing.includes(name)) throw new Error('permission denied');
              return { docs: (docsByCollection[name] || []).map(([id, data]) => ({ id, data: () => data })) };
            },
          };
        },
        count() { return { async get() { calls.counts++; return { data: () => ({ count: 7 }) }; } }; },
      };
    },
  };
}
const ts = (iso) => ({ toDate: () => new Date(iso) });

test('only the counted fields are asked for, and timestamps arrive as ISO strings', async () => {
  const db = fakeDb({ 'motor-claims': [['m1', { status: 'pending', submittedAt: ts('2026-12-01T10:00:00Z'), claim: { step: 'registered' } }]] });
  const read = createDashboardRecords({ db });
  const out = await read({ role: 'admin' });
  assert.ok(db.calls.selects.every((fields) => JSON.stringify(fields) === JSON.stringify(FIELDS)));
  assert.deepEqual(FIELDS.slice().sort(), ['claim.step', 'createdAt', 'email', 'formType', 'guestEmail', 'status', 'submittedAt', 'submittedBy', 'timestamp']);
  assert.deepEqual(out.records, [{ id: 'm1', collection: 'motor-claims', data: { status: 'pending', submittedAt: '2026-12-01T10:00:00.000Z', claim: { step: 'registered' } } }]);
  assert.equal(db.calls.reads.length, SUBMISSION_COLLECTIONS.length);
  assert.equal(db.calls.counts, 0, 'only super admins get the user count');
});

test('each role reads only its own collections', async () => {
  const compliance = fakeDb({});
  await createDashboardRecords({ db: compliance })({ role: 'compliance' });
  assert.ok(compliance.calls.reads.includes('corporate-nfiu-form'));
  assert.ok(!compliance.calls.reads.some((name) => name.endsWith('-claims')));

  const claims = fakeDb({});
  await createDashboardRecords({ db: claims })({ role: 'claims', email: 'officer@example.com', assignedClaimCollections: ['motor-claims'] });
  assert.deepEqual(claims.calls.reads, ['motor-claims']);

  const customer = fakeDb({});
  const out = await createDashboardRecords({ db: customer })({ role: 'default' });
  assert.deepEqual(customer.calls.reads, []);
  assert.deepEqual(out.records, []);
});

test('super admins get the user count from a count query', async () => {
  const db = fakeDb({});
  const out = await createDashboardRecords({ db })({ role: 'super admin' });
  assert.equal(out.totalUsers, 7);
  assert.equal(db.calls.counts, 1);
});

test('answers are shared for a minute, but a failed read is retried next time', async () => {
  let clock = 0;
  const db = fakeDb({}, { failing: ['motor-claims'] });
  const read = createDashboardRecords({ db, now: () => clock });
  const first = await read({ role: 'admin' });
  assert.deepEqual(first.failedCollections, ['motor-claims']);
  await read({ role: 'admin' });
  assert.equal(db.calls.reads.length, SUBMISSION_COLLECTIONS.length * 2, 'not cached after a failure');

  const ok = fakeDb({});
  const cached = createDashboardRecords({ db: ok, now: () => clock });
  await cached({ role: 'admin' });
  await cached({ role: 'admin' });
  assert.equal(ok.calls.reads.length, SUBMISSION_COLLECTIONS.length, 'second visit served from cache');
  clock += 61 * 1000;
  await cached({ role: 'admin' });
  assert.equal(ok.calls.reads.length, SUBMISSION_COLLECTIONS.length * 2, 'read again after a minute');
});
