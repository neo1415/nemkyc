'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cms = require('../cmsSubmissions.cjs');
const { staffCanAccessCollection } = require('../../src/lib/formAccess.cjs');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

test('CMS answers are stored by the form area', () => {
  assert.equal(cms.collectionForCategory('claims'), 'cms-claim-submissions');
  for (const c of ['kyc', 'cdd', 'nfiu', 'identity']) assert.equal(cms.collectionForCategory(c), 'cms-compliance-submissions');
  assert.equal(cms.collectionForCategory('other'), 'cms-other-submissions');
  assert.equal(cms.collectionForCategory(undefined), 'cms-other-submissions');
  assert.ok(cms.isCmsSubmissionCollection('cms-claim-submissions'));
  assert.ok(!cms.isCmsSubmissionCollection('motor-claims'));
});

test('ticket references look like other tickets', () => {
  for (let i = 0; i < 50; i++) assert.match(cms.newTicketId(), /^FRM-\d{8}$/);
});

test('the decision email goes to the first valid email answer', () => {
  const schema = { sections: [{ fields: [
    { key: 'name', type: 'text' }, { key: 'bad', type: 'email' }, { key: 'contact', type: 'email' }, { key: 'other', type: 'email' },
  ] }] };
  assert.equal(cms.emailFromAnswers(schema, { name: 'a@b.co', bad: 'not-an-email', contact: ' Ada@Example.com ', other: 'x@y.z' }), 'ada@example.com');
  assert.equal(cms.emailFromAnswers(schema, {}), null);
  assert.equal(cms.emailFromAnswers(null, {}), null);
});

test('staff reach the CMS collection of their area only', () => {
  const claimsAll = { role: 'claims', email: 'officer@example.com', claimAccessAll: true };
  const compliance = { role: 'compliance', email: 'c@example.com' };
  for (const role of ['admin', 'super admin']) {
    for (const c of cms.CMS_SUBMISSION_COLLECTIONS) assert.ok(staffCanAccessCollection({ role }, c), `${role} ${c}`);
  }
  assert.ok(staffCanAccessCollection(claimsAll, 'cms-claim-submissions'));
  assert.ok(!staffCanAccessCollection(claimsAll, 'cms-compliance-submissions'));
  assert.ok(!staffCanAccessCollection(claimsAll, 'cms-other-submissions'));
  assert.ok(staffCanAccessCollection(compliance, 'cms-compliance-submissions'));
  assert.ok(!staffCanAccessCollection(compliance, 'cms-claim-submissions'));
  assert.ok(!staffCanAccessCollection(compliance, 'cms-other-submissions'));
  // An officer limited to motor claims does not see CMS claim forms unless assigned them.
  assert.ok(!staffCanAccessCollection({ role: 'claims', email: 'm@example.com', assignedClaimCollections: ['motor-claims'] }, 'cms-claim-submissions'));
  assert.ok(staffCanAccessCollection({ role: 'claims', email: 'm@example.com', assignedClaimCollections: ['cms-claim-submissions'] }, 'cms-claim-submissions'));
  for (const role of ['default', 'broker', undefined]) assert.ok(!staffCanAccessCollection({ role }, 'cms-claim-submissions'));
});

test('the generic endpoints accept the collections and the public submit stores a ticketed record', () => {
  const server = read('server.js');
  for (const c of cms.CMS_SUBMISSION_COLLECTIONS) assert.ok(server.includes(`'${c}'`), c);
  const formCms = read('src/routes/formCms.cjs');
  assert.ok(formCms.includes('cms.collectionForCategory(f.def.category)'));
  assert.match(formCms, /ticketId, status: 'pending'/);
  // Ownership comes from the verified sign-in, never from the answers.
  assert.match(formCms, /const owner = req\.user && req\.user\.uid \?/);
  const forms = read('src/routes/forms.cjs');
  assert.ok(forms.includes('submissionData.answers[field]'));
  assert.ok(forms.includes('req.query.index'));
  assert.match(forms, /emailSent,/);
});

test('the existing forms appear in the Form CMS as drafts, without a setup step', () => {
  const formCms = read('src/routes/formCms.cjs');
  assert.match(formCms, /if \(!existingLoaded\) existingLoaded = addExistingForms\(\)/);
  assert.match(formCms, /if \(\(await tx\.get\(defRef\)\)\.exists\) return false;/);
  assert.match(formCms, /status: 'draft'/);
  assert.match(formCms, /publishedRevision: null/);
  assert.doesNotMatch(formCms, /load-existing/);
  const seeds = require('../../src/lib/formSeeds.generated.json');
  assert.equal(seeds.length, 37);
});
