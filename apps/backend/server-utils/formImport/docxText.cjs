'use strict';

/**
 * Text of a Word (.docx) file without a third-party library: a .docx is a zip, and the words are
 * in word/document.xml. Paragraphs become lines; table cells are separated by two spaces; Word's
 * tick-box symbols become "[ ]" so the form reader sees the choices.
 */

const zlib = require('node:zlib');

const MAX_XML_BYTES = 20 * 1024 * 1024;

/** One file out of a zip, or null. Reads the central directory, so data descriptors are fine. */
function readZipEntry(zip, wanted) {
  const minEocd = Math.max(0, zip.length - 65557);
  let eocd = -1;
  for (let i = zip.length - 22; i >= minEocd; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= zip.length; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) return null;
    const method = zip.readUInt16LE(p + 10);
    const compSize = zip.readUInt32LE(p + 20);
    const size = zip.readUInt32LE(p + 24);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== wanted) continue;
    if (size > MAX_XML_BYTES || local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) return null;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + compSize);
    if (method === 0) return data;
    if (method === 8) {
      try { return zlib.inflateRawSync(data, { maxOutputLength: MAX_XML_BYTES }); } catch { return null; }
    }
    return null;
  }
  return null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeEntities = (s) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENTITIES[e] ?? m;
});

/** Plain text of document.xml. */
function documentXmlText(xml) {
  return decodeEntities(xml
    .replace(/<w:checkBox\b[^>]*\/>|<w14:checkbox\b[\s\S]*?<\/w14:checkbox>|<w:sym\b[^>]*w:char="(F06F|F0A8|F071|F072|F0FE|2610)"[^>]*\/>/gi, '[ ] ')
    .replace(/<w:tab\/>|<w:tab [^>]*\/>/g, '  ')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    .replace(/<\/w:tc>/g, '  ')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:delText\b[\s\S]*?<\/w:delText>/g, '')
    .replace(/<[^>]+>/g, ''))
    .replace(/[☐☑☒□❏]/g, '[ ]')
    .split('\n').map(l => l.replace(/\s+$/, '')).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractDocxText(buffer) {
  if (!Buffer.isBuffer(buffer)) return '';
  const xml = readZipEntry(buffer, 'word/document.xml');
  return xml ? documentXmlText(xml.toString('utf8')) : '';
}

module.exports = { extractDocxText, readZipEntry, documentXmlText };
