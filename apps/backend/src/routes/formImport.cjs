'use strict';

/**
 * "Upload a document, get a draft form" for the Form CMS.
 *
 * POST /api/form-cms/import   (admin / super admin)   multipart: file, category?, title?
 *   1. checks the file by its first bytes (PDF, .docx, JPG, PNG; 10 MB at most);
 *   2. takes its text (PDF text layer, Word XML, or Document AI OCR for scans when switched on);
 *   3. a form reader (FORM_AI_PROVIDER: mock | gemini) turns the text into a draft;
 *   4. the draft is cleaned into a form-engine schema and checked with the engine's own checks;
 *   5. it is saved as a NEW form whose only revision is a draft: never published, and never
 *      written over an existing form (the definition is created, not set).
 * The file lives only in memory for the request and is never stored. Each reader call is
 * recorded in document-ai-usage (provider, model, tokens) like the Document AI reads.
 */

const crypto = require('node:crypto');
const multer = require('multer');
const policy = require('../../server-utils/formCmsPolicy.cjs');
const { extractText, FormImportError, MAX_FILE_BYTES } = require('../../server-utils/formImport/extractText.cjs');
const { draftFromText, providerName } = require('../../server-utils/formImport/providers.cjs');
const { draftToSchema, repairWithLint } = require('../../server-utils/formImport/toSchema.cjs');
const { trackDocumentAiCall } = require('../../server-utils/documentAiUsage.cjs');

const CATEGORIES = new Set(['claims', 'kyc', 'cdd', 'nfiu', 'identity', 'other']);
const FORM_ID = /^[a-z0-9][a-z0-9-]{1,80}$/;

function slug(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '') || 'imported-form';
}

const newFormId = (title) => `${slug(title)}-${crypto.randomBytes(3).toString('hex')}`;

const safeFileName = (name) => String(name || 'document').normalize('NFKC').replace(/[^\w. -]/g, '_').slice(-120);

module.exports = function register(app, ctx) {
  const { db, requireAuth, requireRole, logAction, rateLimit } = ctx;
  const { engine } = policy;
  const defs = db.collection('formDefinitions');

  const perHour = Math.max(1, parseInt(process.env.FORM_AI_IMPORTS_PER_HOUR, 10) || 20);
  const importLimiter = rateLimit({
    name: 'form-cms-import',
    windowMs: 60 * 60 * 1000,
    max: perHour,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `uid:${req.user && req.user.uid}`,
    message: { error: `You can read up to ${perHour} documents an hour. Try again later.` },
  });

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 5, parts: 8 } });
  const receiveFile = (req, res, next) => upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'The file is larger than 10 MB. Try a smaller scan or split the form.' });
    return res.status(400).json({ error: 'Send one file in the "file" field.' });
  });

  app.post('/api/form-cms/import', requireAuth, requireRole('admin', 'super admin'), importLimiter, receiveFile, async (req, res) => {
    const file = req.file;
    const category = CATEGORIES.has(req.body && req.body.category) ? req.body.category : 'other';
    const userId = req.user.uid;
    let provider = null;
    try {
      provider = providerName();
      if (!file) throw new FormImportError('Choose a file to read.');
      const { text, type, method } = await extractText(file.buffer, { db, userId });
      if (!text || text.replace(/\s/g, '').length < 10) throw new FormImportError('We couldn\'t find any questions in this document.', 422, 'NO_TEXT');

      let result;
      try {
        result = await draftFromText(text);
      } catch (e) {
        await trackDocumentAiCall(db, { documentType: 'form-import-reader', mimeType: type, success: false, userId, provider, model: null, ...(e.usage || {}) });
        throw e;
      }
      await trackDocumentAiCall(db, {
        documentType: 'form-import-reader', mimeType: type, success: true, userId,
        provider: result.provider, model: result.model, inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens,
      });

      const title = String((req.body && req.body.title) || '').trim().slice(0, 120) || (result.draft && result.draft.title);
      let formId = newFormId(title);
      const { schema, uncertain, notes } = draftToSchema(result.draft, { formId, category, title });
      if (result.truncated) notes.push('The document was long, so only its first part was read. Check nothing is missing at the end.');
      if (!schema.sections.some(s => s.fields.length)) throw new FormImportError('We couldn\'t find any questions in this document.', 422, 'NO_QUESTIONS');

      // The engine's own checks: shape, then rules (a rule that fails is removed and listed as unsure).
      const shape = policy.shapeErrors(schema);
      const left = shape.length ? [] : repairWithLint(schema, uncertain, engine.lintSchema);
      if (shape.length || left.length) {
        return res.status(422).json({ error: 'The draft did not pass the form checks.', problems: [...shape, ...left.map(i => `${i.path}: ${i.message}`)] });
      }

      const now = new Date().toISOString();
      const importInfo = {
        fileName: safeFileName(file.originalname), fileType: type, method, provider: result.provider, model: result.model,
        uncertain: uncertain.slice(0, 200), notes: notes.slice(0, 20), importedAt: now, importedBy: userId,
      };
      // A new id every time; create() fails if it exists, so an existing form is never touched.
      let saved = false;
      for (let attempt = 0; attempt < 3 && !saved; attempt++) {
        if (attempt) { formId = newFormId(title); schema.id = formId; schema.route = `/forms/${formId}`; }
        if (!FORM_ID.test(formId)) throw new FormImportError('Could not make a form id from the title.', 422);
        const defRef = defs.doc(formId);
        const batch = db.batch();
        batch.create(defRef, {
          formId, title: schema.title, category, collection: schema.collection, route: schema.route,
          draftRevision: 1, draftSeq: 1, publishedRevision: null, updatedAt: now, updatedBy: userId,
          origin: 'document-import', standalone: true, importInfo,
        });
        batch.create(defRef.collection('revisions').doc('1'), {
          formId, revision: 1, status: 'draft', schema, changeNote: `Drafted from ${importInfo.fileName}`,
          createdBy: userId, createdAt: now, updatedBy: userId, updatedAt: now, approvedBy: null, approvedRevisionHash: null,
        });
        try { await batch.commit(); saved = true; } catch (e) { if (e && (e.code === 6 || /ALREADY_EXISTS/.test(String(e.message)))) continue; throw e; }
      }
      if (!saved) throw new FormImportError('Could not save the draft. Try again.', 500);

      const fields = schema.sections.reduce((n, s) => n + s.fields.length, 0);
      logAction({
        action: 'form-imported-from-document', actorUid: userId, actorEmail: req.user.email, actorRole: req.user.role,
        targetType: 'form', targetId: formId, details: { fileType: type, method, provider: result.provider, model: result.model, fields, unsure: uncertain.length },
      }).catch(() => {});
      res.status(201).json({ formId, revision: 1, title: schema.title, fields, uncertain, notes, provider: result.provider, method });
    } catch (e) {
      const status = e && Number.isInteger(e.status) ? e.status : 500;
      if (status >= 500 && !(e && e.code)) console.error('[FormImport] failed:', e && e.message);
      res.status(status).json({ error: status === 500 && !(e && e.code) ? 'Could not read the document. Try again.' : e.message, code: e && e.code });
    } finally {
      // Nothing of the upload is kept once the request ends.
      if (file) file.buffer = null;
    }
  });
};
