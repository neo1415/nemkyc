'use strict';
/**
 * "Request more information": the rules (server-utils/infoRequests.cjs) and the routes
 * (src/routes/infoRequests.cjs) on an in-memory Firestore, a fake bucket and a captured mailbox.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const express = require('express');
const multer = require('multer');
const ir = require('../infoRequests.cjs');
const engine = require('../../src/lib/formEngine.generated.cjs');
const register = require('../../src/routes/infoRequests.cjs');
const { createFakeFirestore } = require('./helpers/fakeFirestore.cjs');

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 0x20)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);

// ---------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------

test('tokens are 43 random URL-safe characters and only their SHA-256 is stored', () => {
  const a = ir.newToken();
  const b = ir.newToken();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, b);
  assert.equal(ir.hashToken(a), crypto.createHash('sha256').update(a).digest('hex'));
  assert.notEqual(ir.hashToken(a), a);
  assert.equal(ir.isTokenShaped(a), true);
  assert.equal(ir.isTokenShaped('short'), false);
  assert.equal(ir.isTokenShaped(`${a.slice(0, 42)}/`), false);
});

test('a request expires after 14 days; answered and cancelled requests stay closed', () => {
  const now = Date.UTC(2026, 0, 1);
  const expiresAt = ir.expiryFrom(now);
  assert.equal(expiresAt - now, 14 * 24 * 60 * 60 * 1000);
  assert.equal(ir.stateOf({ status: 'waiting', expiresAt }, now), 'waiting');
  assert.equal(ir.stateOf({ status: 'waiting', expiresAt }, expiresAt), 'expired');
  assert.equal(ir.stateOf({ status: 'answered', expiresAt }, now), 'answered');
  assert.equal(ir.stateOf({ status: 'cancelled', expiresAt }, now), 'cancelled');
  assert.equal(ir.stateOf(null), 'missing');
});

test('the form questions come from the bundled schema, without signatures or identity numbers', () => {
  const kyc = ir.requestableFields(ir.bundledSchemaFor('Individual-kyc-form'));
  const keys = kyc.map((f) => f.key);
  assert.ok(keys.includes('dateOfBirth'));
  assert.ok(keys.includes('identification'));
  assert.ok(!keys.includes('signature'));
  assert.ok(!keys.includes('NIN'), 'identity numbers are never asked for in plain text');
  assert.equal(ir.bundledSchemaFor('corporate-kyc', { formType: 'NAICOM Corporate CDD' }).id, 'naicom-corporate-cdd');
  assert.equal(ir.bundledSchemaFor('corporate-kyc', { formType: 'Corporate CDD' }).id, 'corporate-cdd');
  assert.equal(ir.bundledSchemaFor('agents-kyc').id, 'agents-cdd');
  assert.ok(ir.requestableFields(ir.bundledSchemaFor('motor-claims')).length > 10);
  assert.equal(ir.bundledSchemaFor('unknown-collection'), null);
});

test('what staff ask for is checked: real questions, named new ones of a known type, a message', () => {
  const fields = ir.requestableFields(ir.bundledSchemaFor('Individual-kyc-form'));
  assert.equal(ir.buildItems({ fields, picked: [], custom: [] }).ok, false);
  assert.match(ir.buildItems({ fields, picked: ['notAQuestion'] }).error, /not a question/);
  assert.match(ir.buildItems({ fields, picked: ['NIN'] }).error, /not a question/);
  assert.match(ir.buildItems({ fields, picked: ['dateOfBirth', 'dateOfBirth'] }).error, /twice/);
  assert.match(ir.buildItems({ fields, custom: [{ label: 'X', type: 'text' }] }).error, /name of/);
  assert.match(ir.buildItems({ fields, custom: [{ label: 'Utility bill', type: 'video' }] }).error, /Choose a type/);
  assert.match(ir.buildItems({ fields, custom: [{ label: 'Bill', type: 'file' }, { label: 'bill', type: 'text' }] }).error, /twice/);
  assert.match(ir.buildItems({ fields, custom: Array.from({ length: 21 }, (_, i) => ({ label: `Item ${i}`, type: 'text' })) }).error, /at most 20/);
  const built = ir.buildItems({ fields, picked: ['dateOfBirth'], custom: [{ label: 'Utility bill', type: 'file' }, { label: 'Anything else', type: 'longtext', required: false }] });
  assert.equal(built.ok, true);
  assert.deepEqual(built.items.map((i) => [i.key, i.kind, i.type, i.required]), [
    ['dateOfBirth', 'field', 'date', true], ['custom_1', 'custom', 'file', true], ['custom_2', 'custom', 'textarea', false]]);
  assert.equal(built.items[0].field.helpText, undefined, 'internal migration notes are not shown to the customer');
  assert.equal(ir.checkMessage('too short').ok, false);
  assert.equal(ir.checkMessage('x'.repeat(2001)).ok, false);
  assert.equal(ir.checkMessage('  Please correct your date of birth.  ').message, 'Please correct your date of birth.');
});

test('answers are checked with the form rules and the old value is kept next to the new one', () => {
  const fields = ir.requestableFields(ir.bundledSchemaFor('Individual-kyc-form'));
  const { items } = ir.buildItems({ fields, picked: ['dateOfBirth', 'gender', 'identification'], custom: [{ label: 'Utility bill', type: 'file' }] });
  const record = { dateOfBirth: '01/02/1990', gender: 'Female', identification: 'gs://bucket/individual-kyc/old/id.pdf' };
  const base = { items, record, cms: false, validate: engine.validate, bucketName: 'bucket' };

  let r = ir.checkAnswers({ ...base, answers: { dateOfBirth: 'not a date', gender: 'Robot' } });
  assert.equal(r.ok, false);
  const byKey = Object.fromEntries(r.errors.map((e) => [e.key, e.message]));
  assert.match(byKey.dateOfBirth, /real date/);
  assert.match(byKey.gender, /options/);
  assert.match(byKey.custom_1, /Add utility bill/);

  r = ir.checkAnswers({ ...base, answers: { nope: 1 } });
  assert.equal(r.ok, false);

  const uploads = [
    { fileId: 'f1', key: 'custom_1', name: 'bill.pdf', size: 10, type: 'application/pdf', path: 'info-requests/r1/f1_bill.pdf' },
    { fileId: 'f2', key: 'identification', name: 'new-id.png', size: 10, type: 'image/png', path: 'info-requests/r1/f2_new-id.png' },
  ];
  r = ir.checkAnswers({ ...base, uploads, answers: { dateOfBirth: '1990-02-01', gender: 'Female', identification: null, custom_1: { files: ['f2'] } } });
  assert.equal(r.ok, false, 'a file uploaded for another question cannot be used');

  r = ir.checkAnswers({ ...base, uploads, answers: { dateOfBirth: '1991-03-04', identification: { files: ['f2'] }, custom_1: { files: ['f1'] } } });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.updates, { dateOfBirth: '1991-03-04', identification: 'gs://bucket/info-requests/r1/f2_new-id.png' });
  const dob = r.entries.find((e) => e.key === 'dateOfBirth');
  assert.deepEqual([dob.before, dob.after, dob.changed], ['01/02/1990', '1991-03-04', true]);
  const gender = r.entries.find((e) => e.key === 'gender');
  assert.deepEqual([gender.before, gender.after, gender.changed], ['Female', 'Female', false], 'an answer left alone keeps its value and is not rewritten');
  const id = r.entries.find((e) => e.key === 'identification');
  assert.equal(id.before, 'gs://bucket/individual-kyc/old/id.pdf');
  assert.equal(r.entries.find((e) => e.key === 'custom_1').files[0].name, 'bill.pdf');

  // The same date written differently is not a change.
  r = ir.checkAnswers({ ...base, uploads, answers: { dateOfBirth: '1990-02-01', custom_1: { files: ['f1'] } } });
  assert.equal(r.ok, true);
  assert.equal(r.updates.dateOfBirth, undefined);
});

test('Form CMS records are answered under `answers`, uploads in the record\'s own shape', () => {
  const item = { key: 'proof', label: 'Proof', kind: 'field', type: 'file', required: true, field: { key: 'proof', label: 'Proof', type: 'file', required: true } };
  const files = [{ fileId: 'a', name: 'p.pdf', size: 3, type: 'application/pdf', path: 'info-requests/r/a_p.pdf' }];
  assert.deepEqual(ir.storedFileValue(item, { name: 'old.pdf', url: 'gs://b/x' }, files, true, 'b'), { name: 'p.pdf', size: 3, type: 'application/pdf', url: 'gs://b/info-requests/r/a_p.pdf' });
  assert.equal(ir.storedFileValue(item, 'gs://b/old', files, false, 'b'), 'gs://b/info-requests/r/a_p.pdf');
  assert.deepEqual(ir.storedFileValue({ ...item, type: 'files' }, [], files, true, 'b').length, 1);
  assert.equal(ir.answerPath('proof', true), 'answers.proof');
  assert.equal(ir.readAnswer({ answers: { proof: 1 } }, 'proof', true), 1);
});

test('uploads must be the types the question accepts; PDFs, JPEGs and PNGs otherwise', () => {
  assert.deepEqual(ir.acceptedTypes({ validation: { accept: ['.png', '.jpg', '.jpeg', '.pdf'] } }), ['image/png', 'image/jpeg', 'application/pdf']);
  assert.deepEqual(ir.acceptedTypes({}), ['application/pdf', 'image/jpeg', 'image/png']);
  assert.equal(ir.safeFileName('../../my bill (1).pdf'), '.._.._my_bill__1_.pdf');
});

test('the customer email carries the message, the list, the link and the expiry; values are escaped', () => {
  const mail = ir.requestEmail({
    name: 'Adaeze <b>', formTitle: 'Individual KYC', reference: 'KYC-1', message: 'Please send a <script>newer</script> bill.',
    items: [{ label: 'Date of Birth', required: true }, { label: 'Utility bill', required: false }],
    url: 'https://nemforms.com/respond/abc', expiresAt: Date.UTC(2026, 11, 27, 12),
  });
  assert.equal(mail.subject, 'We need more information about your Individual KYC');
  assert.ok(mail.html.includes('https://nemforms.com/respond/abc'));
  assert.ok(mail.html.includes('&lt;script&gt;newer&lt;/script&gt;'));
  assert.ok(!mail.html.includes('<script>'));
  assert.ok(mail.text.includes('Utility bill (optional)'));
  assert.ok(mail.text.includes('Sunday 27 December 2026'));
  assert.ok(mail.text.includes('Dear Adaeze <b>,'));
  const reminder = ir.requestEmail({ formTitle: 'Individual KYC', message: 'm'.repeat(20), items: [], url: 'https://x/respond/y', expiresAt: Date.now(), reminder: true });
  assert.match(reminder.subject, /^Reminder:/);
  assert.ok(reminder.text.includes('replaces the one we sent before'));
});

test('the staff email names what changed, never the values', () => {
  const mail = ir.answeredEmail({
    staffName: 'Officer', formTitle: 'Individual KYC', reference: 'KYC-1', respondent: 'Adaeze',
    entries: [{ label: 'Date of Birth', changed: true, after: '1991-03-04' }, { label: 'Gender', changed: false, after: 'Female' }],
    requestedAt: Date.now(), url: 'https://nemforms.com/admin/form/x/y',
  });
  assert.equal(mail.subject, 'Information received: Individual KYC KYC-1');
  assert.ok(mail.text.includes('Date of Birth'));
  assert.ok(!mail.text.includes('1991-03-04'));
  assert.ok(mail.text.includes('KEPT AS THEY WERE'));
});

// ---------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------

const ALLOWED = new Set(['Individual-kyc-form', 'motor-claims', 'cms-claim-submissions']);

async function harness() {
  const db = createFakeFirestore();
  const sent = [];
  const logs = [];
  const objects = new Map();
  let user = null;
  let clock = Date.UTC(2026, 11, 13, 9);
  const bucket = {
    name: 'bucket',
    file: (name) => ({
      save: async (buffer, options) => { objects.set(name, { buffer, contentType: options.metadata.contentType }); },
      exists: async () => [objects.has(name)],
      getMetadata: async () => [{ contentType: objects.get(name).contentType }],
      createReadStream: () => Readable.from(objects.get(name).buffer),
    }),
  };
  const app = express();
  app.use(express.json());
  const requireAuth = (req, res, next) => (user ? ((req.user = user), next()) : res.status(401).json({ error: 'sign in' }));
  const requireClaims = (req, res, next) => (['claims', 'compliance', 'admin', 'super admin'].includes(req.user.role) ? next() : res.status(403).json({ error: 'role' }));
  register(app, {
    db, admin: null, getStorage: () => ({ bucket: () => bucket }), multer, uuidv4: () => crypto.randomUUID(), rateLimit: null,
    requireAuth, requireClaims, validateCollectionName: (c) => { if (!ALLOWED.has(c)) throw new Error('bad'); },
    logAction: async (entry) => { logs.push(entry); }, getUserDetailsForLogging: async () => ({ displayName: 'Ngozi Officer' }),
    sendEmail: async (to, subject, mail) => { sent.push({ to, subject, mail }); return { messageId: 'm' }; },
    normalizeRole: (r) => r, buildAdminSubmissionDeepLink: (c, id) => `https://nemforms.test/admin/form/${c}/${id}`,
    now: () => clock,
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const upload = async (path, item, buffer, name, type) => {
    const form = new FormData();
    form.append('item', item);
    form.append('file', new Blob([buffer], { type }), name);
    const r = await fetch(base + path, { method: 'POST', body: form });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  return {
    db, sent, logs, objects, call, upload, raw: (path) => fetch(base + path),
    as: (u) => { user = u; },
    advance: (ms) => { clock += ms; },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const compliance = { uid: 'u-comp', email: 'compliance@example.com', role: 'compliance' };
const claimsOfficer = { uid: 'u-claims', email: 'claims@example.com', role: 'claims', claimAccessAll: true };
const customer = { uid: 'u-cust', email: 'adaeze@example.com', role: 'default' };
const tokenFrom = (mail) => mail.text.match(/\/respond\/([A-Za-z0-9_-]{43})/)[1];

async function seedKyc(h) {
  await h.db.collection('Individual-kyc-form').doc('kyc1').set({
    status: 'pending', submittedBy: 'adaeze@example.com', submittedByUid: 'u-cust', firstName: 'Adaeze',
    dateOfBirth: '1990-02-01', NIN: 'enc:secret', ticketId: 'KYC-0001',
  });
}

test('compliance asks for a corrected date of birth and a new file; the customer answers once', async (t) => {
  const h = await harness();
  t.after(h.close);
  await seedKyc(h);

  h.as(claimsOfficer);
  let r = await h.call('POST', '/api/info-requests/Individual-kyc-form/kyc1', { fields: ['dateOfBirth'], message: 'Please correct your date of birth.' });
  assert.equal(r.status, 403, 'a claims officer cannot ask on a KYC form');
  h.as(customer);
  r = await h.call('POST', '/api/info-requests/Individual-kyc-form/kyc1', { fields: ['dateOfBirth'], message: 'Please correct your date of birth.' });
  assert.equal(r.status, 403, 'a customer cannot ask');

  h.as(compliance);
  r = await h.call('GET', '/api/info-requests/Individual-kyc-form/kyc1/fields');
  assert.equal(r.status, 200);
  assert.equal(r.body.recipientEmail, 'adaeze@example.com');
  assert.ok(r.body.fields.find((f) => f.key === 'dateOfBirth').answered);
  r = await h.call('POST', '/api/info-requests/Individual-kyc-form/kyc1', { fields: ['dateOfBirth'], message: 'short' });
  assert.equal(r.status, 400);
  r = await h.call('POST', '/api/info-requests/Individual-kyc-form/kyc1', { fields: ['NIN'], message: 'Please correct your NIN number.' });
  assert.equal(r.status, 400);
  r = await h.call('POST', '/api/info-requests/Individual-kyc-form/kyc1', {
    fields: ['dateOfBirth'], custom: [{ label: 'Utility bill', type: 'file', required: true }], message: 'Please correct your date of birth and send a recent utility bill.',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.emailSent, true);
  const requestId = r.body.request.id;

  // The email went to the address on the submission, with a working single-use link.
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].to, 'adaeze@example.com');
  const token = tokenFrom(h.sent[0].mail);
  const stored = h.db.row('info-requests', requestId);
  assert.equal(stored.tokenHash, ir.hashToken(token));
  assert.ok(!JSON.stringify(stored).includes(token), 'the token itself is never stored');
  assert.equal(stored.expiresAt - stored.createdAt, 14 * ir.DAY_MS);
  assert.equal(stored.createdBy.uid, 'u-comp');
  assert.equal(h.db.row('Individual-kyc-form', 'kyc1').infoRequest.status, 'waiting');
  assert.ok(h.logs.some((l) => l.action === 'info-request-sent' && l.targetId === 'kyc1'));

  // The public page shows only what was asked, with the current answer filled in.
  h.as(null);
  r = await h.call('GET', `/api/public/info-requests/${token}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.items.map((i) => i.key), ['dateOfBirth', 'custom_1']);
  assert.equal(r.body.items[0].current, '1990-02-01');
  assert.ok(!JSON.stringify(r.body).includes('enc:secret'), 'nothing else of the record is sent');
  assert.ok(!JSON.stringify(r.body).includes('Adaeze'));
  r = await h.call('GET', `/api/public/info-requests/${ir.newToken()}`);
  assert.equal(r.status, 404);

  // Uploads are judged by their bytes.
  r = await h.upload(`/api/public/info-requests/${token}/files`, 'custom_1', Buffer.from('<html>not a pdf</html>'), 'bill.pdf', 'application/pdf');
  assert.equal(r.status, 400);
  r = await h.upload(`/api/public/info-requests/${token}/files`, 'dateOfBirth', PDF, 'bill.pdf', 'application/pdf');
  assert.equal(r.status, 400, 'a question that takes no file refuses one');
  r = await h.upload(`/api/public/info-requests/${token}/files`, 'custom_1', PDF, 'bill.pdf', 'application/pdf');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const fileId = r.body.fileId;
  assert.ok([...h.objects.keys()].some((k) => k.startsWith(`info-requests/${requestId}/`)));

  // Mistakes come back field by field and change nothing.
  r = await h.call('POST', `/api/public/info-requests/${token}`, { answers: { dateOfBirth: 'yesterday', custom_1: { files: [fileId] } } });
  assert.equal(r.status, 422);
  assert.equal(r.body.errors[0].key, 'dateOfBirth');
  assert.equal(h.db.row('Individual-kyc-form', 'kyc1').dateOfBirth, '1990-02-01');

  r = await h.call('POST', `/api/public/info-requests/${token}`, { answers: { dateOfBirth: '1991-03-04', custom_1: { files: [fileId] } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.staffEmailSent, true);
  const record = h.db.row('Individual-kyc-form', 'kyc1');
  assert.equal(record.dateOfBirth, '1991-03-04');
  assert.equal(record.NIN, 'enc:secret');
  assert.equal(record.infoRequest.status, 'answered');
  const answered = h.db.row('info-requests', requestId);
  assert.equal(answered.status, 'answered');
  const dob = answered.answers.find((a) => a.key === 'dateOfBirth');
  assert.deepEqual([dob.before, dob.after, dob.changed], ['1990-02-01', '1991-03-04', true], 'the old value is kept');
  assert.equal(h.sent[1].to, 'compliance@example.com', 'the staff member who asked is told');
  assert.ok(h.logs.some((l) => l.action === 'info-request-answered'));

  // The link works once.
  r = await h.call('GET', `/api/public/info-requests/${token}`);
  assert.deepEqual([r.status, r.body.reason], [410, 'used']);
  r = await h.call('POST', `/api/public/info-requests/${token}`, { answers: { dateOfBirth: '1980-01-01' } });
  assert.equal(r.status, 410);
  assert.equal(h.db.row('Individual-kyc-form', 'kyc1').dateOfBirth, '1991-03-04');

  // Staff see the history with the old and new values, and can download the new file.
  h.as(compliance);
  r = await h.call('GET', '/api/info-requests/Individual-kyc-form/kyc1/fields');
  const shown = r.body.requests[0];
  assert.equal(shown.state, 'answered');
  assert.equal(shown.answers.find((a) => a.key === 'dateOfBirth').before, '1990-02-01');
  assert.equal(shown.answers.find((a) => a.key === 'custom_1').files[0].path, undefined, 'storage paths stay on the server');
  const download = await h.raw(`/api/info-requests/item/${requestId}/files/${fileId}`);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'application/pdf');
  assert.ok(Buffer.from(await download.arrayBuffer()).subarray(0, 5).equals(Buffer.from('%PDF-')));
  h.as(claimsOfficer);
  assert.equal((await h.raw(`/api/info-requests/item/${requestId}/files/${fileId}`)).status, 403, 'a claims officer cannot download KYC files');
  h.as(compliance);
  r = await h.call('POST', `/api/info-requests/item/${requestId}/cancel`, {});
  assert.equal(r.status, 409, 'an answered request cannot be cancelled');
  r = await h.call('POST', '/api/info-requests/Individual-kyc-form/kyc1/seen', {});
  assert.equal(r.status, 200);
  assert.ok(h.db.row('Individual-kyc-form', 'kyc1').infoRequest.seenAt);
});

test('an expired link is refused; a reminder sends a new link and the old one stops working', async (t) => {
  const h = await harness();
  t.after(h.close);
  await seedKyc(h);
  h.as(compliance);
  let r = await h.call('POST', '/api/info-requests/Individual-kyc-form/kyc1', { fields: ['dateOfBirth'], message: 'Please correct your date of birth.' });
  const requestId = r.body.request.id;
  const first = tokenFrom(h.sent[0].mail);

  h.advance(15 * ir.DAY_MS);
  h.as(null);
  r = await h.call('GET', `/api/public/info-requests/${first}`);
  assert.deepEqual([r.status, r.body.reason], [410, 'expired']);
  r = await h.call('POST', `/api/public/info-requests/${first}`, { answers: { dateOfBirth: '1980-01-01' } });
  assert.equal(r.status, 410);

  h.as(compliance);
  r = await h.call('POST', `/api/info-requests/item/${requestId}/remind`, {});
  assert.equal(r.status, 200);
  assert.equal(h.sent.length, 2);
  assert.match(h.sent[1].subject, /^Reminder:/);
  const second = tokenFrom(h.sent[1].mail);
  r = await h.call('POST', `/api/info-requests/item/${requestId}/remind`, {});
  assert.equal(r.status, 429, 'no second reminder within a minute');
  h.as(null);
  assert.equal((await h.call('GET', `/api/public/info-requests/${first}`)).status, 404);
  assert.equal((await h.call('GET', `/api/public/info-requests/${second}`)).status, 200);

  h.as(compliance);
  r = await h.call('POST', `/api/info-requests/item/${requestId}/cancel`, { reason: 'Sorted out by phone.' });
  assert.equal(r.status, 200);
  h.as(null);
  r = await h.call('GET', `/api/public/info-requests/${second}`);
  assert.deepEqual([r.status, r.body.reason], [410, 'cancelled'], 'a cancelled request has no working link');
  assert.equal(h.db.row('info-requests', requestId).status, 'cancelled');
  assert.ok(h.logs.some((l) => l.action === 'info-request-cancelled'));
  assert.ok(h.logs.some((l) => l.action === 'info-request-reminder'));
});

test('claims officers ask on claims; the claim history and "waiting on" follow the request', async (t) => {
  const h = await harness();
  t.after(h.close);
  await h.db.collection('motor-claims').doc('c1').set({
    status: 'pending', submittedBy: 'adaeze@example.com', submittedByUid: 'u-cust', ticketId: 'MTR-1',
    claim: { stage: 'report', step: 'registered', waitingOn: 'nem', history: [{ step: 'registered', stage: 'report', at: 1 }], outstandingDocuments: [], offers: [] },
  });
  h.as(compliance);
  let r = await h.call('POST', '/api/info-requests/motor-claims/c1', { custom: [{ label: 'Police report', type: 'file' }], message: 'Please send the police report.' });
  assert.equal(r.status, 403, 'compliance does not work on claims');
  h.as(claimsOfficer);
  r = await h.call('POST', '/api/info-requests/motor-claims/c1', { custom: [{ label: 'Police report', type: 'file' }], message: 'Please send the police report.' });
  assert.equal(r.status, 201);
  let claim = h.db.row('motor-claims', 'c1').claim;
  assert.equal(claim.waitingOn, 'customer');
  assert.equal(claim.history.at(-1).label, 'Information requested');
  assert.equal(claim.step, 'registered', 'the claim step itself does not change');

  // The signed-in owner can open it from the dashboard; another account cannot.
  h.as({ uid: 'someone', email: 'other@example.com', role: 'default' });
  assert.equal((await h.call('GET', `/api/my-info-requests/${r.body.request.id}`)).status, 404);
  assert.equal((await h.call('GET', '/api/my-info-requests')).body.requests.length, 0);
  h.as(customer);
  const mine = await h.call('GET', '/api/my-info-requests');
  assert.equal(mine.body.requests.length, 1);
  const id = mine.body.requests[0].id;
  const up = await h.upload(`/api/my-info-requests/${id}/files`, 'custom_1', PNG, 'report.png', 'image/png');
  assert.equal(up.status, 201);
  r = await h.call('POST', `/api/my-info-requests/${id}`, { answers: { custom_1: { files: [up.body.fileId] } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  claim = h.db.row('motor-claims', 'c1').claim;
  assert.equal(claim.waitingOn, 'nem');
  assert.equal(claim.history.at(-1).label, 'Information received');
});

test('a claim from before the claim steps gets a status history from its legacy status; KYC records get none', async (t) => {
  const h = await harness();
  t.after(h.close);
  await h.db.collection('motor-claims').doc('old').set({ status: 'processing', submittedBy: 'adaeze@example.com' });
  h.as(claimsOfficer);
  const r = await h.call('POST', '/api/info-requests/motor-claims/old', { custom: [{ label: 'Repair estimate', type: 'text' }], message: 'Please send the repair estimate.' });
  assert.equal(r.status, 201);
  const claim = h.db.row('motor-claims', 'old').claim;
  assert.equal(claim.step, 'coverage_confirmed', 'where the legacy status put it, as the viewer shows it');
  assert.equal(claim.history.length, 1);
  assert.equal(claim.history[0].label, 'Information requested');
  assert.equal(claim.waitingOn, 'customer');

  await h.db.collection('Individual-kyc-form').doc('k3').set({ status: 'pending', submittedBy: 'adaeze@example.com', dateOfBirth: '1990-01-01' });
  h.as(compliance);
  assert.equal((await h.call('POST', '/api/info-requests/Individual-kyc-form/k3', { fields: ['dateOfBirth'], message: 'Please correct your date of birth.' })).status, 201);
  assert.equal(h.db.row('Individual-kyc-form', 'k3').claim, undefined);
});

test('a submission with no email address cannot be asked about', async (t) => {
  const h = await harness();
  t.after(h.close);
  await h.db.collection('Individual-kyc-form').doc('k2').set({ status: 'pending', dateOfBirth: '1990-01-01' });
  h.as(compliance);
  const r = await h.call('POST', '/api/info-requests/Individual-kyc-form/k2', { fields: ['dateOfBirth'], message: 'Please correct your date of birth.' });
  assert.equal(r.status, 422);
  assert.equal(h.sent.length, 0);
});
