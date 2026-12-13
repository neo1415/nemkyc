'use strict';

/**
 * Bulk actions on staff tables: a role may never do in bulk what it cannot do one record at a time.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const { checkBulkIds, bulkPermissions, runEach, publicError, summarise, MAX_BULK_ITEMS } = require('../../src/lib/bulkActions.cjs');
const { loadApp } = require('./helpers/loadApp.cjs');

const sorted = (list) => [...list].sort();

test('bulk routes carry exactly the role guard of the single action they repeat', () => {
  const { find } = loadApp();
  const pairs = [
    ['POST', '/api/forms/:collection/bulk-delete', 'DELETE', '/api/forms/:collectionName/:formId'],
    ['POST', '/api/forms/:collection/bulk-decision', 'POST', '/api/forms/:collection/:id/decision'],
  ];
  for (const [method, path, singleMethod, singlePath] of pairs) {
    const bulk = find(method, path);
    const single = find(singleMethod, singlePath);
    assert.ok(bulk, `${method} ${path} is registered`);
    assert.ok(bulk.names.includes('requireAuth'), `${path} needs a signed-in caller`);
    assert.deepEqual(sorted(bulk.roles), sorted(single.roles), path);
  }
  assert.deepEqual(sorted(find('POST', '/api/forms/:collection/bulk-delete').roles), ['admin', 'super admin']);
});

test('bulk delete is for admins and super admins only', () => {
  for (const role of ['admin', 'super admin']) assert.equal(bulkPermissions({ role }, 'motor-claims').delete, true, role);
  for (const role of ['claims', 'compliance', 'broker', 'default', undefined]) {
    assert.equal(bulkPermissions({ role }, 'motor-claims').delete, false, String(role));
    assert.equal(bulkPermissions({ role }, 'Individual-kyc-form').delete, false, String(role));
  }
});

test('bulk status changes follow the single decision route: KYC/CDD/NFIU only, by roles that may open them', () => {
  assert.equal(bulkPermissions({ role: 'compliance' }, 'Individual-kyc-form').decision, true);
  assert.equal(bulkPermissions({ role: 'admin' }, 'corporate-nfiu-form').decision, true);
  assert.equal(bulkPermissions({ role: 'super admin' }, 'agentsCDD').decision, true);
  // Claims officers never decide compliance forms; claims move through the claim steps.
  assert.equal(bulkPermissions({ role: 'claims', email: 'x@example.com' }, 'Individual-kyc-form').decision, false);
  assert.equal(bulkPermissions({ role: 'admin' }, 'motor-claims').decision, false);
  assert.equal(bulkPermissions({ role: 'broker' }, 'Individual-kyc-form').decision, false);
});

test('ids: at least one, valid document ids, duplicates collapsed, at most the cap', () => {
  assert.equal(checkBulkIds([]).ok, false);
  assert.equal(checkBulkIds('abc').ok, false);
  assert.equal(checkBulkIds(['ok', '../users/x']).ok, false);
  assert.equal(checkBulkIds([{ id: 'a' }]).ok, false);
  assert.deepEqual(checkBulkIds(['a', 'a', ' b ']).ids, ['a', 'b']);
  const many = Array.from({ length: MAX_BULK_ITEMS + 1 }, (_, i) => `id${i}`);
  assert.equal(checkBulkIds(many).ok, false);
  assert.equal(checkBulkIds(many.slice(0, MAX_BULK_ITEMS)).ok, true);
});

test('one failed record never stops the others, and only public messages are returned', async () => {
  const results = await runEach(['a', 'b', 'c'], async (id) => {
    if (id === 'b') throw publicError('Already deleted or not found.');
    if (id === 'c') throw new Error('internal stack detail');
    return { emailSent: null };
  });
  assert.deepEqual(results, [
    { id: 'a', ok: true, emailSent: null },
    { id: 'b', ok: false, error: 'Already deleted or not found.' },
    { id: 'c', ok: false, error: 'Not saved. Try again.' },
  ]);
  assert.deepEqual(summarise(results), { requested: 3, done: 1, failed: 2 });
});

/** Calls a route's final handler with a fake request, as staffAccess.test.cjs does. */
async function callRoute(method, path, req) {
  const route = loadApp().find(method, path);
  const handler = route.handlers[route.handlers.length - 1];
  let status = 200;
  let body;
  const res = { status(code) { status = code; return this; }, json(payload) { body = payload; return this; } };
  const original = console.error;
  console.error = () => {};
  try {
    await handler({ params: {}, query: {}, body: {}, headers: {}, ...req }, res);
  } finally {
    console.error = original;
  }
  return { status, body };
}

test('the handlers refuse before touching any record when the role or form type is wrong', async () => {
  const kycByClaims = await callRoute('POST', '/api/forms/:collection/bulk-decision', {
    user: { uid: 'c', role: 'claims', email: 'officer@example.com' },
    params: { collection: 'Individual-kyc-form' },
    body: { ids: ['a'], status: 'approved' },
  });
  assert.equal(kycByClaims.status, 403);
  const claimDecision = await callRoute('POST', '/api/forms/:collection/bulk-decision', {
    user: { uid: 'a', role: 'admin' },
    params: { collection: 'motor-claims' },
    body: { ids: ['a'], status: 'approved' },
  });
  assert.equal(claimDecision.status, 403);
  const deleteByCompliance = await callRoute('POST', '/api/forms/:collection/bulk-delete', {
    user: { uid: 'k', role: 'compliance' },
    params: { collection: 'Individual-kyc-form' },
    body: { ids: ['a'] },
  });
  assert.equal(deleteByCompliance.status, 403);
  const badIds = await callRoute('POST', '/api/forms/:collection/bulk-delete', {
    user: { uid: 'a', role: 'admin' },
    params: { collection: 'motor-claims' },
    body: { ids: [] },
  });
  assert.equal(badIds.status, 400);
  const unknown = await callRoute('POST', '/api/forms/:collection/bulk-delete', {
    user: { uid: 'a', role: 'admin' },
    params: { collection: 'userroles' },
    body: { ids: ['a'] },
  });
  assert.equal(unknown.status, 400);
});
