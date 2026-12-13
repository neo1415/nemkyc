'use strict';

/**
 * OCR for scanned PDFs and photos of paper forms, through the same Google Document AI processor
 * and credentials as /api/document-ai/process (src/routes/documentAi.cjs), recorded with the same
 * usage function (documentAiUsage.cjs) under documentType "form-import".
 *
 * Off unless the form reader runs on the real provider (FORM_AI_PROVIDER=gemini) or
 * FORM_AI_OCR=documentai is set, so tests and the emulator never call Google.
 *   FORM_AI_OCR=off                      never OCR (text-layer PDFs and Word files still work)
 *   FORM_AI_DOCUMENT_AI_PROCESSOR_ID     a separate OCR processor; defaults to DOCUMENT_AI_PROCESSOR_ID
 *   DOCUMENT_AI_API_ENDPOINT             optional host override (e.g. eu-documentai.googleapis.com)
 */

const { trackDocumentAiCall } = require('../documentAiUsage.cjs');

function ocrEnabled(env = process.env) {
  const setting = String(env.FORM_AI_OCR || '').toLowerCase();
  if (setting === 'off') return false;
  if (setting === 'documentai') return true;
  return String(env.FORM_AI_PROVIDER || '').toLowerCase() === 'gemini';
}

/** Text of the document, or throws. `client` is injectable for tests. */
async function readTextWithDocumentAi({ buffer, mimeType, db, userId, env = process.env, client }) {
  const projectId = env.GOOGLE_CLOUD_PROJECT_ID || 'nem-salvage';
  const location = env.DOCUMENT_AI_LOCATION || 'us';
  const processorId = env.FORM_AI_DOCUMENT_AI_PROCESSOR_ID || env.DOCUMENT_AI_PROCESSOR_ID || '5c39926b56cbb9f0';
  let processor = client;
  if (!processor) {
    const { DocumentProcessorServiceClient } = require('@google-cloud/documentai').v1;
    const { resolveGoogleCredentialsPath } = require('../googleCredentials.cjs');
    processor = new DocumentProcessorServiceClient({
      keyFilename: resolveGoogleCredentialsPath(),
      ...(env.DOCUMENT_AI_API_ENDPOINT ? { apiEndpoint: String(env.DOCUMENT_AI_API_ENDPOINT) } : {}),
    });
  }
  const record = (pages, success) => (db ? trackDocumentAiCall(db, { documentType: 'form-import', mimeType, pages, success, userId }) : Promise.resolve());
  let result;
  try {
    [result] = await processor.processDocument({
      name: `projects/${projectId}/locations/${location}/processors/${processorId}`,
      rawDocument: { content: buffer, mimeType },
    });
  } catch (e) {
    await record(0, false);
    throw e;
  }
  const doc = result && result.document;
  await record(doc && doc.pages ? doc.pages.length : 0, Boolean(doc && doc.text));
  return (doc && doc.text) || '';
}

module.exports = { ocrEnabled, readTextWithDocumentAi };
