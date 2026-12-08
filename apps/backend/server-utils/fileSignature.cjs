'use strict';
// Audit S-22: the browser says what type a file is; this checks the first bytes agree.
// Only the types the upload filter allows are known here.

const startsWith = (buf, bytes, at = 0) => bytes.every((b, i) => buf[at + i] === b);
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

const SIGNATURES = [
  { mime: 'image/jpeg', test: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  { mime: 'image/png', test: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { mime: 'image/gif', test: (b) => startsWith(b, ascii('GIF87a')) || startsWith(b, ascii('GIF89a')) },
  // A PDF header may sit anywhere in the first 1024 bytes.
  { mime: 'application/pdf', test: (b) => b.subarray(0, 1024).includes(Buffer.from('%PDF-')) },
  { mime: 'application/msword', test: (b) => startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) },
  {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    test: (b) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]),
  },
];

const ALIASES = { 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg' };

/** The type the bytes show, or null when they match none of the allowed types. */
function detectFileType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
  const hit = SIGNATURES.find((s) => s.test(buffer));
  return hit ? hit.mime : null;
}

/** The checked type when the bytes agree with what the browser declared; otherwise null. */
function verifiedFileType(buffer, declaredMime) {
  const detected = detectFileType(buffer);
  const declared = ALIASES[String(declaredMime || '').toLowerCase()] || String(declaredMime || '').toLowerCase();
  return detected && detected === declared ? detected : null;
}

module.exports = { detectFileType, verifiedFileType };
