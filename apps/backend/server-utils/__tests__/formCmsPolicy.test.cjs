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

// The five Smart claims draw their customer page from the published schema (liveEngineForms.cjs).
const live = require('../liveEngineForms.cjs');
const clone = (v) => JSON.parse(JSON.stringify(v));
const liveDraft = (mutate) => {
  const s = clone(live.baselineSchema('smart-students-protection-claim'));
  if (mutate) mutate(s);
  return { formId: 'smart-students-protection-claim', schema: s, updatedBy: 'u1' };
};
const publishLive = (draft, publishedSchemas = []) => p.publishChecks({ draft, publishedSchemas, publisherRole: 'admin', publisherUid: 'u1' });
const field = (s, key) => s.sections.flatMap(sec => sec.fields).find(f => f.key === key);

test('live forms: words, order, required and choices can be published', () => {
  assert.deepEqual(publishLive(liveDraft()), []);
  assert.deepEqual(publishLive(liveDraft(s => {
    field(s, 'policyNumber').label = 'Policy number';
    field(s, 'policyNumber').helpText = 'On your certificate';
    field(s, 'injuryDescription').required = true;
    field(s, 'accidentDate').required = false;
    field(s, 'isUsualDoctor').options = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
    s.sections[0].fields.reverse();
    s.sections.reverse();
  })), []);
});

test('live forms: a publish cannot remove, rename, retype or add stored answer keys, even the first one', () => {
  assert.match(publishLive(liveDraft(s => { s.sections[0].fields = s.sections[0].fields.filter(f => f.key !== 'policyNumber'); })).join(), /"policyNumber" is missing/);
  assert.match(publishLive(liveDraft(s => { field(s, 'policyNumber').key = 'policyNo'; })).join(), /"policyNumber" is missing.*"policyNo" is a new question/);
  assert.match(publishLive(liveDraft(s => { field(s, 'phone').type = 'text'; })).join(), /"phone" changed from phone to text/);
  assert.match(publishLive(liveDraft(s => { field(s, 'witnesses').children[0].key = 'fullName'; })).join(), /"witnesses\[\]\.name" is missing/);
  assert.match(publishLive(liveDraft(s => { s.collection = 'other'; })).join(), /collection/);
  // Display-only text may change freely.
  assert.deepEqual(publishLive(liveDraft(s => { s.sections.at(-1).fields = s.sections.at(-1).fields.filter(f => f.type !== 'static'); })), []);
  // Other forms keep the old rule (type locks only).
  assert.deepEqual(p.publishChecks({ draft: { schema: schema('claims', [{ key: 'other', label: 'O', type: 'text', required: true }]) }, publishedSchemas: [schema()], publisherRole: 'admin', publisherUid: 'u1' }), []);
});

test('live forms: the backend copy of the bundled schemas matches src/formEngine/seed', () => {
  const fs = require('fs'); const path = require('path');
  const dir = path.resolve(__dirname, '../../../../src/formEngine/seed');
  const ids = fs.readdirSync(dir).filter(f => /^smart-.*-protection-claim\.json$/.test(f)).map(f => f.replace(/\.json$/, '')).sort();
  assert.deepEqual(Object.keys(live.FORM_TYPES).sort(), ids);
  for (const id of ids) {
    const seed = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8')).schema;
    assert.deepEqual(p.engine.answerKeyShape(live.baselineSchema(id)), p.engine.answerKeyShape(seed), id);
    assert.equal(live.formIdForType(live.FORM_TYPES[id]), id);
  }
  assert.equal(live.formIdForType('Motor Claim'), null);
});

test('live forms: required answers are checked on the payload the page sends', () => {
  const s = live.baselineSchema('smart-students-protection-claim');
  const full = {
    policyNumber: 'SSP/1', periodOfCoverFrom: 'Thu Mar 05 2026 00:00:00 GMT+0100 (West Africa Time)', periodOfCoverTo: 'Fri Mar 05 2027 00:00:00 GMT+0100',
    nameOfInsured: 'Ada', address: 'Lagos', phone: '08031234567', email: 'a@example.com',
    accidentDate: 'Sun Mar 01 2026 00:00:00 GMT+0100', accidentTime: '10:00', accidentLocation: 'Ikeja', accidentDescription: 'Fell',
    injuryDescription: '', witnesses: [], doctorNameAddress: '', otherInsurerName: '', otherInsurerAddress: '', otherInsurerPolicyNumber: '',
    agreeToDataPrivacy: true, declarationTrue: true, signature: 'Ada',
  };
  assert.deepEqual(p.engine.missingRequired(s, full), []);
  assert.deepEqual(p.engine.missingRequired(s, { ...full, policyNumber: '', declarationTrue: false }).map(m => m.path), ['policyNumber', 'declarationTrue']);
  assert.deepEqual(p.engine.missingRequired(s, { ...full, witnesses: [{ name: 'Bola', address: '' }] }).map(m => m.path), ['witnesses[0].address']);
});
