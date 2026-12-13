'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const sp = require('../submissionProtection.cjs');

const KEY = 'ab'.repeat(32);
const keyService = sp.createKeyService({ provider: 'local', encryptionKey: KEY });
const opts = (collection, docId = 'doc1', extra = {}) => ({ collection, docId, keyService, ...extra });

const SEED_DIR = path.resolve(__dirname, '../../../../src/formEngine/seed');
const seeds = fs.readdirSync(SEED_DIR)
  .filter((f) => f.endsWith('.json') && f !== 'index.json')
  .map((f) => ({ file: f, schema: JSON.parse(fs.readFileSync(path.join(SEED_DIR, f), 'utf8')).schema }));

/** Sample answers for a schema: every field answered, two entries per repeating group. */
function answersFor(schema) {
  let n = 0;
  const value = (f) => {
    n += 1;
    switch (f.type) {
      case 'number': case 'currency': return 1000 + n;
      case 'nin': case 'bvn': return String(10000000000 + n);
      case 'accountNumber': return String(1000000000 + n);
      case 'checkbox': case 'yesno': return true;
      case 'multiselect': return ['a', 'b'];
      case 'file': return { name: 'f.pdf', url: 'gs://bucket/f.pdf' };
      default: return `answer-${f.key}-${n}`;
    }
  };
  const fill = (fields) => {
    const out = {};
    for (const f of fields || []) {
      out[f.key] = Array.isArray(f.children) && f.children.length ? [fill(f.children), fill(f.children)] : value(f);
    }
    return out;
  };
  return Object.assign({}, ...schema.sections.map((s) => fill(s.fields)));
}

test('key names: every identity and bank key the forms use is caught', () => {
  const sensitive = [
    'NIN', 'NINNumber', 'nin', 'NINNumber1', 'NINNumber2', 'ninNumber',
    'BVN', 'BVNNumber', 'bvn', 'BVNNumber2', 'bvn1', 'bvn2', 'directorBvn', 'directorBvn1', 'directorBvn2',
    'taxIDNo', 'taxIdNo', 'taxIDNumber', 'taxIdNumber', 'taxIdentificationNumber', 'taxidentificationNumber',
    'taxId', 'taxIDNumber2', 'taxIdNumber1', 'vatRegistrationNumber',
    'idNumber', 'idNumber2', 'identificationNumber', 'identificationNumber1', 'identificationNumber2', 'intPassNo',
    'passportNumber', 'internationalPassportNumber', 'driversLicenseNumber', 'nationalIdNumber', 'identityNumber',
    'accountNumber', 'accountNumber2', 'currentAccountNumber', 'domAccountNumber2', 'localAccountNumber',
    'foreignAccountNumber', 'bankAccountNumber', 'domiciliaryAccountNumber',
    'cacNumber', 'incorporationNumber', 'rcNumber',
  ];
  for (const key of sensitive) assert.equal(sp.isSensitiveKey(key, 'corporate-kyc'), true, key);
});

test('key names: answers that are not identity or bank numbers are left alone', () => {
  const plain = [
    'policyNumber', 'otherInsurerPolicyNumber', 'vehicleRegistrationNumber', 'otherVehicleRegNumber',
    'bankName', 'bankName2', 'bankBranch', 'localBankName', 'foreignBankBranch', 'accountOpeningDate',
    'naicomNo', 'naicomLicenseNumber', 'idType', 'identificationType', 'firstName', 'companyName',
    'phoneNumber', 'GSMno', 'contactPersonNo', 'dateOfIncorporationRegistration', 'password', 'email',
    'dateOfBirth', 'officerNumber', 'itemNumber', 'ninety',
  ];
  for (const key of plain) assert.equal(sp.isSensitiveKey(key, 'corporate-kyc'), false, key);
});

test('registrationNumber is an RC number only on Brokers CDD (a number plate on claims)', () => {
  assert.equal(sp.isSensitiveKey('registrationNumber', 'brokers-kyc'), true);
  assert.equal(sp.isSensitiveKey('registrationNumber', 'motor-claims'), false);
  assert.equal(sp.isSensitiveKey('registrationNumber', 'corporate-kyc'), false);
});

test('every seed field typed nin/bvn/cac/tin/accountNumber is caught by key name alone (legacy records carry no schema)', () => {
  const missed = [];
  for (const { file, schema } of seeds) {
    for (const p of sp.schemaSensitivePaths(schema)) {
      const key = p.split('.').pop();
      if (!sp.isSensitiveKey(key, schema.collection)) missed.push(`${file}: ${p}`);
    }
  }
  assert.deepEqual(missed, []);
});

test('CMS schema detection goes by field type, not by verification', () => {
  const schema = { sections: [{ fields: [
    { key: 'companyName', type: 'text', verification: 'cac' },
    { key: 'dateOfIncorporationRegistration', type: 'date', verification: 'cac' },
    { key: 'whatIsYourBvnPlease', type: 'bvn' },
    { key: 'people', type: 'repeater', children: [{ key: 'theirNumber', type: 'nin' }] },
  ] }] };
  assert.deepEqual([...sp.schemaSensitivePaths(schema)].sort(), ['people[].theirNumber', 'whatIsYourBvnPlease']);
});

test('round trip over all seed forms: masks stored, nothing lost, keys and types unchanged', async () => {
  assert.ok(seeds.length >= 37, `expected the 37 seed forms, found ${seeds.length}`);
  for (const { file, schema } of seeds) {
    const answers = answersFor(schema);
    const docId = `id-${file}`;
    const stored = await sp.protectRecord(answers, opts(schema.collection, docId));
    assert.deepEqual(Object.keys(stored).filter((k) => k !== sp.FIELD).sort(), Object.keys(answers).sort(), file);
    const expected = sp.schemaSensitivePaths(schema);
    if (expected.size === 0) {
      assert.equal(stored[sp.FIELD], undefined, `${file} has nothing to protect`);
    } else {
      assert.ok(stored[sp.FIELD], `${file} should be protected`);
      // No real value of a protected answer appears anywhere in the stored record.
      const json = JSON.stringify(stored);
      for (const entry of sp.sensitiveEntries(answers, schema.collection, schema)) {
        assert.ok(!json.includes(JSON.stringify(entry.value)), `${file}: value at ${entry.segments.join('.')} is visible`);
      }
    }
    const { record } = await sp.revealRecord(stored, opts(schema.collection, docId));
    assert.deepEqual(record, answers, file);
  }
});

test('CMS records: answers under `answers` are protected using the schema, metadata untouched', async () => {
  const schema = { sections: [{ fields: [{ key: 'q1', type: 'nin' }, { key: 'q2', type: 'text' }, { key: 'bvnNumber', type: 'text' }] }] };
  const record = { formId: 'f', ticketId: 'FRM-1', answers: { q1: '12345678901', q2: 'hello', bvnNumber: '22233344455' } };
  const stored = await sp.protectRecord(record, opts('cms-compliance-submissions', 'c1', { schema }));
  assert.equal(stored.answers.q1, '*******8901');
  assert.equal(stored.answers.bvnNumber, '*******4455'); // key-name fallback for imported text fields
  assert.equal(stored.answers.q2, 'hello');
  assert.deepEqual(stored[sp.FIELD].paths, ['answers.q1', 'answers.bvnNumber']);
  assert.deepEqual((await sp.revealRecord(stored, opts('cms-compliance-submissions', 'c1'))).record, record);
});

test('nested directors, numbers kept as numbers, empty answers untouched', async () => {
  const record = {
    firstName: 'Ada', NIN: 12345678901, BVN: '', accountNumber: '  ',
    directors: [{ firstName: 'B', BVNNumber: '22211133344', idNumber: 'A1234567' }, { firstName: 'C', NINNumber: null }],
  };
  const stored = await sp.protectRecord(record, opts('Individual-kyc-form'));
  assert.equal(stored.NIN, '*******8901');
  assert.equal(stored.BVN, '');
  assert.equal(stored.accountNumber, '  ');
  assert.equal(stored.directors[0].BVNNumber, '*******3344');
  assert.equal(stored.directors[0].idNumber, '****4567');
  assert.equal(stored.directors[1].NINNumber, null);
  assert.deepEqual(stored[sp.FIELD].paths, ['NIN', 'directors[0].BVNNumber', 'directors[0].idNumber']);
  const back = (await sp.revealRecord(stored, opts('Individual-kyc-form'))).record;
  assert.deepEqual(back, record);
  assert.equal(typeof back.NIN, 'number');
});

test('server-owned fields are never treated as answers', async () => {
  const record = { NIN: '12345678901', identityCheck: { type: 'NIN', status: 'verified' }, ticketId: 'IKYC-1', claim: { accountNumber: 'x' } };
  const stored = await sp.protectRecord(record, opts('Individual-kyc-form'));
  assert.deepEqual(stored.claim, record.claim);
  assert.deepEqual(stored[sp.FIELD].paths, ['NIN']);
});

test('class instances (Firestore Timestamp / FieldValue sentinels) are kept by reference', async () => {
  class Sentinel {}
  const ts = new Sentinel();
  const record = { NIN: '12345678901', submittedAt: ts, nested: { at: ts } };
  const stored = await sp.protectRecord(record, opts('Individual-kyc-form'));
  assert.equal(stored.submittedAt, ts);
  assert.equal(stored.nested.at, ts);
});

test('a ciphertext moved to another record or collection does not decrypt', async () => {
  const stored = await sp.protectRecord({ NIN: '12345678901' }, opts('Individual-kyc-form', 'a'));
  const moved = await sp.revealRecord(stored, opts('Individual-kyc-form', 'b'));
  assert.equal(moved.unreadable, true);
  assert.equal(moved.record.NIN, '*******8901');
  assert.equal(moved.record.protectedAnswersUnreadable, true);
  assert.equal(moved.record[sp.FIELD], undefined);
  await assert.rejects(sp.revealRecord(stored, opts('individual-kyc', 'a', { strict: true })));
});

test('tampered ciphertext or wrong key is refused, never shown as plain', async () => {
  const stored = await sp.protectRecord({ NIN: '12345678901' }, opts('Individual-kyc-form'));
  const ct = Buffer.from(stored[sp.FIELD].ct, 'base64');
  ct[0] ^= 1;
  const tampered = { ...stored, [sp.FIELD]: { ...stored[sp.FIELD], ct: ct.toString('base64') } };
  assert.equal((await sp.revealRecord(tampered, opts('Individual-kyc-form'))).unreadable, true);
  const other = sp.createKeyService({ provider: 'local', encryptionKey: 'cd'.repeat(32) });
  assert.equal((await sp.revealRecord(stored, { collection: 'Individual-kyc-form', docId: 'doc1', keyService: other })).unreadable, true);
});

test('each write uses a fresh data key and IV; 96-bit IV; nothing to protect means no field', async () => {
  const a = await sp.protectRecord({ NIN: '12345678901' }, opts('Individual-kyc-form'));
  const b = await sp.protectRecord({ NIN: '12345678901' }, opts('Individual-kyc-form'));
  assert.notEqual(a[sp.FIELD].wrappedDek, b[sp.FIELD].wrappedDek);
  assert.notEqual(a[sp.FIELD].ct, b[sp.FIELD].ct);
  assert.equal(Buffer.from(a[sp.FIELD].iv, 'base64').length, 12);
  assert.equal(a[sp.FIELD].kek, sp.LOCAL_KEK_ID);
  assert.equal((await sp.protectRecord({ firstName: 'x' }, opts('Individual-kyc-form')))[sp.FIELD], undefined);
});

test('protecting an already protected record is refused', async () => {
  const stored = await sp.protectRecord({ NIN: '12345678901' }, opts('Individual-kyc-form'));
  await assert.rejects(sp.protectRecord(stored, opts('Individual-kyc-form')), /already protected/);
});

test('lists get masks: ciphertext stripped, and older plain records masked on the fly', async () => {
  const stored = await sp.protectRecord({ NIN: '12345678901', firstName: 'Ada' }, opts('Individual-kyc-form'));
  assert.deepEqual(sp.maskForList(stored, { collection: 'Individual-kyc-form' }), { NIN: '*******8901', firstName: 'Ada' });
  const plain = { NIN: '12345678901', cacNumber: 'RC123456', directors: [{ BVNNumber: '22211133344' }], firstName: 'Ada' };
  assert.deepEqual(sp.maskForList(plain, { collection: 'corporate-kyc' }), {
    NIN: '*******8901', cacNumber: '****3456', directors: [{ BVNNumber: '*******3344' }], firstName: 'Ada',
  });
  assert.equal(plain.NIN, '12345678901', 'input not modified');
});

test('Cloud KMS provider: DEK wrapped by KMS with associated data and CRC32C checks', async () => {
  const kmsKey = crypto.randomBytes(32);
  const keyName = 'projects/p/locations/global/keyRings/r/cryptoKeys/k';
  const calls = [];
  const fakeKms = {
    async encrypt(req) {
      calls.push(['encrypt', req.name]);
      assert.equal(req.plaintextCrc32c.value, sp.crc32c(req.plaintext));
      assert.equal(req.additionalAuthenticatedDataCrc32c.value, sp.crc32c(req.additionalAuthenticatedData));
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', kmsKey, iv);
      c.setAAD(req.additionalAuthenticatedData);
      const ciphertext = Buffer.concat([iv, c.update(req.plaintext), c.final(), c.getAuthTag()]);
      return [{ name: `${keyName}/cryptoKeyVersions/3`, ciphertext, ciphertextCrc32c: { value: sp.crc32c(ciphertext) },
        verifiedPlaintextCrc32c: true, verifiedAdditionalAuthenticatedDataCrc32c: true }];
    },
    async decrypt(req) {
      calls.push(['decrypt', req.name]);
      const b = Buffer.from(req.ciphertext);
      const d = crypto.createDecipheriv('aes-256-gcm', kmsKey, b.subarray(0, 12));
      d.setAAD(req.additionalAuthenticatedData);
      d.setAuthTag(b.subarray(b.length - 16));
      const plaintext = Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]);
      return [{ plaintext, plaintextCrc32c: { value: sp.crc32c(plaintext) } }];
    },
  };
  const kms = sp.createKeyService({ provider: 'gcp-kms', kmsKeyName: keyName, kmsClient: fakeKms, encryptionKey: KEY });
  const stored = await sp.protectRecord({ BVN: '22211133344' }, { collection: 'individual-nfiu-form', docId: 'k1', keyService: kms });
  assert.equal(stored[sp.FIELD].kek, `${keyName}/cryptoKeyVersions/3`);
  assert.deepEqual((await sp.revealRecord(stored, { collection: 'individual-nfiu-form', docId: 'k1', keyService: kms })).record, { BVN: '22211133344' });
  assert.deepEqual(calls.map((c) => c[0]), ['encrypt', 'decrypt', 'decrypt']); // the second decrypt is the read
  assert.ok(calls.every(([, name]) => name === keyName), 'decrypt names the CryptoKey, not a version');

  // Records written with the local key before the switch to KMS stay readable.
  const old = await sp.protectRecord({ NIN: '12345678901' }, opts('individual-nfiu-form', 'k2'));
  assert.equal((await sp.revealRecord(old, { collection: 'individual-nfiu-form', docId: 'k2', keyService: kms })).record.NIN, '12345678901');
});

test('Cloud KMS provider refuses a response that fails the integrity check', async () => {
  const bad = { async encrypt() { return [{ name: 'projects/x/cryptoKeyVersions/1', ciphertext: Buffer.from('x'), ciphertextCrc32c: { value: 1 }, verifiedPlaintextCrc32c: true, verifiedAdditionalAuthenticatedDataCrc32c: true }]; } };
  const kms = sp.createKeyService({ provider: 'gcp-kms', kmsKeyName: 'projects/x', kmsClient: bad });
  await assert.rejects(sp.protectRecord({ NIN: '12345678901' }, { collection: 'c', docId: 'd', keyService: kms }), /integrity/);
});

test('configuration errors fail at start-up', () => {
  assert.throws(() => sp.createKeyService({ provider: 'local', encryptionKey: 'short' }), /64 hex/);
  assert.throws(() => sp.createKeyService({ provider: 'gcp-kms' }), /SUBMISSION_KMS_KEY/);
  assert.throws(() => sp.createKeyService({ provider: 'vault' }), /Unknown/);
  assert.equal(sp.protectionEnabled({}), true);
  assert.equal(sp.protectionEnabled({ PROTECT_SUBMISSIONS: 'off' }), false);
});

test('crc32c matches the published check value', () => {
  assert.equal(sp.crc32c(Buffer.from('123456789')), 0xe3069283);
});

test('updateFor writes only the changed top-level keys', async () => {
  const stored = { NIN: '12345678901', firstName: 'Ada', directors: [{ BVNNumber: '22211133344' }], submittedAt: { t: 1 } };
  const next = await sp.protectRecord(stored, opts('Individual-kyc-form'));
  const update = sp.updateFor(stored, next, 'DELETE');
  assert.deepEqual(Object.keys(update).sort(), ['NIN', 'directors', sp.FIELD].sort());
  assert.deepEqual(sp.updateFor(next, { ...stored }, 'DELETE')[sp.FIELD], 'DELETE');
});
