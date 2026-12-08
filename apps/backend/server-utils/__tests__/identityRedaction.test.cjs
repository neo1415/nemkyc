'use strict';

// Audit S-10: no plain-text NIN/BVN/CAC next to the encrypted copy; registry records minimised
// and expiring; the clean-up of existing documents.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'a'.repeat(64);
const { encryptData, decryptData } = require('../encryption.cjs');
const redaction = require('../identityRedaction.cjs');
const { checkTarget, planCacheCleanup, planEntryCleanup } = require('../identityCleanup.cjs');
const cache = require('../../src/lib/identityCache.cjs');

const NIN = '12345678901';
const BVN = '22233344455';
const ROW = { 'First Name': 'Adaeze', 'Last Name': 'Okafor', Email: 'a@example.com', NIN, BVN, 'Policy Number': 'MTR/1', 'Registration Number': 'LAG-123-AB' };

// ---------- what is written for an uploaded list row ----------

test('an uploaded row is stored with identity numbers encrypted once and masked in the row', () => {
  const { data, encrypted } = redaction.protectIdentityColumns(ROW, encryptData);

  assert.equal(data.NIN, '*******8901');
  assert.equal(data.BVN, '*******4455');
  assert.equal(decryptData(encrypted.nin.encrypted, encrypted.nin.iv), NIN);
  assert.equal(decryptData(encrypted.bvn.encrypted, encrypted.bvn.iv), BVN);

  const stored = JSON.stringify({ data, ...encrypted });
  assert.ok(!stored.includes(NIN) && !stored.includes(BVN), 'no plain-text number anywhere in the stored document');
  // Everything else in the row is kept exactly.
  assert.deepEqual({ ...data, NIN: undefined, BVN: undefined }, { ...ROW, NIN: undefined, BVN: undefined });
});

test('identity columns are recognised by name, however they are written', () => {
  for (const name of ['NIN', 'nin', 'Nin', 'NIN Number', 'National Identification Number', 'national_id_number']) assert.equal(redaction.identityColumnKind(name), 'nin', name);
  for (const name of ['BVN', 'bvn', 'Bank Verification Number', 'BVN Number']) assert.equal(redaction.identityColumnKind(name), 'bvn', name);
  for (const name of ['CAC', 'cac', 'CAC Number', 'RC Number', 'rc_number']) assert.equal(redaction.identityColumnKind(name), 'cac', name);
  // A bare "Registration Number" can be a number plate; names and dates are never identity columns.
  for (const name of ['Registration Number', 'First Name', 'Date of Birth', 'Policy Number', 'Email']) assert.equal(redaction.identityColumnKind(name), null, name);
});

test('empty cells are left alone and a numeric cell is still protected', () => {
  const { data, encrypted } = redaction.protectIdentityColumns({ NIN: 'N/A', BVN: '', CAC: 1234567 }, encryptData);
  assert.deepEqual({ NIN: data.NIN, BVN: data.BVN }, { NIN: 'N/A', BVN: '' });
  assert.equal(data.CAC, '***4567');
  assert.equal(decryptData(encrypted.cac.encrypted, encrypted.cac.iv), '1234567');
  assert.equal(encrypted.nin, undefined);
});

test('if encryption fails nothing is returned to store (no plain-text fallback)', () => {
  const failing = () => { throw new Error('ENCRYPTION_KEY environment variable is not set'); };
  assert.throws(() => redaction.protectIdentityColumns(ROW, failing), /ENCRYPTION_KEY/);
});

test('readers get the number from the encrypted copy, and from older plain-text entries', () => {
  const { data, encrypted } = redaction.protectIdentityColumns(ROW, encryptData);
  const entry = { data, ...encrypted };
  assert.equal(redaction.identityNumberOf(entry, 'nin', decryptData), NIN);
  assert.equal(redaction.identityNumberOf(entry, 'cac', decryptData), null);
  assert.equal(redaction.maskedIdentityNumberOf(entry, 'nin', decryptData), '*******8901');

  // Entries written before the fix: plain text in the row, or at the top level.
  assert.equal(redaction.identityNumberOf({ data: { NIN } }, 'nin', decryptData), NIN);
  assert.equal(redaction.identityNumberOf({ nin: NIN, data: {} }, 'nin', decryptData), NIN);
  // A mask is never mistaken for a number.
  assert.equal(redaction.identityNumberOf({ data: { NIN: '*******8901' } }, 'nin', decryptData), null);
  assert.equal(redaction.maskedIdentityNumberOf({ nin: { encrypted: 'x', iv: 'y' } }, 'nin', decryptData), '[unreadable]');
});

test('match records keep only yes/no per field, never the registry values', () => {
  const details = {
    firstName: { api: 'ADAEZE', excel: 'Adaeze', matched: true },
    dateOfBirth: { api: '21-05-1990', excel: '1990-05-21', apiParsed: '1990-05-21', excelParsed: '1990-05-21', matched: true },
    phoneNumber: { api: '08030000000', excel: '', matched: false, optional: true },
  };
  const kept = redaction.matchOutcomeOnly(details);
  assert.deepEqual(kept, { firstName: { matched: true }, dateOfBirth: { matched: true }, phoneNumber: { matched: false } });
  assert.equal(redaction.matchOutcomeOnly(null), null);
});

test('the identity routes never fall back to storing a number in plain text (source check)', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../src/routes/identity.cjs'), 'utf8');
  assert.doesNotMatch(source, /updateData\.(nin|cac|bvn) = identityNumber/);
  assert.doesNotMatch(source, /data: entryData,/);
  assert.doesNotMatch(source, /token: data\.token/);
  assert.match(source, /identityRedaction\.protectIdentityColumns\(row, encryptData\)/);
});

// ---------- cached registry results ----------

test('only the fields the app uses are kept from a registry record', () => {
  const datapro = { firstName: 'ADAEZE', middleName: 'NGOZI', lastName: 'OKAFOR', gender: 'F', dateOfBirth: '21-05-1990', birthdate: '21-05-1990', phoneNumber: '08030000000', birthlga: 'Onitsha', birthstate: 'Anambra', trackingId: 'T-1', photo: 'base64...' };
  assert.deepEqual(Object.keys(cache.minimalRecord('NIN', datapro)).sort(), ['birthdate', 'dateOfBirth', 'firstName', 'gender', 'lastName', 'middleName']);
  assert.deepEqual(cache.minimalRecord('CAC', { name: 'X Ltd', registrationDate: '01-01-2010', directors: [{ name: 'A' }], email: 'x@y.z' }), { name: 'X Ltd', registrationDate: '01-01-2010' });
  assert.deepEqual(cache.minimalRecord('NIN', null), {});
});

function fakeDb(existing = []) {
  const added = [];
  const query = { where: () => query, limit: () => query, get: async () => ({ docs: existing.map((data) => ({ data: () => data })) }) };
  return { added, collection: () => ({ ...query, add: async (doc) => { added.push(doc); } }) };
}
const fakeAdmin = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TIME' }, Timestamp: { fromDate: (date) => date } } };
const deps = (db) => ({ db, admin: fakeAdmin, encryptData, hashForCacheLookup: (value) => `hash:${value.length}` });

test('a cached registry result is stored minimal, encrypted and with an expiry', async () => {
  const db = fakeDb();
  const record = { firstName: 'ADAEZE', lastName: 'OKAFOR', birthdate: '21-05-1990', phoneNumber: '08030000000', birthstate: 'Anambra' };
  await cache.createIdentityCache(deps(db)).store('NIN', NIN, record, { provider: 'datapro', userId: 'uid-1' });

  const [doc] = db.added;
  assert.deepEqual(doc.verificationData, { firstName: 'ADAEZE', lastName: 'OKAFOR', birthdate: '21-05-1990' });
  assert.ok(!JSON.stringify(doc).includes(NIN), 'the number is stored encrypted only');
  assert.equal(decryptData(doc.encryptedIdentityNumber, doc.encryptedIV), NIN);
  const days = (doc.expiresAt - Date.now()) / 86400000;
  assert.ok(days > 29.9 && days < 30.1, `expires in about ${cache.DEFAULT_TTL_DAYS} days, got ${days}`);
  assert.equal(doc.userName, undefined);
  assert.equal(doc.userEmail, undefined);
});

test('expired cache entries are ignored, including old ones with no expiresAt', async () => {
  const day = 86400000;
  const fresh = { identityType: 'NIN', verificationData: { firstName: 'A', phoneNumber: '080' }, expiresAt: new Date(Date.now() + day) };
  const expired = { ...fresh, expiresAt: new Date(Date.now() - day) };
  const oldNoExpiry = { ...fresh, expiresAt: undefined, createdAt: new Date(Date.now() - 400 * day) };
  const recentNoExpiry = { ...fresh, expiresAt: undefined, createdAt: { toDate: () => new Date(Date.now() - day) } };

  const find = (docs) => cache.createIdentityCache(deps(fakeDb(docs))).find('NIN', NIN);
  assert.equal(await find([expired]), null);
  assert.equal(await find([oldNoExpiry]), null);
  assert.equal(await find([{ ...fresh, expiresAt: undefined }]), null, 'no dates at all counts as expired');
  assert.deepEqual((await find([expired, fresh])).verificationData, { firstName: 'A' }, 'old full records are cut down when read');
  assert.ok(await find([recentNoExpiry]));
  assert.equal(cache.ttlDays({ IDENTITY_CACHE_TTL_DAYS: '7' }), 7);
  assert.equal(cache.ttlDays({ IDENTITY_CACHE_TTL_DAYS: 'nonsense' }), cache.DEFAULT_TTL_DAYS);
});

// ---------- clean-up of existing documents ----------

const tools = { encryptData, decryptData };

test('clean-up masks a plain-text column only when the same number is held encrypted', () => {
  const entry = { data: { ...ROW }, nin: encryptData(NIN) };
  const plan = planEntryCleanup(entry, tools);

  assert.equal(plan.update.data.NIN, '*******8901');
  assert.equal(plan.update.data.BVN, '*******4455');
  assert.equal(plan.update.nin, undefined, 'the existing encrypted NIN is kept as it is');
  assert.equal(decryptData(plan.update.bvn.encrypted, plan.update.bvn.iv), BVN, 'a number with no encrypted copy is encrypted first');
  assert.equal(plan.update.data['First Name'], 'Adaeze');
  assert.equal(plan.update.data['Registration Number'], 'LAG-123-AB');
  assert.deepEqual(plan.problems, []);
  assert.ok(!plan.changes.join(' ').includes(NIN) && !plan.changes.join(' ').includes(BVN), 'numbers are never printed');
});

test('clean-up leaves a column alone when it differs from the encrypted number', () => {
  const plan = planEntryCleanup({ data: { NIN }, nin: encryptData('99999999999') }, tools);
  assert.equal(plan.update, null);
  assert.equal(plan.problems.length, 1);
});

test('clean-up encrypts plain-text top-level numbers and strips registry values from match records', () => {
  const plan = planEntryCleanup({
    nin: NIN,
    data: { NIN },
    verificationDetails: { validationSuccess: true, matchDetails: { firstName: { api: 'ADAEZE', excel: 'Adaeze', matched: true } } },
  }, tools);
  assert.equal(decryptData(plan.update.nin.encrypted, plan.update.nin.iv), NIN);
  assert.equal(plan.update.data.NIN, '*******8901');
  assert.deepEqual(plan.update.verificationDetails, { validationSuccess: true, matchDetails: { firstName: { matched: true } } });
});

test('clean-up does nothing to a clean entry, and nothing to one it cannot decrypt', () => {
  const { data, encrypted } = redaction.protectIdentityColumns(ROW, encryptData);
  const clean = { data, ...encrypted, verificationDetails: { matchDetails: { firstName: { matched: true } } } };
  assert.deepEqual(planEntryCleanup(clean, tools), { update: null, changes: [], problems: [] });

  const unreadable = planEntryCleanup({ data: { NIN }, nin: { encrypted: 'AAAA', iv: 'AAAA' } }, tools);
  assert.equal(unreadable.update, null);
  assert.equal(unreadable.problems.length, 1);
});

test('clean-up cuts cached registry records down and gives them an expiry', () => {
  const createdAt = new Date('2026-01-01T00:00:00Z');
  const plan = planCacheCleanup({
    identityType: 'NIN', createdAt, userName: 'Adaeze Okafor', userEmail: 'a@example.com',
    verificationData: { firstName: 'ADAEZE', lastName: 'OKAFOR', birthdate: '21-05-1990', phoneNumber: '08030000000', birthstate: 'Anambra' },
  });
  assert.deepEqual(plan.update.verificationData, { firstName: 'ADAEZE', lastName: 'OKAFOR', birthdate: '21-05-1990' });
  assert.equal(plan.update.expiresAt.toISOString(), '2026-01-31T00:00:00.000Z');
  assert.deepEqual(plan.remove, ['userName', 'userEmail']);

  const clean = planCacheCleanup({ identityType: 'NIN', createdAt, expiresAt: new Date(), verificationData: { firstName: 'A' } });
  assert.deepEqual(clean, { update: null, remove: [], changes: [] });
});

test('the clean-up script only targets the emulator unless production is explicitly allowed', () => {
  const emulator = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', GCLOUD_PROJECT: 'demo-nemforms' };
  assert.equal(checkTarget({ env: emulator, args: [] }).allowed, true);
  assert.equal(checkTarget({ env: emulator, args: [] }).target, 'emulator');

  const live = { PROJECT_ID: 'real-project' };
  assert.equal(checkTarget({ env: live, args: [] }).allowed, false);
  assert.equal(checkTarget({ env: live, args: ['--apply'] }).allowed, false);
  assert.equal(checkTarget({ env: live, args: ['--allow-production'] }).allowed, false, 'the project must be confirmed by name');
  assert.equal(checkTarget({ env: live, args: ['--allow-production', '--confirm-project=other'] }).allowed, false);
  assert.equal(checkTarget({ env: live, args: ['--allow-production', '--confirm-project=real-project'] }).allowed, true);
  // An emulator host with a real project id is refused rather than guessed at.
  assert.equal(checkTarget({ env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', PROJECT_ID: 'real-project' }, args: ['--allow-production', '--confirm-project=real-project'] }).allowed, false);
  assert.equal(checkTarget({ env: {}, args: ['--allow-production', '--confirm-project='] }).allowed, false);
});

test('run without the emulator, the clean-up script refuses and exits before touching anything', () => {
  const script = path.join(__dirname, '../../scripts/strip-plaintext-identity.cjs');
  const env = { PATH: process.env.PATH, PROJECT_ID: 'real-project', ENCRYPTION_KEY: 'a'.repeat(64) };
  const result = spawnSync(process.execPath, [script, '--apply'], { env, encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Refusing to run/);
});
