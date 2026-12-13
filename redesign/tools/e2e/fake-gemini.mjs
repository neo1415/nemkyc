// A local stand-in for the Gemini generateContent endpoint, so the real adapter
// (apps/backend/server-utils/formImport/gemini.cjs) can be exercised end to end with no key and no
// network. Point the backend at it with GEMINI_API_BASE_URL=http://localhost:<port>.
//
//   node redesign/tools/e2e/fake-gemini.mjs [port=3015]
//   import { startFakeGemini } from './fake-gemini.mjs'
//
// It answers POST /v1beta/models/<model>:generateContent in the real response format
// (candidates[0].content.parts[0].text holding JSON, finishReason, usageMetadata). The JSON is built
// from the <document> text in the request, the way a model would: descriptive ids, flat
// showWhenField/showWhenEquals, and one "uncertain" question. It refuses requests without an
// x-goog-api-key header, without JSON output mode, or carrying inline file data.
import http from 'http';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const { heuristicDraft } = require('../../../apps/backend/server-utils/formImport/heuristicDraft.cjs');
const { camelKey } = require('../../../apps/backend/server-utils/formImport/toSchema.cjs');

/** Rewrites the rule-based draft into what Gemini returns for our response schema. */
function modelAnswer(text) {
  const draft = heuristicDraft(text);
  const ids = new Map();
  const used = new Set();
  const sections = draft.sections.filter(s => s.fields.length).map(s => ({
    title: s.title,
    ...(s.description ? { description: s.description } : {}),
    fields: s.fields.map(f => {
      let id = camelKey(f.label).slice(0, 30); let n = 2; const base = id;
      while (used.has(id)) id = `${base}${n++}`;
      used.add(id); ids.set(f.id, id);
      const out = { id, label: f.label, type: f.type, required: f.required };
      if (f.options) out.options = f.options;
      if (f.showWhen) { out.showWhenField = ids.get(f.showWhen.field); out.showWhenEquals = f.showWhen.equals; }
      if (f.uncertain) { out.uncertain = true; out.reason = f.reason; }
      return out;
    }),
  }));
  return { title: draft.title, sections, notes: ['Read by the local Gemini stand-in used for tests.'] };
}

export function startFakeGemini(port = 3015) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 2e6) req.destroy(); });
    req.on('end', () => {
      const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const m = req.method === 'POST' && req.url.match(/^\/v1beta\/models\/([\w.-]+):generateContent$/);
      if (!m) return send(404, { error: { code: 404, message: 'Not found', status: 'NOT_FOUND' } });
      if (!req.headers['x-goog-api-key']) return send(403, { error: { code: 403, message: 'Method doesn\'t allow unregistered callers.', status: 'PERMISSION_DENIED' } });
      let json;
      try { json = JSON.parse(body); } catch { return send(400, { error: { code: 400, message: 'Invalid JSON payload', status: 'INVALID_ARGUMENT' } }); }
      const parts = (json.contents || []).flatMap(c => c.parts || []);
      const hasFile = parts.some(p => p.inlineData || p.fileData);
      const text = parts.map(p => p.text || '').join('\n');
      const doc = (text.match(/<document>\n([\s\S]*)\n<\/document>/) || [])[1] || '';
      requests.push({ model: m[1], keyHeader: true, hasFile, jsonMode: json.generationConfig?.responseMimeType === 'application/json', hasSchema: !!json.generationConfig?.responseSchema, chars: doc.length });
      if (hasFile) return send(400, { error: { code: 400, message: 'Test stand-in: file data must not be sent', status: 'INVALID_ARGUMENT' } });
      if (json.generationConfig?.responseMimeType !== 'application/json') return send(400, { error: { code: 400, message: 'Test stand-in: JSON output mode expected', status: 'INVALID_ARGUMENT' } });
      const answer = JSON.stringify(modelAnswer(doc));
      const promptTokens = Math.ceil(text.length / 4);
      const outTokens = Math.ceil(answer.length / 4);
      send(200, {
        candidates: [{ content: { parts: [{ text: answer }], role: 'model' }, finishReason: 'STOP', index: 0 }],
        usageMetadata: { promptTokenCount: promptTokens, candidatesTokenCount: outTokens, totalTokenCount: promptTokens + outTokens },
        modelVersion: m[1],
        responseId: `fake-${requests.length}`,
      });
    });
  });
  return new Promise(resolve => server.listen(port, () => resolve({ server, requests, close: () => new Promise(r => server.close(r)) })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || 3015);
  await startFakeGemini(port);
  console.log(`fake Gemini on http://localhost:${port}`);
}
