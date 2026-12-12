'use strict';
// POST /api/pdf/download: customers may log a download of their own submission, staff are logged
// as before, and the downloader is always the signed-in account (never a uid from the body).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPdfDownloadHandler } = require('../../src/lib/pdfDownloadLog.cjs');

const DOCS = {
  'motor-claims/own1': { submittedByUid: 'cust-1', submittedBy: 'ada@example.com', formType: 'Motor Claim' },
  'motor-claims/other1': { submittedByUid: 'cust-2', submittedBy: 'bola@example.com' },
};

function setup() {
  const logged = [];
  const reads = [];
  const handler = createPdfDownloadHandler({
    db: {
      collection: (name) => ({
        doc: (id) => ({
          async get() {
            reads.push(`${name}/${id}`);
            const data = DOCS[`${name}/${id}`];
            return { exists: Boolean(data), data: () => data };
          },
        }),
      }),
    },
    logAction: async (entry) => { logged.push(entry); },
    getUserDetailsForLogging: async (uid) => ({ displayName: `user ${uid}`, email: `${uid}@example.com`, role: 'x' }),
    getLocationFromIP: async () => 'Lagos',
    validateCollectionName: (name) => {
      if (name !== 'motor-claims') throw new Error('Unauthorized collection access');
      return name;
    },
  });
  async function call(user, body) {
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(b) { this.body = b; return this; } };
    await handler({ user, body, headers: {}, ipData: {} }, res);
    return res;
  }
  return { call, logged, reads };
}

test('a customer logs a download of their own submission, under their real uid', async () => {
  const { call, logged } = setup();
  const res = await call({ uid: 'cust-1', email: 'ada@example.com', role: 'default' },
    { collection: 'motor-claims', id: 'own1', fileName: 'ada.pdf', downloaderUid: 'someone-else' });
  assert.equal(res.statusCode, 200);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].actorUid, 'cust-1');
  assert.equal(logged[0].targetId, 'own1');
  assert.equal(logged[0].meta.downloadContext, 'customer-dashboard');
  assert.equal(logged[0].details.formType, 'Motor Claim');
});

test("a customer cannot log someone else's submission", async () => {
  const { call, logged } = setup();
  const res = await call({ uid: 'cust-1', email: 'ada@example.com', role: 'default' }, { collection: 'motor-claims', id: 'other1' });
  assert.equal(res.statusCode, 403);
  assert.equal(logged.length, 0);
});

test('a customer gets 404 for a missing submission and 400 without a valid target', async () => {
  const { call, logged } = setup();
  assert.equal((await call({ uid: 'cust-1', role: 'default' }, { collection: 'motor-claims', id: 'nope' })).statusCode, 404);
  assert.equal((await call({ uid: 'cust-1', role: 'default' }, { collection: 'users', id: 'own1' })).statusCode, 400);
  assert.equal((await call({ uid: 'cust-1', role: 'default' }, {})).statusCode, 400);
  assert.equal(logged.length, 0);
});

test('older clients that send the whole submission as formData still work', async () => {
  const { call, logged } = setup();
  const res = await call({ uid: 'cust-1', email: 'ada@example.com', role: 'default' }, { formData: { collection: 'motor-claims', id: 'own1' } });
  assert.equal(res.statusCode, 200);
  assert.equal(logged[0].targetId, 'own1');
});

test('staff downloads are logged as before, under their real uid', async () => {
  const { call, logged } = setup();
  const res = await call({ uid: 'admin-1', role: 'admin' }, { collection: 'motor-claims', id: 'other1', downloaderUid: 'current-user' });
  assert.equal(res.statusCode, 200);
  assert.equal(logged[0].actorUid, 'admin-1');
  assert.equal(logged[0].meta.downloadContext, 'admin-panel');
  assert.equal(logged[0].details.formSubmitterEmail, 'bola@example.com');
});

test('staff outside their scope are logged without the record being read', async () => {
  const { call, logged, reads } = setup();
  const res = await call({ uid: 'comp-1', role: 'compliance' }, { collection: 'motor-claims', id: 'other1' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(reads, []);
  assert.equal(logged[0].details.formSubmitterEmail, null);
});
