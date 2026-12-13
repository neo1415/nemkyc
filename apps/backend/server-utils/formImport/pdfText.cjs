'use strict';

/**
 * Reads the text layer of a PDF without a third-party library (the backend has none).
 *
 * Covers what form PDFs exported by Word, Google Docs, jsPDF, pdf-lib and similar tools contain:
 * uncompressed or Flate-compressed page content, object streams, simple single-byte fonts and
 * fonts with a ToUnicode map (two-byte Identity-H fonts included). A scanned PDF has no text
 * layer: the result is (nearly) empty and the caller falls back to OCR.
 *
 * Output keeps the page's lines: a new line wherever the text moves down, and two spaces where it
 * jumps right on the same line (so "[ ] Yes   [ ] No" stays readable).
 */

const zlib = require('node:zlib');

const MAX_INFLATED_BYTES = 20 * 1024 * 1024;

function inflate(buf) {
  try { return zlib.inflateSync(buf, { maxOutputLength: MAX_INFLATED_BYTES }); } catch { /* try raw */ }
  try { return zlib.inflateRawSync(buf, { maxOutputLength: MAX_INFLATED_BYTES }); } catch { return null; }
}

/** All indirect objects: number -> { dict, stream (Buffer|null) }. */
function readObjects(pdf) {
  const text = pdf.toString('latin1');
  const objects = new Map();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(text))) {
    const num = Number(m[1]);
    const start = m.index + m[0].length;
    const end = text.indexOf('endobj', start);
    if (end < 0) break;
    const body = text.slice(start, end);
    const s = body.search(/\bstream\r?\n/);
    let dict = body;
    let stream = null;
    if (s >= 0) {
      dict = body.slice(0, s);
      const dataStart = start + s + body.slice(s).match(/^stream\r?\n/)[0].length;
      const lenMatch = dict.match(/\/Length\s+(\d+)(\s+\d+\s+R)?/);
      let dataEnd = text.indexOf('endstream', dataStart);
      if (lenMatch && !lenMatch[2]) {
        const declared = dataStart + Number(lenMatch[1]);
        if (declared <= text.length && text.slice(declared, declared + 30).includes('endstream')) dataEnd = declared;
      }
      stream = pdf.subarray(dataStart, Math.max(dataStart, dataEnd));
    }
    objects.set(num, { dict, stream });
    re.lastIndex = end;
  }
  // Objects packed inside object streams (PDF 1.5+).
  for (const obj of [...objects.values()]) {
    if (!/\/Type\s*\/ObjStm/.test(obj.dict)) continue;
    const data = decodeStream(obj);
    if (!data) continue;
    const n = Number((obj.dict.match(/\/N\s+(\d+)/) || [])[1] || 0);
    const first = Number((obj.dict.match(/\/First\s+(\d+)/) || [])[1] || 0);
    const s = data.toString('latin1');
    const header = s.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i++) {
      const num = header[i * 2];
      const off = first + header[i * 2 + 1];
      const next = i + 1 < n ? first + header[(i + 1) * 2 + 1] : s.length;
      if (!objects.has(num)) objects.set(num, { dict: s.slice(off, next), stream: null });
    }
  }
  return objects;
}

function decodeStream(obj) {
  if (!obj || !obj.stream) return null;
  const filters = (obj.dict.match(/\/Filter\s*(\[[^\]]*\]|\/\w+)/) || [])[1] || '';
  if (!filters) return obj.stream;
  if (/^\/FlateDecode$|^\[\s*\/FlateDecode\s*\]$/.test(filters.trim())) return inflate(obj.stream);
  return null; // Other filters (images, LZW) carry no text we can read.
}

const refOf = (dict, name) => {
  const m = dict.match(new RegExp(`/${name}\\s+(\\d+)\\s+\\d+\\s+R`));
  return m ? Number(m[1]) : null;
};

/** The dictionary text of a value that may be inline (<< >>) or a reference. */
function inlineOrRef(objects, dict, name) {
  const at = dict.search(new RegExp(`/${name}\\b`));
  if (at < 0) return null;
  const rest = dict.slice(at + name.length + 1).trimStart();
  if (rest.startsWith('<<')) {
    let depth = 0;
    for (let i = 0; i < rest.length - 1; i++) {
      if (rest[i] === '<' && rest[i + 1] === '<') { depth++; i++; } else if (rest[i] === '>' && rest[i + 1] === '>') { depth--; i++; if (depth === 0) return rest.slice(0, i + 1); }
    }
    return rest;
  }
  const r = rest.match(/^(\d+)\s+\d+\s+R/);
  return r && objects.get(Number(r[1])) ? objects.get(Number(r[1])).dict : null;
}

/** Pages in reading order: walk the page tree, else the order the page objects appear. */
function pageObjects(objects) {
  const out = [];
  const seen = new Set();
  const walk = (num, inherited) => {
    if (seen.has(num) || !objects.has(num)) return;
    seen.add(num);
    const { dict } = objects.get(num);
    const resources = inlineOrRef(objects, dict, 'Resources') || inherited;
    if (/\/Type\s*\/Pages\b/.test(dict)) {
      const kids = (dict.match(/\/Kids\s*\[([^\]]*)\]/) || [])[1] || '';
      for (const k of kids.matchAll(/(\d+)\s+\d+\s+R/g)) walk(Number(k[1]), resources);
    } else if (/\/Type\s*\/Page\b/.test(dict)) {
      out.push({ num, dict, resources });
    }
  };
  for (const [num, { dict }] of objects) {
    if (/\/Type\s*\/Catalog\b/.test(dict)) { const p = refOf(dict, 'Pages'); if (p !== null) walk(p, null); }
  }
  if (!out.length) {
    for (const [num, { dict }] of objects) if (/\/Type\s*\/Page\b/.test(dict)) out.push({ num, dict, resources: inlineOrRef(objects, dict, 'Resources') });
  }
  return out;
}

function hexBytes(hex) {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const even = clean.length % 2 ? clean + '0' : clean;
  return Buffer.from(even, 'hex');
}

/** A ToUnicode CMap: code (number) -> string, plus the code width in bytes. */
function parseCMap(text) {
  const map = new Map();
  let bytes = 1;
  const cs = text.match(/begincodespacerange\s*<([0-9a-fA-F]+)>/);
  if (cs) bytes = Math.max(1, Math.ceil(cs[1].length / 2));
  const uni = (hex) => { const b = hexBytes(hex); let s = ''; for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b.readUInt16BE(i)); return s || String.fromCharCode(b[0] || 0); };
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(p[1], 16), uni(p[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
      const lo = parseInt(p[1], 16); const hi = Math.min(parseInt(p[2], 16), lo + 65535);
      if (p[4]) { const base = uni(p[4]); for (let c = lo; c <= hi; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + (c - lo))); }
      else { const list = [...p[5].matchAll(/<([0-9a-fA-F]+)>/g)].map(x => uni(x[1])); for (let c = lo; c <= hi; c++) if (list[c - lo] !== undefined) map.set(c, list[c - lo]); }
    }
  }
  return { map, bytes };
}

/** Font resource name -> decoder(bytes) for one page. */
function fontDecoders(objects, resources) {
  const decoders = new Map();
  if (!resources) return decoders;
  const fonts = inlineOrRef(objects, resources, 'Font');
  if (!fonts) return decoders;
  for (const f of fonts.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
    const font = objects.get(Number(f[2]));
    if (!font) continue;
    const tu = refOf(font.dict, 'ToUnicode');
    const cmapData = tu !== null ? decodeStream(objects.get(tu)) : null;
    const twoByte = /\/Subtype\s*\/Type0\b/.test(font.dict);
    if (cmapData) {
      const { map, bytes } = parseCMap(cmapData.toString('latin1'));
      const width = twoByte ? 2 : bytes;
      decoders.set(f[1], (buf) => {
        let s = '';
        for (let i = 0; i + width - 1 < buf.length; i += width) {
          const code = width === 2 ? buf.readUInt16BE(i) : buf[i];
          s += map.has(code) ? map.get(code) : (width === 1 ? String.fromCharCode(code) : '');
        }
        return s;
      });
    } else if (twoByte) {
      decoders.set(f[1], () => ''); // No map: the codes are glyph ids we cannot read.
    }
  }
  return decoders;
}

// WinAnsi bytes 0x80-0x9F that differ from Latin-1.
const WIN_ANSI = { 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x80: '€', 0x85: '…' };
const latin = (buf) => { let s = ''; for (const b of buf) s += WIN_ANSI[b] || String.fromCharCode(b); return s; };

/** Tokens of a content stream: { t: 'str'|'num'|'op'|'name'|'arr'|'other', v }. */
function* tokens(src) {
  let i = 0;
  const n = src.length;
  const ws = (c) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || c === 0x0c || c === 0x00;
  while (i < n) {
    const c = src[i];
    if (ws(c)) { i++; continue; }
    if (c === 0x25) { while (i < n && src[i] !== 0x0a && src[i] !== 0x0d) i++; continue; } // % comment
    if (c === 0x28) { // ( literal string )
      const out = [];
      let depth = 1; i++;
      while (i < n && depth > 0) {
        const d = src[i];
        if (d === 0x5c) { // backslash
          const e = src[i + 1];
          const esc = { 0x6e: 0x0a, 0x72: 0x0d, 0x74: 0x09, 0x62: 0x08, 0x66: 0x0c, 0x28: 0x28, 0x29: 0x29, 0x5c: 0x5c };
          if (esc[e] !== undefined) { out.push(esc[e]); i += 2; }
          else if (e >= 0x30 && e <= 0x37) { let o = ''; let k = i + 1; while (k < i + 4 && src[k] >= 0x30 && src[k] <= 0x37) o += String.fromCharCode(src[k++]); out.push(parseInt(o, 8) & 0xff); i = k; }
          else if (e === 0x0d || e === 0x0a) { i += 2; if (e === 0x0d && src[i] === 0x0a) i++; }
          else { i += 2; }
          continue;
        }
        if (d === 0x28) depth++;
        if (d === 0x29) { depth--; if (depth === 0) { i++; break; } }
        out.push(d); i++;
      }
      yield { t: 'str', v: Buffer.from(out) };
      continue;
    }
    if (c === 0x3c && src[i + 1] !== 0x3c) { // <hex>
      const end = src.indexOf(0x3e, i);
      yield { t: 'str', v: hexBytes(src.subarray(i + 1, end < 0 ? n : end).toString('latin1')) };
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (c === 0x3c || c === 0x3e) { i += 2; yield { t: 'other' }; continue; } // << >>
    if (c === 0x5b) { i++; yield { t: 'arr', v: '[' }; continue; }
    if (c === 0x5d) { i++; yield { t: 'arr', v: ']' }; continue; }
    if (c === 0x2f) { let k = i + 1; while (k < n && !ws(src[k]) && !'/[]()<>{}%'.includes(String.fromCharCode(src[k]))) k++; yield { t: 'name', v: src.subarray(i + 1, k).toString('latin1') }; i = k; continue; }
    let k = i;
    while (k < n && !ws(src[k]) && !'/[]()<>{}%'.includes(String.fromCharCode(src[k]))) k++;
    if (k === i) { i++; continue; }
    const word = src.subarray(i, k).toString('latin1');
    i = k;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) yield { t: 'num', v: Number(word) };
    else if (word === 'BI') { const end = src.indexOf(Buffer.from('EI'), i); i = end < 0 ? n : end + 2; } // skip inline images
    else yield { t: 'op', v: word };
  }
}

/** Text of one page's content, with line breaks. */
function contentText(content, decoders) {
  let out = '';
  let font = null;
  let lastY = null;
  let lastX = null;
  let lineX = 0; let lineY = 0;
  let leading = 0;
  let size = 12;
  let scale = 1;
  const stack = [];
  let arr = null;
  const decode = (buf) => (font && decoders.has(font) ? decoders.get(font)(buf) : latin(buf));
  // lastX is where the previous text roughly ended (average glyph about half the font size wide).
  const em = () => size * scale;
  const moveTo = (x, y) => {
    if (lastY !== null && Math.abs(y - lastY) > em() * 0.3) { out = out.replace(/[ \t]+$/, ''); out += '\n'; }
    else if (lastX !== null && out && !/\s$/.test(out)) {
      const gap = x - lastX;
      if (gap > em() * 1.2) out += '  ';
      else if (gap > em() * 0.15) out += ' ';
    }
    lastY = y; lineX = x; lineY = y; lastX = x;
  };
  const show = (s) => { out += s; if (lastX !== null) lastX += s.length * em() * 0.5; };
  for (const tok of tokens(content)) {
    if (tok.t === 'arr') { if (tok.v === '[') arr = []; else { stack.push({ t: 'array', v: arr || [] }); arr = null; } continue; }
    if (arr) { arr.push(tok); continue; }
    if (tok.t !== 'op') { stack.push(tok); continue; }
    const args = stack.splice(0);
    const num = (i) => (args[i] && args[i].t === 'num' ? args[i].v : 0);
    switch (tok.v) {
      case 'BT': lineX = 0; lineY = 0; break;
      case 'Tf': font = args[0] && args[0].t === 'name' ? args[0].v : font; size = Math.abs(num(1)) || size; break;
      case 'TL': leading = num(0); break;
      case 'Td': moveTo(lineX + num(0), lineY + num(1)); break;
      case 'TD': leading = -num(1); moveTo(lineX + num(0), lineY + num(1)); break;
      case 'Tm': scale = Math.abs(num(0)) || 1; moveTo(num(4), num(5)); break;
      case 'T*': moveTo(lineX, lineY - (leading || 12)); break;
      case 'Tj': if (args[0] && args[0].t === 'str') show(decode(args[0].v)); break;
      case "'": moveTo(lineX, lineY - (leading || 12)); if (args[0] && args[0].t === 'str') show(decode(args[0].v)); break;
      case '"': moveTo(lineX, lineY - (leading || 12)); if (args[2] && args[2].t === 'str') show(decode(args[2].v)); break;
      case 'TJ': {
        const items = args[0] && args[0].t === 'array' ? args[0].v : [];
        for (const it of items) {
          if (it.t === 'str') show(decode(it.v));
          else if (it.t === 'num' && it.v < -200) out += ' ';
        }
        break;
      }
      default: break;
    }
  }
  return out;
}

/** Plain text of every page, pages separated by a blank line. */
function extractPdfText(pdf) {
  if (!Buffer.isBuffer(pdf)) return '';
  const objects = readObjects(pdf);
  const pages = pageObjects(objects);
  const texts = [];
  for (const page of pages) {
    const decoders = fontDecoders(objects, page.resources);
    const contentsArr = page.dict.match(/\/Contents\s*\[([^\]]*)\]/);
    const refs = contentsArr ? [...contentsArr[1].matchAll(/(\d+)\s+\d+\s+R/g)].map(r => Number(r[1])) : [refOf(page.dict, 'Contents')].filter(r => r !== null);
    const parts = refs.map(r => decodeStream(objects.get(r))).filter(Boolean);
    if (!parts.length) continue;
    texts.push(contentText(Buffer.concat(parts.flatMap(p => [p, Buffer.from('\n')])), decoders));
  }
  return texts.map(t => t.split('\n').map(l => l.replace(/\s+$/, '')).join('\n').trim()).filter(Boolean).join('\n\n');
}

module.exports = { extractPdfText, parseCMap };
