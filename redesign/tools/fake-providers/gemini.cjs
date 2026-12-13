'use strict';

/**
 * Fake Gemini API (generativelanguage.googleapis.com), generateContent only, in the public REST
 * wire format (https://ai.google.dev/api/generate-content):
 *
 *   POST {base}/v1beta/models/{model}:generateContent      (also /v1/...)
 *   auth: header x-goog-api-key: KEY   or   ?key=KEY
 *   body: { contents: [{ role, parts: [{ text }] }], systemInstruction?, generationConfig?: {
 *           responseMimeType: "application/json", responseSchema | responseJsonSchema, ... } }
 *
 * Reply: { candidates: [{ content: { parts: [{ text }], role: "model" }, finishReason: "STOP",
 *          index: 0 }], usageMetadata: { promptTokenCount, candidatesTokenCount, totalTokenCount,
 *          promptTokensDetails }, modelVersion, responseId }
 *
 * With a JSON response type the text is a JSON document that fits the schema sent (a small
 * generator fills it: strings "example", numbers 1, the first enum value, one array item), unless a
 * canned answer was queued with POST /gemini/next on the control port.
 *
 * Errors use Google's error envelope { error: { code, message, status, details } }:
 *   missing key 403 PERMISSION_DENIED, wrong key 400 INVALID_ARGUMENT / API_KEY_INVALID,
 *   unknown model 404 NOT_FOUND. A prompt containing FAKE_GEMINI:<scenario> picks a failure:
 *   quota (429 RESOURCE_EXHAUSTED), overloaded (503 UNAVAILABLE), internal (500 INTERNAL),
 *   safety (200, finishReason SAFETY, no text), blocked (200, promptFeedback.blockReason SAFETY),
 *   max_tokens (200, finishReason MAX_TOKENS, cut-off JSON), bad_json (200, text that is not JSON),
 *   timeout (no answer).
 */

const crypto = require('crypto');

const KNOWN_MODELS = /^gemini-[\w.-]+$/;

function googleError(code, status, message, details) {
  return { error: { code, message, status, ...(details ? { details } : {}) } };
}

const API_KEY_INVALID = googleError(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', [
  { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com', metadata: { service: 'generativelanguage.googleapis.com' } },
  { '@type': 'type.googleapis.com/google.rpc.LocalizedMessage', locale: 'en-US', message: 'API key not valid. Please pass a valid API key.' },
]);

/** Builds a value that satisfies an OpenAPI-subset (responseSchema) or JSON Schema (responseJsonSchema). */
function sampleFor(schema, depth = 0) {
  if (!schema || depth > 8) return null;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.anyOf) && schema.anyOf.length) return sampleFor(schema.anyOf[0], depth + 1);
  if (Array.isArray(schema.oneOf) && schema.oneOf.length) return sampleFor(schema.oneOf[0], depth + 1);
  let type = Array.isArray(schema.type) ? schema.type.find((t) => String(t).toLowerCase() !== 'null') : schema.type;
  type = String(type || (schema.properties ? 'object' : schema.items ? 'array' : 'string')).toLowerCase();
  switch (type) {
    case 'object': {
      const out = {};
      for (const [key, value] of Object.entries(schema.properties || {})) out[key] = sampleFor(value, depth + 1);
      return out;
    }
    case 'array': {
      const min = Math.max(1, Number(schema.minItems) || 1);
      return Array.from({ length: min }, () => sampleFor(schema.items || { type: 'string' }, depth + 1));
    }
    case 'integer': return Number.isFinite(schema.minimum) ? schema.minimum : 1;
    case 'number': return Number.isFinite(schema.minimum) ? schema.minimum : 1;
    case 'boolean': return true;
    case 'null': return null;
    default:
      if (schema.format === 'date') return '2026-01-01';
      if (schema.format === 'date-time') return '2026-01-01T00:00:00Z';
      return 'example';
  }
}

function promptText(body) {
  const parts = [];
  for (const content of body.contents || []) for (const part of content.parts || []) if (typeof part.text === 'string') parts.push(part.text);
  for (const part of body.systemInstruction?.parts || []) if (typeof part.text === 'string') parts.push(part.text);
  return parts.join('\n');
}

const tokens = (text) => Math.max(1, Math.ceil(String(text).length / 4));

function createGeminiHandler({ apiKey, record }) {
  const queued = []; // canned answers from POST /gemini/next

  function handle(req, res, body, url) {
    const send = (status, payload, note) => {
      record({ provider: 'gemini', method: req.method, path: url.pathname, status, note });
      res.writeHead(status, { 'Content-Type': 'application/json; charset=UTF-8' }).end(JSON.stringify(payload));
    };

    const match = url.pathname.match(/^\/(v1beta|v1)\/models\/([^/:]+):generateContent$/);
    if (!match) return send(404, googleError(404, 'NOT_FOUND', `The requested URL ${url.pathname} was not found on this server.`), 'wrong path');
    if (req.method !== 'POST') return send(405, googleError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed'), 'wrong method');

    const key = req.headers['x-goog-api-key'] || url.searchParams.get('key');
    if (!key) {
      return send(403, googleError(403, 'PERMISSION_DENIED', "Method doesn't allow unregistered callers (callers without established identity). Please use API key or other form of API consumer identity to call this API."), 'no key');
    }
    if (key !== apiKey) return send(400, API_KEY_INVALID, 'wrong key');

    const model = match[2];
    if (!KNOWN_MODELS.test(model)) {
      return send(404, googleError(404, 'NOT_FOUND', `models/${model} is not found for API version ${match[1]}, or is not supported for generateContent. Call ListModels to see the list of available models and their supported methods.`), 'unknown model');
    }

    let parsed;
    try { parsed = JSON.parse(body || ''); } catch {
      return send(400, googleError(400, 'INVALID_ARGUMENT', 'Invalid JSON payload received. Unexpected token.'), 'body not JSON');
    }
    if (!Array.isArray(parsed.contents) || parsed.contents.length === 0) {
      return send(400, googleError(400, 'INVALID_ARGUMENT', '* GenerateContentRequest.contents: contents is not specified\n'), 'no contents');
    }

    const prompt = promptText(parsed);
    const scenario = (prompt.match(/FAKE_GEMINI:(\w+)/) || [])[1] || 'success';
    const usage = (outText = '') => ({
      promptTokenCount: tokens(prompt),
      candidatesTokenCount: tokens(outText),
      totalTokenCount: tokens(prompt) + tokens(outText),
      promptTokensDetails: [{ modality: 'TEXT', tokenCount: tokens(prompt) }],
    });
    const envelope = (candidate, outText) => ({ candidates: [candidate], usageMetadata: usage(outText), modelVersion: model, responseId: crypto.randomBytes(12).toString('base64url') });

    switch (scenario) {
      case 'quota':
        return send(429, googleError(429, 'RESOURCE_EXHAUSTED', 'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits.'), scenario);
      case 'overloaded':
        return send(503, googleError(503, 'UNAVAILABLE', 'The model is overloaded. Please try again later.'), scenario);
      case 'internal':
        return send(500, googleError(500, 'INTERNAL', 'An internal error has occurred. Please retry or report in https://developers.generativeai.google/guide/troubleshooting'), scenario);
      case 'timeout':
        record({ provider: 'gemini', method: req.method, path: url.pathname, status: 0, note: scenario });
        return undefined;
      case 'safety':
        return send(200, envelope({ finishReason: 'SAFETY', index: 0, safetyRatings: [{ category: 'HARM_CATEGORY_DANGEROUS_CONTENT', probability: 'HIGH', blocked: true }] }), scenario);
      case 'blocked':
        return send(200, { promptFeedback: { blockReason: 'SAFETY', safetyRatings: [{ category: 'HARM_CATEGORY_HARASSMENT', probability: 'HIGH' }] }, usageMetadata: usage(), modelVersion: model }, scenario);
      default:
        break;
    }

    const config = parsed.generationConfig || {};
    const wantsJson = config.responseMimeType === 'application/json';
    let text;
    if (queued.length) {
      const next = queued.shift();
      text = typeof next === 'string' ? next : JSON.stringify(next);
    } else if (wantsJson) {
      text = JSON.stringify(sampleFor(config.responseJsonSchema || config.responseSchema || { type: 'object' }));
    } else {
      text = 'This is a fake Gemini answer.';
    }
    if (scenario === 'bad_json') text = 'Sure! Here is the JSON you asked for: {"a": 1';
    if (scenario === 'max_tokens') {
      const cut = text.slice(0, Math.max(1, Math.floor(text.length / 2)));
      return send(200, envelope({ content: { parts: [{ text: cut }], role: 'model' }, finishReason: 'MAX_TOKENS', index: 0 }, cut), scenario);
    }
    return send(200, envelope({ content: { parts: [{ text }], role: 'model' }, finishReason: 'STOP', index: 0 }, text), 'ok');
  }

  handle.queue = (answer) => queued.push(answer);
  return handle;
}

module.exports = { createGeminiHandler, sampleFor };
