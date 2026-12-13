'use strict';

/**
 * "Request more information": the rules, kept free of Express and Firestore so they can be tested.
 * The routes are in src/routes/infoRequests.cjs.
 *
 * A staff member who may open a submission asks the person who sent it to correct or complete some
 * of the form's own questions and/or answer new ones ("custom" items), with a message. The person
 * gets an email with a link that carries an unguessable token (only its SHA-256 is stored), works
 * for one submission, once, and expires after EXPIRY_DAYS. Their answers are checked with the
 * form's own rules (the same engine the form uses), written back to the submission, and the value
 * each changed question had before is kept on the request, so nothing is lost.
 *
 * Request document (collection `info-requests`, server-only in firestore.rules):
 *   collection, submissionId, formTitle, reference, recipientEmail, recipientName, message,
 *   items: [{ key, label, kind: 'field' | 'custom', type, required, section, field }],
 *   status: 'waiting' | 'answered' | 'cancelled'   (an expired request stays 'waiting'; see stateOf)
 *   tokenHash, expiresAt (ms), createdAt (ms), createdBy: { uid, name, email, role },
 *   reminders: [{ at, byUid, byName }], emailSent, uploads: [{ fileId, key, name, size, type, path }],
 *   answeredAt, answers: [{ key, label, kind, type, before, after, changed, files }],
 *   cancelledAt, cancelledBy, cancelReason
 */

const crypto = require('node:crypto');
const { renderEmail, formatWatDate } = require('./emailLayout.cjs');

const COLLECTION = 'info-requests';
const EXPIRY_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ITEMS = 20;
const MAX_UPLOADS = 30;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MESSAGE_MIN = 10;
const MESSAGE_MAX = 2000;
const LABEL_MIN = 2;
const LABEL_MAX = 120;
const UPLOAD_ROOT = 'info-requests';

/** Custom item types staff can choose, and the form field type each becomes. */
const CUSTOM_TYPES = Object.freeze({
  text: { type: 'text', label: 'Short answer', validation: { maxLength: 500 } },
  longtext: { type: 'textarea', label: 'Long answer', validation: { maxLength: 4000 } },
  date: { type: 'date', label: 'Date', validation: {} },
  number: { type: 'number', label: 'Number', validation: {} },
  file: { type: 'file', label: 'File upload', validation: { accept: ['.pdf', '.jpg', '.jpeg', '.png'], maxSizeMB: 10 } },
});

/**
 * Question types that cannot be asked for again on their own: layout text, signatures, passwords,
 * lists of rows, and identity numbers (those are stored encrypted and checked through the identity
 * link, never typed into a record in plain text).
 */
const NOT_REQUESTABLE = new Set(['static', 'signature', 'password', 'repeater', 'table', 'nin', 'bvn']);

const FILE_TYPES = new Set(['file', 'files']);
const isFileType = (type) => FILE_TYPES.has(type);

/** File extension in a form's `accept` list -> the checked content type (fileSignature.cjs). */
const MIME_BY_EXTENSION = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const DEFAULT_ACCEPT = ['application/pdf', 'image/jpeg', 'image/png'];

// ---------------------------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------------------------

/** 32 random bytes, URL-safe: 43 characters. Only its hash is stored. */
function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** Whether a string can be a token at all (refused before any lookup). */
function isTokenShaped(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}

function expiryFrom(now = Date.now(), days = EXPIRY_DAYS) {
  return now + days * DAY_MS;
}

/**
 * What a request is now: 'waiting', 'expired' (still waiting but past its date), 'answered' or
 * 'cancelled'.
 */
function stateOf(request, now = Date.now()) {
  if (!request) return 'missing';
  if (request.status === 'answered' || request.status === 'cancelled') return request.status;
  return Number(request.expiresAt) <= now ? 'expired' : 'waiting';
}

/** The public reason a link does not open, by state. */
const CLOSED_REASONS = {
  missing: { status: 404, reason: 'not-found', message: 'This link is not valid. It may have been replaced by a newer one: check your email for the latest message from NEM Insurance.' },
  expired: { status: 410, reason: 'expired', message: 'This link has expired. Contact NEM Insurance and ask them to send a new one.' },
  answered: { status: 410, reason: 'used', message: 'This information has already been sent. Thank you, there is nothing more to do.' },
  cancelled: { status: 410, reason: 'cancelled', message: 'NEM Insurance no longer needs this information. There is nothing more to do.' },
};

// ---------------------------------------------------------------------------------------------
// The form's questions
// ---------------------------------------------------------------------------------------------

const BUNDLED = require('../src/lib/formSchemas.generated.json');

/** Older collection names some records still live under. */
const COLLECTION_ALIASES = { 'agents-kyc': 'agentsCDD', 'partners-kyc': 'partnersCDD' };

/**
 * The bundled schema for a submission in an older (non-CMS) collection. Two forms share
 * `corporate-kyc` and `partnersCDD`; the record's formType says which (the NAICOM ones say so).
 */
function bundledSchemaFor(collection, record = {}, schemas = BUNDLED) {
  const target = COLLECTION_ALIASES[collection] || collection;
  const matches = Object.values(schemas).filter((s) => s.collection === target);
  if (!matches.length) return null;
  if (matches.length === 1) return matches[0];
  const naicom = /naicom/i.test(String(record.formType || ''));
  return matches.find((s) => /naicom/i.test(s.id) === naicom) || matches[0];
}

/** The questions staff may ask for again, in form order: [{ key, label, type, section, field }]. */
function requestableFields(schema) {
  if (!schema || !Array.isArray(schema.sections)) return [];
  const out = [];
  const seen = new Set();
  for (const section of schema.sections) {
    for (const field of section.fields || []) {
      if (!field || !field.key || seen.has(field.key)) continue;
      if (NOT_REQUESTABLE.has(field.type) || /\{n\}$/.test(field.key)) continue;
      seen.add(field.key);
      out.push({ key: field.key, label: String(field.label || field.key).replace(/\s*\*$/, ''), type: field.type, section: section.title || '', field });
    }
  }
  return out;
}

/** Where a question's answer lives on the record: top level, or under `answers` for Form CMS records. */
function readAnswer(record, key, cms) {
  if (!record) return undefined;
  return cms ? (record.answers || {})[key] : record[key];
}

function answerPath(key, cms) {
  return cms ? `answers.${key}` : key;
}

// ---------------------------------------------------------------------------------------------
// Building a request
// ---------------------------------------------------------------------------------------------

const clean = (value) => String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim();

function checkMessage(message) {
  const text = String(message === null || message === undefined ? '' : message).replace(/\r\n/g, '\n').trim();
  if (text.length < MESSAGE_MIN) return { ok: false, error: `Write a message to the customer of at least ${MESSAGE_MIN} characters.` };
  if (text.length > MESSAGE_MAX) return { ok: false, error: `Keep the message under ${MESSAGE_MAX} characters.` };
  return { ok: true, message: text };
}

/** The form field a custom item becomes. */
function customField(key, label, typeName, required) {
  const spec = CUSTOM_TYPES[typeName];
  return { key, label, type: spec.type, required: Boolean(required), validation: { ...spec.validation } };
}

/**
 * Checks what staff asked for and returns the items to store.
 * `picked`: question keys of the form; `custom`: [{ label, type, required }].
 */
function buildItems({ fields, picked, custom }) {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const keys = Array.isArray(picked) ? picked.map(String) : [];
  const extras = Array.isArray(custom) ? custom : [];
  if (picked !== undefined && !Array.isArray(picked)) return { ok: false, error: 'Questions must be a list.' };
  if (custom !== undefined && !Array.isArray(custom)) return { ok: false, error: 'New questions must be a list.' };
  if (keys.length + extras.length === 0) return { ok: false, error: 'Choose at least one question, or add one of your own.' };
  if (keys.length + extras.length > MAX_ITEMS) return { ok: false, error: `Ask for at most ${MAX_ITEMS} things at once.` };
  if (new Set(keys).size !== keys.length) return { ok: false, error: 'A question is listed twice.' };

  const items = [];
  for (const key of keys) {
    const f = byKey.get(key);
    if (!f) return { ok: false, error: `"${key}" is not a question on this form that can be asked for again.` };
    // Asked for again, the question must be answered (the current answer is filled in, so keeping
    // it counts). Its show/require conditions refer to other questions, so they are dropped.
    // Only what the question needs to be drawn and checked: the bundled schemas' help text is
    // internal notes from the migration, and identity look-ups do not run on this page.
    // The form's label may say "(Optional)"; asked for here, it is not, so that note is dropped.
    const label = String(f.label).replace(/\s*\(optional\)\s*$/i, '') || f.label;
    const field = { key, label, type: f.type, required: true };
    for (const prop of ['options', 'validation', 'placeholder', 'minItems', 'maxItems']) {
      if (f.field[prop] !== undefined) field[prop] = f.field[prop];
    }
    items.push({ key, label, kind: 'field', type: f.type, required: true, section: f.section, field });
  }
  const labels = new Set();
  for (let index = 0; index < extras.length; index++) {
    const entry = extras[index] || {};
    const label = clean(entry.label);
    const typeName = String(entry.type || '');
    if (label.length < LABEL_MIN || label.length > LABEL_MAX) return { ok: false, error: `Give each new question a name of ${LABEL_MIN} to ${LABEL_MAX} characters.` };
    if (!Object.prototype.hasOwnProperty.call(CUSTOM_TYPES, typeName)) return { ok: false, error: `Choose a type for "${label}": ${Object.keys(CUSTOM_TYPES).join(', ')}.` };
    if (labels.has(label.toLowerCase())) return { ok: false, error: `"${label}" is listed twice.` };
    labels.add(label.toLowerCase());
    const key = `custom_${index + 1}`;
    const required = entry.required !== false;
    items.push({ key, label, kind: 'custom', type: CUSTOM_TYPES[typeName].type, customType: typeName, required, section: '', field: customField(key, label, typeName, required) });
  }
  return { ok: true, items };
}

// ---------------------------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------------------------

const isBlank = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** Date answers are kept as YYYY-MM-DD; Firestore timestamps and dd/mm/yyyy text are turned into that. */
function toDayString(value) {
  if (isBlank(value)) return value;
  let d = null;
  if (value && typeof value.toDate === 'function') d = value.toDate();
  else if (value instanceof Date) d = value;
  else if (value && typeof value === 'object' && typeof value._seconds === 'number') d = new Date(value._seconds * 1000);
  else if (typeof value === 'string') {
    const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const dmy = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    return value;
  }
  if (!d || Number.isNaN(d.getTime())) return value;
  const lagos = new Date(d.getTime() + 60 * 60 * 1000);
  return lagos.toISOString().slice(0, 10);
}

/** A stored file reference, as far as the response page may see it: its name only. */
function fileNameOf(value) {
  if (!value) return null;
  const raw = typeof value === 'string' ? value : value.name || value.url || '';
  const last = String(raw).split('?')[0].split('/').pop() || 'Current file';
  return decodeURIComponent(last).replace(/^\d{10,}_/, '').slice(0, 120) || 'Current file';
}

/** The current answer, made safe to show on the public page and to prefill the question. */
function prefillValue(item, record, cms) {
  if (item.kind !== 'field') return isFileType(item.type) ? [] : null;
  const value = readAnswer(record, item.key, cms);
  if (isFileType(item.type)) {
    const list = Array.isArray(value) ? value : value ? [value] : [];
    return list.map((v) => ({ name: fileNameOf(v), current: true }));
  }
  if (item.type === 'date') return toDayString(value) ?? null;
  if (value && typeof value === 'object' && !Array.isArray(value)) return null;
  return value === undefined ? null : value;
}

/** What the response page is sent: the message and the asked-for items, nothing else of the record. */
function publicView(request, record, cms, now = Date.now()) {
  return {
    formTitle: request.formTitle,
    reference: request.reference || null,
    message: request.message,
    expiresAt: request.expiresAt,
    state: stateOf(request, now),
    items: request.items.map((item) => ({
      key: item.key,
      label: item.label,
      kind: item.kind,
      type: item.type,
      required: item.required,
      field: item.field,
      current: prefillValue(item, record, cms),
    })),
  };
}

function sameValue(a, b) {
  const norm = (v) => (v === undefined || v === '' ? null : v);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/**
 * Checks the person's answers and works out what to write.
 *
 * `answers`: { [itemKey]: value } for questions; for uploads { files: [fileId, ...] }, or null /
 * missing to keep the current file. `uploads`: what was uploaded to this request.
 * `validate(schema, answers)`: the form engine's validate (the same rules as the form).
 *
 * Returns { ok: false, errors: [{ key, message }] } or { ok: true, updates, entries } where
 * `updates` are record paths to write and `entries` the history (before and after for each item).
 */
function checkAnswers({ items, answers, uploads = [], record, cms, validate, now = new Date(), bucketName = 'bucket' }) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    return { ok: false, errors: [{ key: null, message: 'Answers must be an object.' }] };
  }
  const known = new Set(items.map((i) => i.key));
  const stray = Object.keys(answers).filter((k) => !known.has(k));
  if (stray.length) return { ok: false, errors: stray.map((key) => ({ key, message: 'This was not asked for.' })) };

  const errors = [];
  const values = {};
  const fields = [];
  for (const item of items) {
    if (isFileType(item.type)) continue;
    let value = answers[item.key];
    if (value === undefined && item.kind === 'field') value = prefillValue(item, record, cms);
    if (typeof value === 'string') value = value.trim();
    if (value !== undefined && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      errors.push({ key: item.key, message: 'This answer is not in a form we can store.' });
      continue;
    }
    if (typeof value === 'string' && value.length > 10000) {
      errors.push({ key: item.key, message: 'This answer is too long.' });
      continue;
    }
    values[item.key] = value;
    fields.push(item.field);
  }
  if (fields.length && typeof validate === 'function') {
    const schema = { id: 'info-request', title: 'Information request', sections: [{ id: 'requested', title: '', fields }] };
    for (const e of validate(schema, values, { now })) errors.push({ key: e.key, message: e.message });
  }

  const updates = {};
  const entries = [];
  for (const item of items) {
    const before = item.kind === 'field' ? readAnswer(record, item.key, cms) : null;
    if (isFileType(item.type)) {
      const given = answers[item.key];
      const ids = given && Array.isArray(given.files) ? given.files.map(String) : [];
      if (given !== undefined && given !== null && !(given && Array.isArray(given.files))) {
        errors.push({ key: item.key, message: 'Choose a file to upload.' });
        continue;
      }
      const picked = ids.map((id) => uploads.find((u) => u.fileId === id && u.key === item.key));
      if (picked.some((u) => !u)) {
        errors.push({ key: item.key, message: 'One of the files was not uploaded here. Upload it again.' });
        continue;
      }
      if (item.type === 'file' && picked.length > 1) {
        errors.push({ key: item.key, message: 'Choose one file.' });
        continue;
      }
      const hasCurrent = item.kind === 'field' && !isBlank(before);
      if (item.required && !picked.length && !hasCurrent) {
        errors.push({ key: item.key, message: `Add ${item.label.toLowerCase()}` });
        continue;
      }
      const files = picked.map((u) => ({ fileId: u.fileId, name: u.name, size: u.size, type: u.type, path: u.path }));
      const changed = files.length > 0;
      if (changed && item.kind === 'field') {
        updates[answerPath(item.key, cms)] = storedFileValue(item, before, files, cms, bucketName);
      }
      entries.push({ key: item.key, label: item.label, kind: item.kind, type: item.type, before: item.kind === 'field' ? before ?? null : null, after: changed && item.kind === 'field' ? storedFileValue(item, before, files, cms, bucketName) : null, changed, files });
      continue;
    }
    if (errors.some((e) => e.key === item.key)) continue;
    const value = values[item.key];
    let after = isBlank(value) ? null : value;
    if (after !== null && (item.type === 'number' || item.type === 'currency' || item.type === 'percent') && typeof after === 'string') {
      const n = Number(after.replace(/,/g, ''));
      if (Number.isFinite(n) && item.type === 'number') after = n;
    }
    const changed = item.kind === 'field' ? !sameValue(item.type === 'date' ? toDayString(before) : before, after) : after !== null;
    if (item.kind === 'field' && changed) updates[answerPath(item.key, cms)] = after;
    entries.push({ key: item.key, label: item.label, kind: item.kind, type: item.type, before: item.kind === 'field' ? before ?? null : null, after, changed, files: [] });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, updates, entries };
}

/**
 * The value a replaced upload question gets on the record, in the shape that record already uses:
 * a gs:// text reference on older forms, { name, size, type, url } on Form CMS records, a list for
 * a multi-file question.
 */
function storedFileValue(item, before, files, cms, bucketName) {
  const url = (f) => `gs://${bucketName}/${f.path}`;
  const asObject = (f) => ({ name: f.name, size: f.size, type: f.type, url: url(f) });
  const objectShape = cms || (before && typeof before === 'object' && !Array.isArray(before)) || (Array.isArray(before) && before.some((v) => v && typeof v === 'object'));
  const one = (f) => (objectShape ? asObject(f) : url(f));
  if (item.type === 'files' || Array.isArray(before)) return files.map(one);
  return one(files[0]);
}

/** The content type an upload must have, from the question's accept list (or PDF/JPEG/PNG). */
function acceptedTypes(field) {
  const accept = field && field.validation && Array.isArray(field.validation.accept) ? field.validation.accept : null;
  if (!accept || !accept.length) return DEFAULT_ACCEPT;
  const types = accept.map((a) => MIME_BY_EXTENSION[String(a).toLowerCase()] || (String(a).includes('/') ? String(a).toLowerCase() : null)).filter(Boolean);
  return types.length ? [...new Set(types)] : DEFAULT_ACCEPT;
}

function safeFileName(name) {
  return String(name || 'document').normalize('NFKC').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120) || 'document';
}

// ---------------------------------------------------------------------------------------------
// Emails (built on the shared layout; every value is escaped there)
// ---------------------------------------------------------------------------------------------

function itemLines(items) {
  return items.map((i) => (i.required ? i.label : `${i.label} (optional)`));
}

function requestEmail({ name, formTitle, reference, message, items, url, expiresAt, reminder = false }) {
  const what = formTitle || 'form';
  const subject = reminder ? `Reminder: we still need information about your ${what}` : `We need more information about your ${what}`;
  const mail = renderEmail({
    title: reminder ? 'We still need some information from you' : 'We need some more information',
    preheader: `About your ${what}${reference ? ` (${reference})` : ''}`,
    greeting: name ? `Dear ${clean(name)},` : 'Hello,',
    blocks: [
      { p: ['We are reviewing your ', { b: what }, reference ? ` (reference ${reference})` : '', ' and need a little more from you before we can continue.'] },
      { heading: 'Message from NEM Insurance' },
      { quote: message, tone: 'accent' },
      { heading: 'What we need' },
      { list: itemLines(items) },
      reminder ? { p: 'This new link replaces the one we sent before.' } : null,
    ],
    button: { label: 'Send the information', url },
    after: [
      { link: url },
      { small: `The link works once, for this submission only, and expires on ${formatWatDate(expiresAt, { time: false })}. You do not need to sign in.` },
    ],
    footer: 'You are getting this email because you sent this form to NEM Insurance.',
  });
  return { subject, ...mail };
}

function answeredEmail({ staffName, formTitle, reference, respondent, entries, requestedAt, url }) {
  const changed = entries.filter((e) => e.changed);
  const kept = entries.filter((e) => !e.changed);
  const subject = `Information received: ${formTitle || 'submission'}${reference ? ` ${reference}` : ''}`;
  const mail = renderEmail({
    title: 'The customer sent the information you asked for',
    preheader: subject,
    greeting: staffName ? `Hello ${clean(staffName)},` : 'Hello,',
    blocks: [
      { p: [respondent ? `${respondent} answered` : 'The customer answered', ' your request of ', formatWatDate(requestedAt), ' about ', { b: formTitle || 'a submission' }, reference ? ` (${reference})` : '', '.'] },
      changed.length ? { heading: 'New or changed' } : null,
      changed.length ? { list: changed.map((e) => e.label) } : null,
      kept.length ? { heading: 'Kept as they were' } : null,
      kept.length ? { list: kept.map((e) => e.label) } : null,
      { small: 'The answers, and every value they replaced, are on the submission under Requests.' },
    ],
    button: url ? { label: 'Open the submission', url } : null,
    footer: 'You are getting this email because you sent the request.',
  });
  return { subject, ...mail };
}

/** A request as staff see it on the submission (the token hash and storage paths left out). */
function staffView(id, request, now = Date.now()) {
  const strip = (files) => (files || []).map(({ path, ...rest }) => rest);
  return {
    id,
    state: stateOf(request, now),
    formTitle: request.formTitle,
    reference: request.reference || null,
    recipientEmail: request.recipientEmail,
    message: request.message,
    items: (request.items || []).map(({ field, ...rest }) => rest),
    createdAt: request.createdAt,
    createdBy: request.createdBy || null,
    expiresAt: request.expiresAt,
    emailSent: request.emailSent ?? null,
    reminders: request.reminders || [],
    answeredAt: request.answeredAt || null,
    answers: (request.answers || []).map((a) => ({ ...a, files: strip(a.files), beforeIsFile: isFileType(a.type) && !isBlank(a.before), before: isFileType(a.type) ? (isBlank(a.before) ? null : [].concat(a.before).map(fileNameOf)) : a.before, after: isFileType(a.type) ? (isBlank(a.after) ? null : [].concat(a.after).map(fileNameOf)) : a.after })),
    cancelledAt: request.cancelledAt || null,
    cancelledBy: request.cancelledBy || null,
    cancelReason: request.cancelReason || null,
  };
}

module.exports = {
  COLLECTION,
  EXPIRY_DAYS,
  DAY_MS,
  MAX_ITEMS,
  MAX_UPLOADS,
  MAX_FILE_BYTES,
  MESSAGE_MIN,
  MESSAGE_MAX,
  UPLOAD_ROOT,
  CUSTOM_TYPES,
  NOT_REQUESTABLE,
  CLOSED_REASONS,
  newToken,
  hashToken,
  isTokenShaped,
  expiryFrom,
  stateOf,
  bundledSchemaFor,
  requestableFields,
  readAnswer,
  answerPath,
  checkMessage,
  buildItems,
  toDayString,
  fileNameOf,
  prefillValue,
  publicView,
  checkAnswers,
  storedFileValue,
  acceptedTypes,
  safeFileName,
  isFileType,
  requestEmail,
  answeredEmail,
  staffView,
};
