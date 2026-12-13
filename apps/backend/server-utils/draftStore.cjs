'use strict';
/**
 * Unfinished forms of signed-in customers ("cloud drafts"), kept so they can carry on from another
 * device. Only the backend reads and writes them (firestore.rules denies the browser), and the
 * answers are encrypted at rest with the server key (AES-256-GCM, ENCRYPTION_KEY, the same
 * utility as NIN/BVN numbers: server-utils/encryption.cjs). The browser never holds the key.
 *
 *   form-drafts/<uid>__<draftKey>
 *   { ownerUid, draftKey, title, path, savedAt, step, steps, hadFiles, version: 3,
 *     answers: { encrypted, iv },   // the form values as JSON, encrypted
 *     updatedAt, expireAt }         // expireAt = last save + RETENTION_DRAFT_DAYS (30)
 *
 * The title, page and step are the form's, not the customer's, so the dashboard list can be read
 * without decrypting anything. A Firestore TTL policy on `expireAt` may be turned on as well; the
 * backend clean-up deletes expired drafts either way (retentionCleanup.cjs).
 */

const COLLECTION = 'form-drafts';
const DAY_MS = 24 * 60 * 60 * 1000;
/** The longest answers JSON accepted (characters), as before. */
const VALUES_MAX = 500_000;
/** How many unfinished forms one customer may have at once. */
const MAX_DRAFTS_PER_USER = 50;
/** A device clock may run a little fast; anything later than this is treated as now. */
const CLOCK_SLACK_MS = 5 * 60 * 1000;

const DRAFT_KEY = /^[A-Za-z0-9-]{1,60}$/;
// One path on this site: no "//host" (a link to another site).
const PATH = /^\/[A-Za-z0-9_-][A-Za-z0-9/_-]{0,99}$/;

const draftDays = (env = process.env) => {
  const days = Number(env.RETENTION_DRAFT_DAYS);
  return Number.isFinite(days) && days >= 1 ? days : 30;
};

const isDraftKey = (value) => typeof value === 'string' && DRAFT_KEY.test(value);
const draftDocId = (uid, draftKey) => `${uid}__${draftKey}`;

const clampInt = (value, max = 100) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(max, Math.round(value))) : 0;

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const titleFromDraftKey = (draftKey) => {
  const words = String(draftKey).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Unfinished form';
};

/**
 * Checks what the browser sent: { savedAt, hadFiles, values, meta: { title, path, step, steps } }.
 * Returns { ok: true, draft } with the cleaned parts and the values as JSON, or { ok: false, status, error }.
 */
function checkDraftInput(body, now = Date.now()) {
  if (!isPlainObject(body)) return { ok: false, status: 400, error: 'The saved form could not be read.' };
  if (!isPlainObject(body.values)) return { ok: false, status: 400, error: 'The answers could not be read.' };
  const meta = isPlainObject(body.meta) ? body.meta : {};
  const path = typeof meta.path === 'string' ? meta.path : '';
  if (!PATH.test(path)) return { ok: false, status: 400, error: 'The form page is not one of ours.' };
  const valuesJson = JSON.stringify(body.values);
  if (valuesJson.length > VALUES_MAX) return { ok: false, status: 413, error: 'These answers are too large to keep in your account.' };
  const savedAt = typeof body.savedAt === 'number' && Number.isFinite(body.savedAt) && body.savedAt > 0
    ? Math.round(Math.min(body.savedAt, now + CLOCK_SLACK_MS)) : now;
  return {
    ok: true,
    draft: {
      title: typeof meta.title === 'string' ? meta.title.replace(/\s+/g, ' ').trim().slice(0, 120) : '',
      path,
      step: clampInt(meta.step),
      steps: clampInt(meta.steps),
      savedAt,
      hadFiles: body.hadFiles === true,
      valuesJson,
    },
  };
}

/** The Firestore document for a checked draft. `encryptData` is server-utils/encryption.cjs's. */
function toStoredDocument({ uid, draftKey, draft, encryptData, Timestamp, FieldValue, now = Date.now(), env = process.env }) {
  return {
    ownerUid: uid,
    draftKey,
    title: draft.title || titleFromDraftKey(draftKey),
    path: draft.path,
    savedAt: draft.savedAt,
    step: draft.step,
    steps: draft.steps,
    hadFiles: draft.hadFiles,
    version: 3,
    answers: encryptData(draft.valuesJson, { dataType: 'form_draft', audit: false }),
    updatedAt: FieldValue.serverTimestamp(),
    expireAt: Timestamp.fromMillis(now + draftDays(env) * DAY_MS),
  };
}

const expired = (data, now) => {
  const at = data && data.expireAt && typeof data.expireAt.toMillis === 'function' ? data.expireAt.toMillis() : null;
  return at !== null && at <= now;
};

/** True when the stored document belongs to this user and may be shown (not expired, right shape). */
function ownsDraft(data, uid, now = Date.now()) {
  return isPlainObject(data) && typeof uid === 'string' && uid.length > 0 && data.ownerUid === uid && !expired(data, now);
}

/**
 * The draft in the shape the browser's device copy has (version 2), answers decrypted.
 * Null when it is not this user's, has expired, or cannot be read (a draft written before
 * encryption, with plain `values`, is never returned: cloud drafts were not live before).
 */
function toOwnerView(data, uid, decryptData, now = Date.now()) {
  if (!ownsDraft(data, uid, now) || data.version !== 3) return null;
  const answers = data.answers;
  if (!isPlainObject(answers) || typeof answers.encrypted !== 'string' || typeof answers.iv !== 'string') return null;
  let values;
  try {
    values = JSON.parse(decryptData(answers.encrypted, answers.iv, { dataType: 'form_draft', audit: false }));
  } catch {
    return null;
  }
  if (!isPlainObject(values)) return null;
  return {
    version: 2,
    savedAt: data.savedAt,
    hadFiles: data.hadFiles === true,
    values,
    meta: {
      title: typeof data.title === 'string' ? data.title : '',
      path: typeof data.path === 'string' ? data.path : '',
      step: clampInt(data.step),
      steps: clampInt(data.steps),
      ownerUid: uid,
    },
  };
}

/** One row of the dashboard list: never the answers. */
function toSummary(data, uid, now = Date.now()) {
  if (!ownsDraft(data, uid, now) || !isDraftKey(data.draftKey) || typeof data.savedAt !== 'number') return null;
  return {
    draftKey: data.draftKey,
    title: typeof data.title === 'string' && data.title ? data.title : titleFromDraftKey(data.draftKey),
    path: typeof data.path === 'string' && PATH.test(data.path) ? data.path : '/dashboard',
    savedAt: data.savedAt,
    step: clampInt(data.step),
    steps: clampInt(data.steps),
    hadFiles: data.hadFiles === true,
    expiresAt: data.expireAt && typeof data.expireAt.toMillis === 'function' ? data.expireAt.toMillis() : null,
  };
}

module.exports = {
  COLLECTION,
  DAY_MS,
  VALUES_MAX,
  MAX_DRAFTS_PER_USER,
  draftDays,
  isDraftKey,
  draftDocId,
  titleFromDraftKey,
  checkDraftInput,
  toStoredDocument,
  ownsDraft,
  toOwnerView,
  toSummary,
};
