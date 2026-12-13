'use strict';

/**
 * Google Document AI usage (AN-30). Each call to the paid processor writes one row to
 * `document-ai-usage`: pages read, who asked (when signed in) and whether it worked.
 *
 * The price per page is not in the code: set DOCUMENT_AI_COST_PER_PAGE (Naira) once the owner has
 * the figure from the Google Cloud bill. Until then `cost` is null and the screens show the
 * calls and pages only, never an invented cost.
 */

const { lagosDateKey } = require('./usageMetrics.cjs');

/** Naira per page from the environment, or null when it is not set. */
function costPerPage(env = process.env) {
  const value = parseFloat(env.DOCUMENT_AI_COST_PER_PAGE);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

const tokenCount = (n) => (Number.isInteger(n) && n >= 0 ? n : null);

/**
 * The row for one processor call, without its time fields. Pure.
 * Google bills pages it read, so a failed call reads 0 pages and costs 0; it is still recorded so
 * outages show. Who asked: the signed-in account, else the guest session (usageAttribution.cjs).
 * Form reader (LLM) calls from the Form CMS import share this store with `provider` set
 * ('gemini' or 'mock'), the model and token counts; they read no pages, so they never carry a
 * per-page cost (cost is null: the Gemini price is on the Google bill, not in the code).
 */
function buildDocumentAiRow({ documentType, mimeType, pages, success, errorCode, userId, userEmail, userName, guestSessionId, provider, model, inputTokens, outputTokens }, env = process.env) {
  const pageCount = Number.isInteger(pages) && pages > 0 ? pages : 0;
  const price = costPerPage(env);
  const row = {
    documentType: documentType || 'unknown',
    mimeType: mimeType || 'unknown',
    pages: pageCount,
    success: success === true,
    errorCode: errorCode || null,
    userId: userId || null,
    userEmail: userEmail || null,
    userName: userName || null,
    actorType: userId ? 'user' : 'guest',
    guestSessionId: guestSessionId || null,
    cost: price === null ? null : pageCount * price,
  };
  if (provider) {
    Object.assign(row, { provider: String(provider), model: model ? String(model) : null, inputTokens: tokenCount(inputTokens), outputTokens: tokenCount(outputTokens), cost: null });
  }
  return row;
}

/** Rows written for a form reader (LLM) call rather than a Document AI read. */
const isFormReaderRow = (row) => Boolean(row && row.provider);

/** Totals for a set of rows. `cost` is null when no row has a known cost. */
function summariseDocumentAi(rows) {
  const total = { calls: 0, failedCalls: 0, pages: 0, cost: null };
  let formReaderCalls = 0;
  let formReaderTokens = 0;
  for (const row of rows) {
    if (isFormReaderRow(row)) {
      formReaderCalls++;
      formReaderTokens += (row.inputTokens || 0) + (row.outputTokens || 0);
      continue;
    }
    total.calls++;
    if (row.success !== true) total.failedCalls++;
    total.pages += row.pages || 0;
    if (typeof row.cost === 'number') total.cost = (total.cost || 0) + row.cost;
  }
  // Form reader calls are counted apart, so they never inflate the Document AI figures.
  return formReaderCalls ? { ...total, formReaderCalls, formReaderTokens } : total;
}

/** Write the usage row. Never throws: tracking must not break reading a document. */
async function trackDocumentAiCall(db, call) {
  try {
    const { FieldValue } = require('./firebaseAdminCompat.cjs').firestore;
    const date = lagosDateKey(new Date());
    await db.collection('document-ai-usage').add({
      ...buildDocumentAiRow(call),
      timestamp: FieldValue.serverTimestamp(),
      date,
      month: date.slice(0, 7),
    });
  } catch (error) {
    console.error('[DocumentAiUsage] Could not record the call:', error.message);
  }
}

module.exports = { costPerPage, buildDocumentAiRow, summariseDocumentAi, trackDocumentAiCall, isFormReaderRow };
