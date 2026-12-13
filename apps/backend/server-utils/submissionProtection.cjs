'use strict';

/**
 * Encryption at rest for identity and bank numbers on submitted forms (plan:
 * apps/backend/docs/SUBMISSION_FIELD_ENCRYPTION_PLAN.md).
 *
 * Envelope encryption, as OWASP and Google Cloud KMS recommend:
 *   - every record write gets a fresh random 256-bit data key (DEK);
 *   - the protected answers are encrypted together with AES-256-GCM under that DEK, with a 96-bit
 *     random IV and associated data naming the collection and document, so a ciphertext copied to
 *     another record does not decrypt;
 *   - the DEK is wrapped by a key-encryption key (KEK): Google Cloud KMS in production, or a local
 *     KEK derived from ENCRYPTION_KEY (HKDF, its own label) for emulators, tests and development.
 *
 * Stored shape: each protected answer stays at its key as a mask that shows the last four
 * characters, and the real values live in one field:
 *   protectedAnswers: { v: 2, alg: 'A256GCM', kek, wrappedDek, iv, ct, paths, at }
 * `paths` holds key paths only, never values. Answers keep their keys and types: the ciphertext is
 * a JSON list of [path, value] pairs, so numbers come back as numbers and strings as strings.
 *
 * Nothing here logs a value. No call writes a verification-audit-logs document (the read routes
 * write one audit entry per record opened instead).
 */

const crypto = require('node:crypto');

const FORMAT_VERSION = 2;
const ALG = 'A256GCM';
const FIELD = 'protectedAnswers';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DEK_BYTES = 32;
const LOCAL_KEK_ID = 'local:v1';
const LOCAL_KEK_INFO = 'nem-forms/submission-answers/kek/v1';

// ---------------------------------------------------------------------------------------------
// Which answers are identity or bank numbers
// ---------------------------------------------------------------------------------------------

const norm = (key) => String(key).replace(/[^a-z0-9]/gi, '').toLowerCase();

/**
 * Key-name rules, on the key with punctuation removed and lower-cased. They cover every key the
 * legacy forms and the form-engine seeds use (NIN, NINNumber, nin, directorBvn1, taxIDNo,
 * taxidentificationNumber, idNumber2, intPassNo, accountNumber2, domAccountNumber2, cacNumber, ...),
 * including the numbered keys older records carry.
 */
const KEY_RULES = [
  /^(director)?(nin|bvn)(number)?\d*$/, // NIN, BVN
  /^taxid(entification)?(no|number)?\d*$/, // tax ID (TIN)
  /^vatregistrationnumber\d*$/, // VAT registration
  /^(id|identification|identity|nationalid|nationalidentity)(no|number)\d*$/, // ID document number
  /^nationalid$/,
  /^(int|international)?pass(port)?(no|number)\d*$/, // passport number
  /^driverslicen[cs]e(no|number)\d*$/,
  /^votersc(a)?rd(no|number)\d*$/,
  /accountnumber\d*$/, // any bank account number
  /^(cac|rc|incorporation|companyregistration)(no|number)\d*$/, // company registration
];

/** `registrationNumber` is an RC number on Brokers CDD but a vehicle plate on claims forms. */
const REGISTRATION_NUMBER_COLLECTIONS = new Set(['brokers-kyc']);

function isSensitiveKey(key, collection) {
  const k = norm(key);
  if (!k) return false;
  if (/^registration(no|number)\d*$/.test(k)) return REGISTRATION_NUMBER_COLLECTIONS.has(collection);
  return KEY_RULES.some((rule) => rule.test(k));
}

/** CMS field types that hold identity or bank numbers. */
const SENSITIVE_FIELD_TYPES = new Set(['nin', 'bvn', 'cac', 'tin', 'accountNumber']);

/** Record keys that are the server's own and never hold customer answers. */
const SYSTEM_KEYS = new Set([
  FIELD, 'identityCheck', 'claim', 'evidenceFiles', 'decision', 'decisionHistory', 'reviewReasons',
  'ticketId', 'formType', 'formId', 'formTitle', 'cmsRevision', 'category', 'status',
  'submittedBy', 'submittedByUid', 'userUid', 'timestamp', 'createdAt', 'submittedAt', 'updatedAt',
  'idempotencyKeyHash', 'guestEmail', 'guestName',
]);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/** A value worth protecting: a non-empty string or a finite number. */
const isProtectableValue = (v) => (typeof v === 'string' && v.trim() !== '') || (typeof v === 'number' && Number.isFinite(v));

/**
 * Paths of the CMS schema fields whose type marks an identity or bank number, in
 * the form "key" or "group[].key" (formCmsPolicy.fieldTypes notation).
 */
function schemaSensitivePaths(schema) {
  const out = new Set();
  const walk = (fields, prefix) => {
    for (const f of fields || []) {
      if (!f || typeof f.key !== 'string') continue;
      // By type only: `verification` says what a field is checked against, not what it holds
      // (company name and incorporation date carry verification: 'cac').
      if (SENSITIVE_FIELD_TYPES.has(f.type)) out.add(prefix + f.key);
      if (Array.isArray(f.children)) walk(f.children, `${prefix}${f.key}[].`);
    }
  };
  for (const s of (schema && schema.sections) || []) walk(s.fields, '');
  return out;
}

/**
 * Every protected answer in `answers`, as { segments, value }. Segments are keys and array indexes,
 * e.g. ['directors', 0, 'BVNNumber']. Walks nested objects and arrays (directors and other
 * repeating groups).
 */
function findSensitive(answers, { collection, schemaPaths, topLevelSkip } = {}) {
  const found = [];
  const walk = (node, segments, schemaPrefix) => {
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, [...segments, i], `${schemaPrefix}[]`));
      return;
    }
    if (!isPlainObject(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (segments.length === 0 && topLevelSkip && topLevelSkip.has(key)) continue;
      const here = [...segments, key];
      const schemaPath = schemaPrefix ? `${schemaPrefix}.${key}` : key;
      const sensitive = isSensitiveKey(key, collection) || (schemaPaths && schemaPaths.has(schemaPath));
      if (sensitive && isProtectableValue(value)) {
        found.push({ segments: here, value });
      } else if (value !== null && typeof value === 'object') {
        walk(value, here, schemaPath);
      }
    }
  };
  walk(answers, [], '');
  return found;
}

const pathText = (segments) => segments.reduce(
  (text, s) => (typeof s === 'number' ? `${text}[${s}]` : text ? `${text}.${s}` : s), '');

// ---------------------------------------------------------------------------------------------
// Masks
// ---------------------------------------------------------------------------------------------

/** Last four characters visible, the rest as '*': "12345678901" -> "*******8901". */
function maskValue(value) {
  const text = String(value);
  if (text.length <= 4) return '*'.repeat(text.length);
  return '*'.repeat(text.length - 4) + text.slice(-4);
}

/**
 * Copies plain objects and arrays; anything else (Firestore Timestamp, FieldValue sentinels, Date)
 * is kept by reference, so a protected record can still be written as it was given.
 */
function clone(v) {
  if (Array.isArray(v)) return v.map(clone);
  if (isPlainObject(v)) {
    const out = {};
    for (const [k, item] of Object.entries(v)) out[k] = clone(item);
    return out;
  }
  return v;
}

function setAt(root, segments, value) {
  let node = root;
  for (let i = 0; i < segments.length - 1; i++) {
    node = node == null ? undefined : node[segments[i]];
  }
  if (node == null || typeof node !== 'object') throw new Error('Protected answer path no longer exists');
  node[segments[segments.length - 1]] = value;
}

// ---------------------------------------------------------------------------------------------
// Key providers
// ---------------------------------------------------------------------------------------------

/** CRC32C (Castagnoli), for the integrity checks Cloud KMS recommends on every call. */
const CRC32C_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32c(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC32C_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
const crcValue = (v) => (v && typeof v === 'object' && 'value' in v ? Number(v.value) : Number(v));

function localKek(encryptionKeyHex) {
  const ikm = Buffer.from(String(encryptionKeyHex || ''), 'hex');
  if (ikm.length !== 32) throw new Error('ENCRYPTION_KEY must be 64 hex characters to derive the local key-encryption key');
  return Buffer.from(crypto.hkdfSync('sha256', ikm, Buffer.alloc(0), LOCAL_KEK_INFO, 32));
}

function gcmSeal(key, plaintext, aad) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return { iv, ct };
}

function gcmOpen(key, iv, ctWithTag, aad) {
  if (iv.length !== IV_BYTES || ctWithTag.length < TAG_BYTES) throw new Error('Malformed ciphertext');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(aad);
  decipher.setAuthTag(ctWithTag.subarray(ctWithTag.length - TAG_BYTES));
  return Buffer.concat([decipher.update(ctWithTag.subarray(0, ctWithTag.length - TAG_BYTES)), decipher.final()]);
}

/**
 * The key-encryption key service.
 *   provider 'local'   : KEK derived from ENCRYPTION_KEY. Emulators, tests, development, and the
 *                        switch-over period until a Cloud KMS key is configured.
 *   provider 'gcp-kms' : the DEK is wrapped and unwrapped by Google Cloud KMS; the KEK never
 *                        leaves KMS. Needs SUBMISSION_KMS_KEY (the CryptoKey resource name).
 * Records remember which KEK wrapped them (`kek`), so records wrapped locally stay readable after
 * the switch to KMS (while ENCRYPTION_KEY is set) until they are re-wrapped.
 */
function createKeyService({
  provider = 'local',
  encryptionKey = process.env.ENCRYPTION_KEY,
  kmsKeyName = process.env.SUBMISSION_KMS_KEY,
  kmsClient = null,
  createKmsClient = defaultKmsClient,
} = {}) {
  if (!['local', 'gcp-kms'].includes(provider)) throw new Error(`Unknown SUBMISSION_KEK_PROVIDER "${provider}"`);
  let kms = kmsClient;
  const kmsNow = () => {
    if (!kms) kms = createKmsClient();
    return kms;
  };
  let local = null;
  const localKey = () => {
    if (!local) local = localKek(encryptionKey);
    return local;
  };
  if (provider === 'gcp-kms' && !kmsKeyName) throw new Error('SUBMISSION_KMS_KEY must name the Cloud KMS key when SUBMISSION_KEK_PROVIDER=gcp-kms');
  if (provider === 'local') localKey(); // fail at start-up, not at the first submission

  async function wrap(dek, aad) {
    if (provider === 'local') {
      const { iv, ct } = gcmSeal(localKey(), dek, aad);
      return { kek: LOCAL_KEK_ID, wrappedDek: Buffer.concat([iv, ct]) };
    }
    const [result] = await kmsNow().encrypt({
      name: kmsKeyName,
      plaintext: dek,
      plaintextCrc32c: { value: crc32c(dek) },
      additionalAuthenticatedData: aad,
      additionalAuthenticatedDataCrc32c: { value: crc32c(aad) },
    });
    const wrapped = Buffer.from(result.ciphertext);
    if (!result.verifiedPlaintextCrc32c || !result.verifiedAdditionalAuthenticatedDataCrc32c
      || crcValue(result.ciphertextCrc32c) !== crc32c(wrapped)) {
      throw new Error('Cloud KMS encrypt: integrity check failed');
    }
    return { kek: result.name || kmsKeyName, wrappedDek: wrapped };
  }

  async function unwrap(kekId, wrappedDek, aad) {
    if (kekId === LOCAL_KEK_ID) {
      return gcmOpen(localKey(), wrappedDek.subarray(0, IV_BYTES), wrappedDek.subarray(IV_BYTES), aad);
    }
    if (typeof kekId !== 'string' || !kekId.startsWith('projects/')) throw new Error('Unknown key-encryption key');
    // Decrypt names the CryptoKey; KMS finds the version from the ciphertext.
    const keyName = kekId.replace(/\/cryptoKeyVersions\/[^/]+$/, '');
    const [result] = await kmsNow().decrypt({
      name: keyName,
      ciphertext: wrappedDek,
      ciphertextCrc32c: { value: crc32c(wrappedDek) },
      additionalAuthenticatedData: aad,
      additionalAuthenticatedDataCrc32c: { value: crc32c(aad) },
    });
    const dek = Buffer.from(result.plaintext);
    if (crcValue(result.plaintextCrc32c) !== crc32c(dek)) throw new Error('Cloud KMS decrypt: integrity check failed');
    return dek;
  }

  return { provider, wrap, unwrap };
}

/** Cloud KMS client with the same service account as the Firebase Admin SDK (server.js). */
function defaultKmsClient() {
  // Loaded lazily: only deployments that use Cloud KMS need the client.
  // eslint-disable-next-line global-require
  const { KeyManagementServiceClient } = require('@google-cloud/kms');
  const email = process.env.CLIENT_EMAIL;
  const key = process.env.PRIVATE_KEY;
  return email && key
    ? new KeyManagementServiceClient({ credentials: { client_email: email, private_key: key.replace(/\\n/g, '\n') }, projectId: process.env.PROJECT_ID })
    : new KeyManagementServiceClient();
}

/** The key service the server uses, from SUBMISSION_KEK_PROVIDER (default 'local'). */
function keyServiceFromEnv(env = process.env) {
  return createKeyService({
    provider: env.SUBMISSION_KEK_PROVIDER || 'local',
    encryptionKey: env.ENCRYPTION_KEY,
    kmsKeyName: env.SUBMISSION_KMS_KEY,
  });
}

// ---------------------------------------------------------------------------------------------
// Protect / reveal
// ---------------------------------------------------------------------------------------------

const aadFor = (collection, docId) => {
  if (!collection || !docId) throw new Error('Collection and document id are required to protect answers');
  return Buffer.from(`nem-forms/submission-answers/v${FORMAT_VERSION}|${collection}|${docId}`, 'utf8');
};

const isCms = (collection) => typeof collection === 'string' && collection.startsWith('cms-') && collection.endsWith('-submissions');

/** Where the answers sit: `answers` on CMS records, the record itself on legacy ones. */
function answersOf(record, collection) {
  if (isCms(collection)) return { container: record.answers, prefix: ['answers'], skip: null };
  return { container: record, prefix: [], skip: SYSTEM_KEYS };
}

const isProtected = (record) => Boolean(record && isPlainObject(record[FIELD]) && record[FIELD].v === FORMAT_VERSION);

function sensitiveEntries(record, collection, schema) {
  const { container, prefix, skip } = answersOf(record, collection);
  if (!isPlainObject(container)) return [];
  const schemaPaths = schema ? schemaSensitivePaths(schema) : null;
  return findSensitive(container, { collection, schemaPaths, topLevelSkip: skip })
    .map(({ segments, value }) => ({ segments: [...prefix, ...segments], value }));
}

/**
 * Returns a copy of `record` with every identity and bank number replaced by its mask and the real
 * values encrypted in `protectedAnswers`. Before returning it decrypts its own output and checks
 * it gives back exactly the input; if not it throws and nothing should be written.
 * A record with nothing to protect comes back unchanged (no protectedAnswers field).
 */
async function protectRecord(record, { collection, docId, schema, keyService, now = new Date() }) {
  if (!isPlainObject(record)) throw new Error('Record must be an object');
  if (record[FIELD] !== undefined) throw new Error('Record is already protected; reveal it before protecting it again');
  const entries = sensitiveEntries(record, collection, schema);
  if (entries.length === 0) return clone(record);

  const aad = aadFor(collection, docId);
  const dek = crypto.randomBytes(DEK_BYTES);
  try {
    const plaintext = Buffer.from(JSON.stringify(entries.map((e) => [e.segments, e.value])), 'utf8');
    const { iv, ct } = gcmSeal(dek, plaintext, aad);
    const { kek, wrappedDek } = await keyService.wrap(dek, aad);
    const out = clone(record);
    for (const e of entries) setAt(out, e.segments, maskValue(e.value));
    out[FIELD] = {
      v: FORMAT_VERSION,
      alg: ALG,
      kek,
      wrappedDek: wrappedDek.toString('base64'),
      iv: iv.toString('base64'),
      ct: ct.toString('base64'),
      paths: entries.map((e) => pathText(e.segments)),
      at: now.toISOString(),
    };

    // No answer may be lost: the stored form must decrypt back to exactly what was submitted.
    const back = await revealRecord(out, { collection, docId, keyService, strict: true });
    if (!deepEqual(back.record, record)) throw new Error('Round-trip check failed; answers were not protected');
    return out;
  } finally {
    dek.fill(0);
  }
}

/**
 * Returns { record, revealed, unreadable }: the record with the real values put back and
 * `protectedAnswers` removed. Records without protectedAnswers come back as they are. If the
 * values cannot be decrypted, the masks stay, `protectedAnswersUnreadable: true` is set, and the
 * error is logged with the document id only (strict: true throws instead).
 */
async function revealRecord(record, { collection, docId, keyService, strict = false }) {
  if (!isProtected(record)) {
    return { record: record && isPlainObject(record) ? stripField(record) : record, revealed: 0, unreadable: false };
  }
  const p = record[FIELD];
  let dek;
  try {
    if (p.alg !== ALG) throw new Error('Unsupported algorithm');
    const aad = aadFor(collection, docId);
    dek = await keyService.unwrap(p.kek, Buffer.from(p.wrappedDek, 'base64'), aad);
    const plaintext = gcmOpen(dek, Buffer.from(p.iv, 'base64'), Buffer.from(p.ct, 'base64'), aad);
    const entries = JSON.parse(plaintext.toString('utf8'));
    const out = stripField(record);
    for (const [segments, value] of entries) setAt(out, segments, value);
    return { record: out, revealed: entries.length, unreadable: false };
  } catch (error) {
    if (strict) throw error;
    console.error(`Protected answers could not be decrypted (${collection}/${docId}): ${error.message}`);
    return { record: { ...stripField(record), protectedAnswersUnreadable: true }, revealed: 0, unreadable: true };
  } finally {
    if (dek) dek.fill(0);
  }
}

function stripField(record) {
  const out = clone(record);
  delete out[FIELD];
  return out;
}

/**
 * For lists and tables: no decryption. Protected records lose the ciphertext; records written
 * before protection (until the migration has run) get the same masks computed on the fly, so a
 * list never carries a full identity or bank number either way.
 */
function maskForList(record, { collection } = {}) {
  if (!isPlainObject(record)) return record;
  if (isProtected(record)) return stripField(record);
  const out = stripField(record);
  for (const e of sensitiveEntries(out, collection, null)) setAt(out, e.segments, maskValue(e.value));
  return out;
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}

/**
 * The Firestore update that turns `stored` into `next`: only the top-level keys that changed (an
 * edited answer, new masks, the envelope), and a delete for an envelope that went away. Writing
 * only these keys leaves Timestamps and everything else on the document exactly as it was.
 */
function updateFor(stored, next, deleteSentinel) {
  const update = {};
  for (const key of Object.keys(next)) {
    if (!deepEqual(next[key], stored[key])) update[key] = next[key];
  }
  if (FIELD in stored && !(FIELD in next)) update[FIELD] = deleteSentinel;
  return update;
}

/** Whether protection of new submissions is on (PROTECT_SUBMISSIONS=off turns it off). */
const protectionEnabled = (env = process.env) => String(env.PROTECT_SUBMISSIONS || 'on').toLowerCase() !== 'off';

module.exports = {
  FIELD,
  FORMAT_VERSION,
  LOCAL_KEK_ID,
  SENSITIVE_FIELD_TYPES,
  isSensitiveKey,
  schemaSensitivePaths,
  sensitiveEntries,
  maskValue,
  createKeyService,
  keyServiceFromEnv,
  protectRecord,
  revealRecord,
  maskForList,
  isProtected,
  protectionEnabled,
  crc32c,
  deepEqual,
  updateFor,
};
