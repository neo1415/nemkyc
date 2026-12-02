'use strict';
const test = require('node:test');
const assert = require('node:assert');
const p = require('../formCmsPolicy.cjs');

const schema = (category = 'claims', fields = [{ key: 'name', label: 'Name', type: 'text', required: true }]) => ({
  id: 'f', title: 'F', category, audience: 'any', route: '/f', collection: 'f', authRequired: false,
  sections: [{ id: 's', title: 'S', fields }],
  postSubmit: { emailToCustomer: false, emailToAdmins: false, pdfGenerated: false },
});

test('editing is scoped by role and category', () => {
  assert.equal(p.canEdit('claims', 'claims'), true);
  assert.equal(p.canEdit('claims', 'kyc'), false);
  assert.equal(p.canEdit('compliance', 'nfiu'), true);
  assert.equal(p.canEdit('compliance', 'claims'), false);
  assert.equal(p.canEdit('admin', 'kyc'), true);
  assert.equal(p.canEdit('broker', 'claims'), false);
  assert.equal(p.canEdit('default', 'claims'), false);
});

test('only admins publish; compliance forms need a different approver', () => {
  assert.equal(p.canPublish('compliance'), false);
  assert.equal(p.canApprove('compliance', 'kyc', 'u2', { updatedBy: 'u1' }).ok, true);
  assert.equal(p.canApprove('compliance', 'kyc', 'u1', { updatedBy: 'u1' }).ok, false);
  assert.equal(p.canApprove('claims', 'kyc', 'u2', { updatedBy: 'u1' }).ok, false);
  assert.equal(p.canApprove('admin', 'claims', 'u2', {}).ok, false);
});

test('publish checks: lint errors, approval tied to the exact schema, locked keys', () => {
  const ok = { schema: schema(), updatedBy: 'u1' };
  assert.deepEqual(p.publishChecks({ draft: ok, publishedSchemas: [], publisherRole: 'admin', publisherUid: 'u1' }), []);
  assert.match(p.publishChecks({ draft: ok, publishedSchemas: [], publisherRole: 'claims', publisherUid: 'u1' })[0], /Only admins/);

  const kyc = { schema: schema('kyc'), updatedBy: 'u1' };
  assert.match(p.publishChecks({ draft: kyc, publishedSchemas: [], publisherRole: 'admin', publisherUid: 'u1' }).join(), /must approve/);
  const approved = { ...kyc, approvedBy: 'u2', approvedRevisionHash: p.hashSchema(kyc.schema) };
  assert.deepEqual(p.publishChecks({ draft: approved, publishedSchemas: [], publisherRole: 'admin', publisherUid: 'u1' }), []);
  const editedAfter = { ...approved, schema: schema('kyc', [{ key: 'name', label: 'Full name', type: 'text', required: true }]) };
  assert.match(p.publishChecks({ draft: editedAfter, publishedSchemas: [], publisherRole: 'admin', publisherUid: 'u1' }).join(), /must approve/);

  const retyped = { schema: schema('claims', [{ key: 'name', label: 'Name', type: 'number', required: true }]), updatedBy: 'u1' };
  assert.match(p.publishChecks({ draft: retyped, publishedSchemas: [schema()], publisherRole: 'admin', publisherUid: 'u1' }).join(), /published as text/);

  const dangling = { schema: schema('claims', [{ key: 'a', label: 'A', type: 'text', required: false, showWhen: { field: 'gone', op: 'truthy' } }]), updatedBy: 'u1' };
  assert.match(p.publishChecks({ draft: dangling, publishedSchemas: [], publisherRole: 'admin', publisherUid: 'u1' }).join(), /gone/);
});

test('every migrated seed passes the shape check', () => {
  const fs = require('fs'); const path = require('path');
  const dir = path.resolve(__dirname, '../../../../src/formEngine/seed');
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'index.json')) {
    const rev = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.deepEqual(p.shapeErrors(rev.schema), [], f);
  }
});

test('shape errors catch unsafe keys and missing flags', () => {
  const bad = schema('claims', [{ key: '__proto__.x', label: 'X', type: 'text' }]);
  const errs = p.shapeErrors(bad);
  assert.ok(errs.some(e => /invalid field key/.test(e)));
  assert.ok(errs.some(e => /required must be/.test(e)));
});

test('shared engine validates on the server exactly like the browser', () => {
  const s = schema('claims', [
    { key: 'injured', label: 'Injured?', type: 'yesno', required: true, options: [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] },
    { key: 'details', label: 'Details', type: 'textarea', required: true, showWhen: { field: 'injured', op: 'eq', value: true } },
  ]);
  assert.deepEqual(p.engine.validate(s, { injured: 'false' }), []);
  assert.deepEqual(p.engine.validate(s, { injured: 'true' }).map(e => e.key), ['details']);
  assert.deepEqual(p.engine.pruneHidden(s, { injured: 'false', details: 'x', extra: 'y' }), { injured: 'false' });
});
