'use strict';

/**
 * Turns an uploaded paper form into plain text. The file type is decided by its first bytes,
 * never by the name or the type the browser declared.
 *   PDF with a text layer  -> read directly (pdfText.cjs)
 *   Word .docx             -> read directly (docxText.cjs)
 *   scanned PDF, JPG, PNG  -> Google Document AI OCR when it is switched on (documentAiOcr.cjs)
 */

const { detectFileType } = require('../fileSignature.cjs');
const { extractPdfText } = require('./pdfText.cjs');
const { extractDocxText } = require('./docxText.cjs');
const { ocrEnabled, readTextWithDocumentAi } = require('./documentAiOcr.cjs');

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const IMAGES = new Set(['image/jpeg', 'image/png']);
/** Fewer readable characters than this and a PDF is treated as a scan. */
const MIN_TEXT_CHARS = 40;

class FormImportError extends Error {
  constructor(message, status = 400, code = 'FORM_IMPORT_ERROR') { super(message); this.status = status; this.code = code; }
}

/** The checked type of an upload, or a FormImportError. */
function checkUpload(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new FormImportError('Choose a file to read.');
  if (buffer.length > MAX_FILE_BYTES) throw new FormImportError('The file is larger than 10 MB. Try a smaller scan or split the form.', 413, 'FILE_TOO_LARGE');
  const type = detectFileType(buffer);
  if (type === PDF || type === DOCX || IMAGES.has(type)) {
    // A .docx is a zip: make sure it is a Word document and not any zip file.
    if (type === DOCX && !buffer.includes(Buffer.from('word/'))) throw new FormImportError('This zip file is not a Word document.', 415, 'UNSUPPORTED_TYPE');
    return type;
  }
  if (type === 'application/msword') throw new FormImportError('Old Word files (.doc) can\'t be read. Save it as .docx or PDF and try again.', 415, 'UNSUPPORTED_TYPE');
  throw new FormImportError('This file is not a PDF, Word (.docx) or JPG/PNG image.', 415, 'UNSUPPORTED_TYPE');
}

/** { text, type, method } where method is 'pdf-text' | 'docx' | 'ocr'. */
async function extractText(buffer, { db, userId, env = process.env, ocr = readTextWithDocumentAi } = {}) {
  const type = checkUpload(buffer);
  if (type === DOCX) return { text: extractDocxText(buffer), type, method: 'docx' };
  if (type === PDF) {
    let text = '';
    try { text = extractPdfText(buffer); } catch { text = ''; }
    if (text.replace(/\s/g, '').length >= MIN_TEXT_CHARS) return { text, type, method: 'pdf-text' };
  }
  if (!ocrEnabled(env)) {
    throw new FormImportError(type === PDF
      ? 'This PDF looks scanned (it has no text to copy). Reading scans needs Document AI, which is switched off here. Upload a PDF exported from Word, or a .docx file.'
      : 'Reading photos needs Document AI, which is switched off here. Upload a PDF exported from Word, or a .docx file.', 422, 'OCR_UNAVAILABLE');
  }
  try {
    return { text: await ocr({ buffer, mimeType: type, db, userId, env }), type, method: 'ocr' };
  } catch (e) {
    throw new FormImportError('We couldn\'t read the scan. Try a clearer copy, or upload a PDF exported from Word.', 502, 'OCR_FAILED');
  }
}

module.exports = { extractText, checkUpload, FormImportError, MAX_FILE_BYTES, MIN_TEXT_CHARS };
