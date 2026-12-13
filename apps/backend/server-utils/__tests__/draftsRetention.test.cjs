'use strict';
/**
 * Cloud drafts (encrypted at rest, owner only) and the retention clean-up (expired drafts,
 * unattached uploads, expired temporary records). Fake Firestore and storage, real encryption.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
const { encryptData, decryptData } = require('../encryption.cjs');
const store = require('../draftStore.cjs');
const uploads = require('../uploadRegistry.cjs');
const retention = require('../retentionCleanup.cjs');
const registerDrafts = require('../../src/routes/drafts.cjs');
const { createFakeFirestore, createFakeBucket, Timestamp, FieldValue } = require('./helpers/memFirestore.cjs');

const DAY = 24 * 60 * 60 * 1000;
const NIN = '12345678901';
const input = (values = { firstName: 'Ada', NIN, bankAccountNumber: '0123456789' }, extra = {}) => ({
  version: 2, savedAt: 1_000_000, hadFiles: false, values,
  meta: { title: 'Individual KYC', path: '/kyc/individual', step: 2, steps: 5 }, ...extra,
});

/* ---------- draftStore ---------- */

test('a draft is stored encrypted and reads back the same for its owner', () => {
  const checked = store.checkDraftInput(input(), 2_000_000);
  assert.equal(checked.ok, true);
  const doc = store.toStoredDocument({ uid: 'uidA', draftKey: 'individualKYC', draft: checked.draft, encryptData, Timestamp, FieldValue, now: 2_000_000 });
  const raw = JSON.stringify(doc);
  assert.ok(!raw.includes(NIN), 'no plaintext NIN in the stored document');
  assert.ok(!raw.includes('0123456789'), 'no plaintext account number');
  assert.ok(!raw.includes('Ada'), 'no plaintext answers at all');
  assert.equal(doc.values, undefined);
  assert.equal(typeof doc.answers.encrypted, 'string');
  assert.equal(doc.version, 3);
  assert.equal(doc.expireAt.toMillis(), 2_000_000 + 30 * DAY);
  const view = store.toOwnerView({ ...doc, updatedAt: Timestamp.fromMillis(2_000_000) }, 'uidA', decryptData, 2_000_000);
  assert.deepEqual(view.values, input().values);
  assert.deepEqual(view.meta, { title: 'Individual KYC', path: '/kyc/individual', step: 2, steps: 5, ownerUid: 'uidA' });
  assert.equal(view.savedAt, 1_000_000);
  assert.equal(view.version, 2);
});

test('another user, an expired draft, a tampered or plaintext draft never decrypts', () => {
  const checked = store.checkDraftInput(input(), 0).draft;
  const doc = store.toStoredDocument({ uid: 'uidA', draftKey: 'k', draft: checked, encryptData, Timestamp, FieldValue, now: 0 });
  assert.equal(store.toOwnerView(doc, 'uidB', decryptData, 1), null);
  assert.equal(store.toOwnerView(doc, '', decryptData, 1), null);
  assert.equal(store.toOwnerView(doc, 'uidA', decryptData, 31 * DAY), null, 'expired');
  const tampered = { ...doc, answers: { ...doc.answers, encrypted: Buffer.from('nope-nope-nope-nope-nope').toString('base64') } };
  assert.equal(store.toOwnerView(tampered, 'uidA', decryptData, 1), null);
  const plaintext = { ownerUid: 'uidA', version: 2, values: JSON.stringify({ NIN }), savedAt: 1 };
  assert.equal(store.toOwnerView(plaintext, 'uidA', decryptData, 1), null);
});

test('the dashboard summary never carries answers', () => {
  const draft = store.checkDraftInput(input(), 0).draft;
  const doc = store.toStoredDocument({ uid: 'uidA', draftKey: 'individualKYC', draft, encryptData, Timestamp, FieldValue, now: 0 });
  const row = store.toSummary(doc, 'uidA', 1);
  assert.deepEqual(Object.keys(row).sort(), ['draftKey', 'expiresAt', 'hadFiles', 'path', 'savedAt', 'step', 'steps', 'title']);
  assert.equal(store.toSummary(doc, 'uidB', 1), null);
});

test('input checks: page on this site, size cap, clock slack', () => {
  assert.equal(store.checkDraftInput(input(undefined, { meta: { path: 'https://evil.example/x' } })).ok, false);
  assert.equal(store.checkDraftInput(input(undefined, { meta: { path: '//evil.example/x' } })).ok, false);
  assert.equal(store.checkDraftInput(input(undefined, { meta: { path: '//evil' } })).ok, false, 'no link to another host');
  assert.equal(store.checkDraftInput({ ...input(), values: [1] }).ok, false);
  const big = store.checkDraftInput(input({ notes: 'x'.repeat(store.VALUES_MAX) }));
  assert.equal(big.ok, false);
  assert.equal(big.status, 413);
  assert.equal(store.checkDraftInput(input(undefined, { savedAt: 10 ** 15 }), 1000).draft.savedAt, 1000 + 5 * 60 * 1000);
  assert.equal(store.isDraftKey('motor_claim'), false);
  assert.equal(store.isDraftKey('motorClaim'), true);
});

test('RETENTION_DRAFT_DAYS sets the expiry; nonsense falls back to 30', () => {
  assert.equal(store.draftDays({ RETENTION_DRAFT_DAYS: '14' }), 14);
  assert.equal(store.draftDays({ RETENTION_DRAFT_DAYS: 'x' }), 30);
  assert.equal(store.draftDays({}), 30);
});

/* ---------- the routes: owner from the verified session ---------- */

function loadRoutes(db, bucket = createFakeBucket()) {
  const routes = {};
  const app = {};
  for (const method of ['get', 'put', 'delete']) {
    app[method] = (path, ...handlers) => { routes[`${method.toUpperCase()} ${path}`] = handlers.at(-1); };
  }
  registerDrafts(app, {
    admin: { firestore: { Timestamp, FieldValue } }, db, bucket, encryptData, decryptData,
    requireAuth: (req, res, next) => next(), rateLimit: () => (req, res, next) => next(),
  });
  const call = async (route, { uid, params = {}, body } = {}) => {
    const res = { statusCode: 200, payload: null, headers: {}, status(c) { this.statusCode = c; return this; }, json(p) { this.payload = p; return this; }, set(k, v) { this.headers[k] = v; return this; } };
    await routes[route]({ user: { uid }, params, body }, res);
    return res;
  };
  return call;
}

test('save, list, read and delete only ever reach the signed-in user’s own drafts', async () => {
  const db = createFakeFirestore();
  const call = loadRoutes(db);
  const saved = await call('PUT /api/drafts/:draftKey', { uid: 'uidA', params: { draftKey: 'individualKYC' }, body: input() });
  assert.equal(saved.statusCode, 200, JSON.stringify(saved.payload));
  const raw = db._raw('form-drafts', 'uidA__individualKYC');
  assert.ok(raw && !JSON.stringify(raw).includes(NIN), 'stored encrypted');

  const mine = await call('GET /api/drafts/:draftKey', { uid: 'uidA', params: { draftKey: 'individualKYC' } });
  assert.equal(mine.payload.draft.values.NIN, NIN);
  const theirs = await call('GET /api/drafts/:draftKey', { uid: 'uidB', params: { draftKey: 'individualKYC' } });
  assert.equal(theirs.payload.draft, null, 'another user gets nothing');

  const listA = await call('GET /api/drafts', { uid: 'uidA' });
  assert.equal(listA.payload.drafts.length, 1);
  assert.equal(listA.payload.keptForDays, 30);
  assert.ok(!JSON.stringify(listA.payload).includes(NIN), 'the list has no answers');
  assert.equal((await call('GET /api/drafts', { uid: 'uidB' })).payload.drafts.length, 0);

  await call('DELETE /api/drafts/:draftKey', { uid: 'uidB', params: { draftKey: 'individualKYC' } });
  assert.ok(db._raw('form-drafts', 'uidA__individualKYC'), 'another user cannot delete it');
  await call('DELETE /api/drafts/:draftKey', { uid: 'uidA', params: { draftKey: 'individualKYC' } });
  assert.equal(db._raw('form-drafts', 'uidA__individualKYC'), undefined);
});

test('bad keys, bad pages and oversized answers are refused; a user’s draft count is capped', async () => {
  const db = createFakeFirestore();
  const call = loadRoutes(db);
  assert.equal((await call('PUT /api/drafts/:draftKey', { uid: 'u', params: { draftKey: '../x' }, body: input() })).statusCode, 400);
  assert.equal((await call('GET /api/drafts/:draftKey', { uid: 'u', params: { draftKey: 'a__b' } })).statusCode, 400);
  assert.equal((await call('PUT /api/drafts/:draftKey', { uid: 'u', params: { draftKey: 'k' }, body: input({ notes: 'x'.repeat(store.VALUES_MAX) }) })).statusCode, 413);
  for (let i = 0; i < store.MAX_DRAFTS_PER_USER; i++) {
    await db.collection('form-drafts').doc(`u__f${i}`).set({ ownerUid: 'u' });
  }
  assert.equal((await call('PUT /api/drafts/:draftKey', { uid: 'u', params: { draftKey: 'oneMore' }, body: input() })).statusCode, 409);
  assert.equal((await call('PUT /api/drafts/:draftKey', { uid: 'u', params: { draftKey: 'f3' }, body: input() })).statusCode, 200, 'an existing one can still be updated');
});

test('saving a draft holds the files it lists until the draft expires', async () => {
  const db = createFakeFirestore();
  const bucket = createFakeBucket('demo-bucket');
  const call = loadRoutes(db, bucket);
  const objectName = 'motor-claims/uuid-1/1_photo.jpg';
  await db.collection(uploads.COLLECTION).doc(uploads.registryId(objectName)).set(uploads.newRecord({ objectName, kind: 'document', now: 0, Timestamp }));
  await call('PUT /api/drafts/:draftKey', { uid: 'u', params: { draftKey: 'motorClaim' }, body: input({ photo: `gs://demo-bucket/${objectName}` }) });
  const record = db._raw(uploads.COLLECTION, uploads.registryId(objectName));
  assert.ok(record.expireAt.toMillis() > 29 * DAY, 'held for the draft’s 30 days');
});

/* ---------- upload registry ---------- */

test('references to our bucket are found anywhere in a record, others ignored', () => {
  const names = uploads.referencedObjects({
    a: 'gs://b/individual-kyc/u1/1_id.pdf',
    list: [{ url: 'gs://b/claim-evidence/u2/2_p.jpg' }, 'gs://other/x.pdf', 'https://example.com/x'],
    deep: { deeper: { url: 'gs://b/cms-forms/f/k/3_x.pdf' } },
    sneaky: 'gs://b/../etc/passwd',
  }, 'b');
  assert.deepEqual(names.sort(), ['claim-evidence/u2/2_p.jpg', 'cms-forms/f/k/3_x.pdf', 'individual-kyc/u1/1_id.pdf']);
});

test('attaching marks the record attached and removes its expiry, in the same transaction', async () => {
  const db = createFakeFirestore();
  const name = 'individual-kyc/u1/1_id.pdf';
  await db.collection(uploads.COLLECTION).doc(uploads.registryId(name)).set(uploads.newRecord({ objectName: name, kind: 'document', now: 0, Timestamp }));
  await db.runTransaction(async (tx) => {
    const attach = await uploads.prepareAttach(tx, db, [name, 'not-registered/old.pdf']);
    assert.equal(attach({ collection: 'Individual-kyc-form', id: 'doc1' }, FieldValue), 1);
  });
  const record = db._raw(uploads.COLLECTION, uploads.registryId(name));
  assert.deepEqual(record.attachedTo, { collection: 'Individual-kyc-form', id: 'doc1' });
  assert.equal(record.expireAt, undefined);
  assert.equal(db._raw(uploads.COLLECTION, uploads.registryId('not-registered/old.pdf')), undefined, 'nothing is created for files from before the registry');
});

/* ---------- clean-up selection ---------- */

test('only an unattached, expired, registered upload is deletable', () => {
  const now = 10 * DAY;
  const base = uploads.newRecord({ objectName: 'x/u/1_a.pdf', kind: 'document', now: 0, Timestamp });
  assert.equal(retention.uploadIsDeletable(base, now), true);
  assert.equal(retention.uploadIsDeletable({ ...base, attachedTo: { collection: 'c', id: 'd' } }, now), false);
  assert.equal(retention.uploadIsDeletable(base, 6 * DAY), false, 'not yet 7 days');
  assert.equal(retention.uploadIsDeletable({ ...base, expireAt: undefined }, now), false);
  assert.equal(retention.uploadIsDeletable({ ...base, createdAt: undefined }, now), false);
  assert.equal(retention.uploadIsDeletable({ ...base, objectName: '../x' }, now), false);
  assert.equal(retention.uploadIsDeletable(null, now), false);
});

async function seedWorld(db, bucket) {
  const old = (name, extra = {}) => db.collection(uploads.COLLECTION).doc(uploads.registryId(name))
    .set({ ...uploads.newRecord({ objectName: name, kind: 'document', now: 0, Timestamp }), ...extra });
  await old('motor-claims/u1/1_unattached.pdf');
  await old('motor-claims/u2/1_attached.pdf', { attachedTo: { collection: 'motor-claims', id: 'c1' }, expireAt: undefined });
  // A record that expired but was attached a moment ago (expiry not yet removed): still kept.
  await old('motor-claims/u3/1_racing.pdf', { attachedTo: { collection: 'motor-claims', id: 'c2' } });
  bucket.existing.add('motor-claims/u1/1_unattached.pdf');
  bucket.existing.add('motor-claims/u2/1_attached.pdf');
  bucket.existing.add('motor-claims/u3/1_racing.pdf');
  bucket.existing.add('motor-claims/legacy/1_before-registry.pdf'); // uploaded before this change
  await db.collection('form-drafts').doc('u__old').set({ ownerUid: 'u', expireAt: Timestamp.fromMillis(DAY) });
  await db.collection('form-drafts').doc('u__new').set({ ownerUid: 'u', expireAt: Timestamp.fromMillis(100 * DAY) });
  await db.collection('form-drafts').doc('u__legacy').set({ ownerUid: 'u' }); // no expireAt
  await db.collection('rate-limit-counters').doc('r1').set({ expireAt: Timestamp.fromMillis(DAY) });
  await db.collection('bulk-verification-jobs').doc('j1').set({ expireAt: Timestamp.fromMillis(DAY) });
  await db.collection('verified-identities').doc('v1').set({ expiresAt: Timestamp.fromMillis(DAY) });
  await db.collection('verified-identities').doc('v2').set({ expiresAt: Timestamp.fromMillis(100 * DAY) });
}

test('a run deletes expired drafts, temporary records and unattached uploads, and nothing else', async () => {
  const db = createFakeFirestore();
  const bucket = createFakeBucket('b');
  await seedWorld(db, bucket);
  const lines = [];
  const summary = await retention.runCleanup({ db, bucket, Timestamp, now: 10 * DAY, env: {}, log: (l) => lines.push(l) });
  assert.equal(summary.ran, true);
  assert.deepEqual(summary.deleted, { 'form-drafts': 1, 'rate-limit-counters': 1, 'bulk-verification-jobs': 1, 'verified-identities': 1 });
  assert.deepEqual(bucket.deleted, ['motor-claims/u1/1_unattached.pdf']);
  assert.ok(bucket.existing.has('motor-claims/u2/1_attached.pdf'), 'attached file kept');
  assert.ok(bucket.existing.has('motor-claims/u3/1_racing.pdf'), 'attached file with a stale expiry kept');
  assert.ok(bucket.existing.has('motor-claims/legacy/1_before-registry.pdf'), 'pre-existing file untouched');
  assert.ok(db._raw('form-drafts', 'u__new') && db._raw('form-drafts', 'u__legacy'));
  assert.equal(db._raw('form-drafts', 'u__old'), undefined);
  assert.ok(db._raw('verified-identities', 'v2'));
  assert.equal(db._raw(uploads.COLLECTION, uploads.registryId('motor-claims/u1/1_unattached.pdf')), undefined);
  assert.ok(lines.some((l) => /deleted: .*unattached uploads 1/.test(l)), lines.join('\n'));
});

test('dry run logs and deletes nothing; off does nothing', async () => {
  const db = createFakeFirestore();
  const bucket = createFakeBucket('b');
  await seedWorld(db, bucket);
  const lines = [];
  const dry = await retention.runCleanup({ db, bucket, Timestamp, now: 10 * DAY, env: { CLEANUP_JOB: 'dry-run' }, log: (l) => lines.push(l) });
  assert.equal(dry.dryRun, true);
  assert.deepEqual(bucket.deleted, []);
  assert.ok(db._raw('form-drafts', 'u__old'));
  assert.ok(lines.some((l) => /would delete unattached upload motor-claims\/u1/.test(l)));
  assert.deepEqual(await retention.runCleanup({ db, bucket, Timestamp, now: 10 * DAY, env: { CLEANUP_JOB: 'off' } }), { ran: false, reason: 'off' });
});

test('only one instance runs at a time (lease), and the lease frees after the run', async () => {
  const db = createFakeFirestore();
  const bucket = createFakeBucket('b');
  assert.equal(await retention.acquireLease(db, { holder: 'A', now: 0, Timestamp }), true);
  assert.equal(await retention.acquireLease(db, { holder: 'B', now: 1000, Timestamp }), false);
  const blocked = await retention.runCleanup({ db, bucket, Timestamp, now: 1000, env: {}, holder: 'B' });
  assert.equal(blocked.ran, false);
  assert.equal(await retention.acquireLease(db, { holder: 'B', now: retention.LEASE_MS + 1, Timestamp }), true, 'a stale lease can be taken over');
  const ran = await retention.runCleanup({ db, bucket, Timestamp, now: retention.LEASE_MS + 2, env: {}, holder: 'B' });
  assert.equal(ran.ran, true);
  assert.equal(await retention.acquireLease(db, { holder: 'C', now: retention.LEASE_MS + 3, Timestamp }), true, 'released after the run');
});

test('a file that cannot be deleted keeps its record for the next run', async () => {
  const db = createFakeFirestore();
  const bucket = createFakeBucket('b');
  const name = 'x/u/1_a.pdf';
  await db.collection(uploads.COLLECTION).doc(uploads.registryId(name)).set(uploads.newRecord({ objectName: name, kind: 'document', now: 0, Timestamp }));
  bucket.file = () => ({ delete: async () => { throw new Error('storage down'); } });
  const summary = await retention.runCleanup({ db, bucket, Timestamp, now: 10 * DAY, env: {}, log: () => {} });
  assert.equal(summary.uploads.deleted, 0);
  assert.ok(db._raw(uploads.COLLECTION, uploads.registryId(name)));
});

test('CLEANUP_JOB and RETENTION_UNATTACHED_UPLOAD_DAYS are read with safe defaults', () => {
  assert.equal(retention.cleanupMode({}), 'on');
  assert.equal(retention.cleanupMode({ CLEANUP_JOB: 'off' }), 'off');
  assert.equal(retention.cleanupMode({ CLEANUP_JOB: 'dry-run' }), 'dry-run');
  assert.equal(uploads.unattachedUploadDays({}), 7);
  assert.equal(uploads.unattachedUploadDays({ RETENTION_UNATTACHED_UPLOAD_DAYS: '14' }), 14);
  assert.equal(uploads.unattachedUploadDays({ RETENTION_UNATTACHED_UPLOAD_DAYS: '0' }), 7);
});
