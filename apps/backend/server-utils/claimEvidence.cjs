'use strict';
/**
 * Photos and videos a customer adds to a claim ("evidence"). Optional: no claim needs them.
 *
 * - Uploaded one at a time through POST /api/public/evidence-upload into `claim-evidence/<uuid>/`.
 *   The file's first bytes decide its type; what the browser says only has to agree with them.
 * - Listed on the claim as `evidenceFiles: [{ key, name, contentType, size, url, addedAt, addedBy }]`.
 *   Only the server writes that list (firestore.rules keeps it out of client writes): at submit it
 *   is rebuilt from the storage objects themselves, and later additions go through
 *   POST /api/claims/:collection/:id/evidence.
 * - Staff and the claim's owner download them by key through
 *   GET /api/forms/:collection/:id/claim-documents/:key.
 */
const crypto = require('crypto');

const EVIDENCE_ROOT = 'claim-evidence';
const EVIDENCE_MAX_BYTES = 50 * 1024 * 1024;
/** At most this many with the claim form, and on the claim in all. */
const EVIDENCE_MAX_PER_SUBMISSION = 10;
const EVIDENCE_MAX_PER_CLAIM = 20;

const EVIDENCE_TYPES = ['image/jpeg', 'image/png', 'image/heic', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm'];

const LIMIT_TEXT = 'Photos (JPG, PNG, HEIC or WebP) and videos (MP4, MOV or WebM) up to 50 MB each';

const startsWith = (buf, bytes, at = 0) => bytes.every((b, i) => buf[at + i] === b);
const asciiAt = (buf, at, length) => buf.subarray(at, at + length).toString('latin1');

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1', 'avif']);
const QUICKTIME_ATOMS = new Set(['moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);

/** The evidence type the bytes show, or null. */
function detectEvidenceType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (asciiAt(buffer, 0, 4) === 'RIFF' && asciiAt(buffer, 8, 4) === 'WEBP') return 'image/webp';
  if (startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3])) {
    // Matroska and WebM share the EBML header; only WebM is accepted.
    return buffer.subarray(0, 64).includes(Buffer.from('webm')) ? 'video/webm' : null;
  }
  const box = asciiAt(buffer, 4, 4);
  if (box === 'ftyp') {
    const brand = asciiAt(buffer, 8, 4);
    if (HEIF_BRANDS.has(brand)) return brand === 'avif' ? null : 'image/heic';
    if (brand === 'qt  ') return 'video/quicktime';
    return /^[\x20-\x7e]{4}$/.test(brand) ? 'video/mp4' : null;
  }
  // Older QuickTime files start with a movie atom instead of ftyp.
  if (QUICKTIME_ATOMS.has(box)) return 'video/quicktime';
  return null;
}

const DECLARED_ALIASES = {
  'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'image/heif': 'image/heic',
  'image/heic-sequence': 'image/heic', 'image/heif-sequence': 'image/heic',
  'video/x-m4v': 'video/mp4', 'video/3gpp': 'video/mp4',
};
// Phones and some browsers send HEIC and MOV files with no type or a generic one; then the bytes decide.
const UNKNOWN_DECLARED = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

/** True when the browser's type is one this upload accepts at all (checked again from the bytes). */
function declaredEvidenceTypeAllowed(declared) {
  const value = String(declared || '').toLowerCase();
  return UNKNOWN_DECLARED.has(value) || EVIDENCE_TYPES.includes(DECLARED_ALIASES[value] || value);
}

/** The checked type when the bytes are an accepted photo or video and agree with the browser. */
function verifiedEvidenceType(buffer, declared) {
  const detected = detectEvidenceType(buffer);
  if (!detected) return null;
  const value = String(declared || '').toLowerCase();
  if (UNKNOWN_DECLARED.has(value)) return detected;
  const normalised = DECLARED_ALIASES[value] || value;
  // An MP4 container named as QuickTime (or the reverse) is common and harmless.
  const sameFamily = normalised === detected
    || (detected.startsWith('video/') && ['video/mp4', 'video/quicktime'].includes(normalised) && ['video/mp4', 'video/quicktime'].includes(detected));
  return sameFamily ? detected : null;
}

/** A file name safe to store and show: letters, digits, dot, dash, underscore; at most 120. */
function safeEvidenceName(name) {
  const cleaned = String(name || 'evidence').normalize('NFKC').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
  return (cleaned || 'evidence').slice(-120);
}

const newEvidenceKey = () => `ev-${crypto.randomBytes(4).toString('hex')}`;
const EVIDENCE_KEY = /^ev-[0-9a-f]{8}$/;

/**
 * The storage object name of an evidence upload reference, or null when it is not one: only
 * `gs://<our bucket>/claim-evidence/<uuid>/<file>` is accepted.
 */
function evidenceObjectName(url, bucketName) {
  if (typeof url !== 'string' || url.length > 400) return null;
  const prefix = `gs://${bucketName}/`;
  if (!url.startsWith(prefix)) return null;
  const objectName = url.slice(prefix.length);
  return /^claim-evidence\/[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,140}$/.test(objectName) && !objectName.includes('..') ? objectName : null;
}

/**
 * Turns what the browser sent into the stored list, looking each object up in storage for its
 * real type and size. Throws an Error with `userMessage` when something is not acceptable.
 *
 * @param {unknown} raw          the browser's list ([{ url, name }])
 * @param {object}  options
 * @param {object}  options.bucket          a @google-cloud/storage bucket
 * @param {number}  options.max             how many may be added now
 * @param {string}  options.addedBy         'customer' | 'staff'
 * @param {Set<string>} [options.existingUrls] urls already on the claim (not added twice)
 */
async function resolveEvidenceList(raw, { bucket, max, addedBy, existingUrls = new Set(), now = new Date() }) {
  if (raw === undefined || raw === null) return [];
  const fail = (message) => Object.assign(new Error(message), { userMessage: message, statusCode: 400 });
  if (!Array.isArray(raw)) throw fail('The photos and videos could not be read. Please add them again.');
  if (raw.length > max) {
    throw fail(max <= 0
      ? `This claim already has ${EVIDENCE_MAX_PER_CLAIM} photos and videos, the most it can hold.`
      : max < EVIDENCE_MAX_PER_SUBMISSION
        ? `This claim has room for ${max} more ${max === 1 ? 'photo or video' : 'photos and videos'} (${EVIDENCE_MAX_PER_CLAIM} in all).`
        : `You can add up to ${max} photos and videos at a time.`);
  }
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const url = item && typeof item === 'object' ? item.url : null;
    const objectName = evidenceObjectName(url, bucket.name);
    if (!objectName) throw fail('One of the photos or videos was not uploaded here. Please add it again.');
    if (seen.has(url) || existingUrls.has(url)) continue;
    seen.add(url);
    const file = bucket.file(objectName);
    const [exists] = await file.exists();
    if (!exists) throw fail('One of the photos or videos could not be found. Please add it again.');
    const [metadata] = await file.getMetadata();
    const size = Number(metadata.size);
    if (!EVIDENCE_TYPES.includes(metadata.contentType) || !(size > 0) || size > EVIDENCE_MAX_BYTES) {
      throw fail(`One of the files is not accepted. ${LIMIT_TEXT}.`);
    }
    const shownName = safeEvidenceName(typeof item.name === 'string' && item.name ? item.name : objectName.split('/').pop().replace(/^\d+_/, ''));
    out.push({ key: newEvidenceKey(), name: shownName, contentType: metadata.contentType, size, url, addedAt: now.toISOString(), addedBy });
  }
  return out;
}

module.exports = {
  EVIDENCE_ROOT,
  EVIDENCE_MAX_BYTES,
  EVIDENCE_MAX_PER_SUBMISSION,
  EVIDENCE_MAX_PER_CLAIM,
  EVIDENCE_TYPES,
  EVIDENCE_KEY,
  LIMIT_TEXT,
  detectEvidenceType,
  declaredEvidenceTypeAllowed,
  verifiedEvidenceType,
  safeEvidenceName,
  evidenceObjectName,
  resolveEvidenceList,
  newEvidenceKey,
};
