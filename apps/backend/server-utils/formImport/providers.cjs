'use strict';

/**
 * Which form reader turns document text into a draft:
 *   FORM_AI_PROVIDER=mock    (default) local rules, free and deterministic (heuristicDraft.cjs)
 *   FORM_AI_PROVIDER=gemini  Google Gemini (gemini.cjs); needs GEMINI_API_KEY
 */

const { heuristicDraft } = require('./heuristicDraft.cjs');
const { geminiDraft, FormAiError } = require('./gemini.cjs');

function providerName(env = process.env) {
  const p = String(env.FORM_AI_PROVIDER || 'mock').trim().toLowerCase();
  if (p !== 'mock' && p !== 'gemini') throw new FormAiError(`FORM_AI_PROVIDER must be "mock" or "gemini" (it is "${p.slice(0, 20)}").`, 503, 'NOT_CONFIGURED');
  return p;
}

/** { draft, provider, model, usage, truncated } */
async function draftFromText(text, { env = process.env, fetchImpl } = {}) {
  const provider = providerName(env);
  if (provider === 'gemini') {
    const r = await geminiDraft(text, { env, fetchImpl });
    return { ...r, provider };
  }
  return { draft: heuristicDraft(text), provider, model: 'local-rules', usage: { inputTokens: null, outputTokens: null, totalTokens: null }, truncated: false };
}

module.exports = { providerName, draftFromText };
