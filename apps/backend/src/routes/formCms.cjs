'use strict';

/**
 * Form CMS API. Firestore layout (server-only; clients have no direct access):
 *   formDefinitions/{formId}                    { formId, title, category, collection, route,
 *                                                 publishedRevision, draftRevision, updatedAt, updatedBy }
 *   formDefinitions/{formId}/revisions/{n}      FormRevision (published ones are never modified)
 *
 * GET  /api/form-cms/public/:formId            published schema for the customer page (no auth)
 * GET  /api/form-cms                           list (staff); first adds any existing form not in the CMS yet
 * GET  /api/form-cms/:formId                   definition, draft, published, history (staff)
 * PUT  /api/form-cms/:formId/draft             save draft; returns lint issues and changes vs live
 * POST /api/form-cms/:formId/approve           second-person approval (KYC/CDD/NFIU/identity)
 * POST /api/form-cms/:formId/publish           publish the draft (admins)
 * POST /api/form-cms/:formId/restore/:rev      copy an old revision into the draft
 * POST /api/form-cms/:formId/validate          validate answers with the published schema
 * POST /api/form-cms/public/:formId/submit     answers to a stand-alone CMS form (one made in the CMS,
 *                                              e.g. imported from a document; no legacy page)
 * POST /api/form-cms/import                    see formImport.cjs
 *
 * Nothing here changes how existing forms submit: each legacy form keeps its code path until it is
 * switched over deliberately.
 */

const policy = require('../../server-utils/formCmsPolicy.cjs');
const claimLifecycle = require('../lib/claimLifecycle.cjs');
const uploadRegistry = require('../../server-utils/uploadRegistry.cjs');

const { ROLE_SETS } = require('../middleware/roleSets.cjs');
const STAFF = ROLE_SETS.claims;
const FORM_ID = /^[a-z0-9][a-z0-9-]{1,80}$/;
const MAX_SCHEMA_BYTES = 512 * 1024;

module.exports = function register(app, ctx) {
  const { db, requireAuth, requireRole, logAction, rateLimit, guestProtection, admin, optionalAuth } = ctx;
  const cms = require('../../server-utils/cmsSubmissions.cjs');
  const { engine } = policy;
  const defs = db.collection('formDefinitions');
  const revs = (formId) => defs.doc(formId).collection('revisions');
  const now = () => new Date().toISOString();

  const badId = (req, res) => {
    if (FORM_ID.test(req.params.formId)) return false;
    res.status(400).json({ error: 'Invalid form id' });
    return true;
  };

  const audit = (req, action, formId, details) => logAction({
    action, actorUid: req.user.uid, actorEmail: req.user.email, actorRole: req.user.role,
    targetType: 'form', targetId: formId, details,
  }).catch(() => {});

  async function load(formId) {
    const def = await defs.doc(formId).get();
    if (!def.exists) return null;
    const d = def.data();
    const [draft, published] = await Promise.all([
      d.draftRevision ? revs(formId).doc(String(d.draftRevision)).get() : null,
      d.publishedRevision ? revs(formId).doc(String(d.publishedRevision)).get() : null,
    ]);
    return { def: d, draft: draft && draft.exists ? draft.data() : null, published: published && published.exists ? published.data() : null };
  }

  async function publishedSchemas(formId) {
    const snap = await revs(formId).where('status', 'in', ['published', 'archived']).get();
    return snap.docs.map(d => d.data().schema);
  }

  // Customer page: published schema only. Strips internal references.
  app.get('/api/form-cms/public/:formId', async (req, res) => {
    if (badId(req, res)) return;
    try {
      const f = await load(req.params.formId);
      if (!f || !f.published) return res.status(404).json({ error: 'Form not found' });
      const schema = JSON.parse(JSON.stringify(f.published.schema, (k, v) => (k === 'sourceRef' ? undefined : v)));
      // Revalidate every time: a publish must reach the next visitor, and the server checks a
      // submission against the current published revision.
      res.set('Cache-Control', 'no-cache');
      res.json({ formId: f.def.formId, revision: f.published.revision, schema });
    } catch (e) {
      res.status(500).json({ error: 'Could not load the form' });
    }
  });

  // The existing forms (converted from the old form code, src/formEngine/seed) are added to the CMS
  // as draft revision 1 the first time the list is opened, so staff see every form without a setup
  // step. Nothing is published, so no customer page changes; forms already in the CMS are left alone.
  let existingLoaded = null;
  async function addExistingForms() {
    const seeds = require('../lib/formSeeds.generated.json');
    const present = new Set((await defs.select().get()).docs.map(d => d.id));
    let created = 0;
    for (const rev of seeds) {
      if (present.has(rev.formId) || !FORM_ID.test(rev.formId)) continue;
      const defRef = defs.doc(rev.formId);
      const at = now();
      const made = await db.runTransaction(async (tx) => {
        if ((await tx.get(defRef)).exists) return false;
        tx.set(revs(rev.formId).doc('1'), { ...rev, revision: 1, status: 'draft', createdAt: at, updatedAt: at, updatedBy: 'migration' });
        tx.set(defRef, {
          formId: rev.formId, title: rev.schema.title, category: rev.schema.category, collection: rev.schema.collection,
          route: rev.schema.route, draftRevision: 1, publishedRevision: null, updatedAt: at, updatedBy: 'migration',
        });
        return true;
      });
      if (made) created++;
    }
    if (created) logAction({ action: 'form_cms_existing_forms_added', actorUid: 'system', targetType: 'form', targetId: 'all', details: { created } }).catch(() => {});
  }

  app.get('/api/form-cms', requireAuth, requireRole(...STAFF), async (req, res) => {
    // Once per server start; a failure is retried on the next visit and never blocks the list.
    if (!existingLoaded) existingLoaded = addExistingForms().catch(() => { existingLoaded = null; });
    await existingLoaded;
    const snap = await defs.get();
    const forms = snap.docs.map(d => d.data()).filter(d => policy.canEdit(req.user.role, d.category) || policy.canPublish(req.user.role));
    res.json({ forms });
  });

  app.get('/api/form-cms/:formId', requireAuth, requireRole(...STAFF), async (req, res) => {
    if (badId(req, res)) return;
    const f = await load(req.params.formId);
    if (!f) return res.status(404).json({ error: 'Form not found' });
    if (!policy.canEdit(req.user.role, f.def.category) && !policy.canPublish(req.user.role)) return res.status(403).json({ error: 'Not your form area' });
    const history = (await revs(req.params.formId).orderBy('revision', 'desc').limit(50).get()).docs
      .map(d => { const r = d.data(); return { revision: r.revision, status: r.status, changeNote: r.changeNote, createdBy: r.createdBy, createdAt: r.createdAt, publishedBy: r.publishedBy, publishedAt: r.publishedAt, approvedBy: r.approvedBy }; });
    const changes = f.draft && f.published ? engine.diffSchemas(f.published.schema, f.draft.schema) : [];
    const issues = f.draft ? [...engine.lintSchema(f.draft.schema), ...policy.live.liveKeyIssues(req.params.formId, f.draft.schema)] : [];
    // live: the customer page is drawn from the published schema, so publishing changes what customers see.
    res.json({ ...f, history, changes, issues, live: policy.live.isLiveForm(req.params.formId) });
  });

  app.put('/api/form-cms/:formId/draft', requireAuth, requireRole(...STAFF), async (req, res) => {
    if (badId(req, res)) return;
    const { formId } = req.params;
    const { schema, changeNote, baseRevision, baseSeq } = req.body || {};
    if (Buffer.byteLength(JSON.stringify(schema || {})) > MAX_SCHEMA_BYTES) return res.status(413).json({ error: 'Form is too large' });
    const shape = policy.shapeErrors(schema);
    if (shape.length) return res.status(422).json({ error: 'Form is not valid', problems: shape });
    if (schema.id !== formId) return res.status(422).json({ error: 'Form id does not match' });

    try {
      const result = await db.runTransaction(async (tx) => {
        const defRef = defs.doc(formId);
        const defSnap = await tx.get(defRef);
        const def = defSnap.exists ? defSnap.data() : null;
        const category = def ? def.category : schema.category;
        if (!policy.canEdit(req.user.role, category)) return { status: 403, body: { error: 'Not your form area' } };
        if (def && schema.category !== def.category && !policy.canPublish(req.user.role)) return { status: 403, body: { error: 'Only admins can move a form to another area' } };
        // Optimistic concurrency. draftSeq goes up on every save, so two people editing the same
        // draft can't overwrite each other; baseRevision catches a draft published or restored meanwhile.
        const seq = (def && def.draftSeq) || 0;
        const stale = def && ((baseRevision !== undefined && baseRevision !== (def.draftRevision || null))
          || (baseSeq !== undefined && def.draftRevision && baseSeq !== seq));
        if (stale) return { status: 409, body: { error: 'Someone else changed this form. Reload to see their changes.' } };
        let n = def && def.draftRevision;
        const existing = n ? (await tx.get(revs(formId).doc(String(n)))).data() : null;
        if (!n) {
          const last = await tx.get(revs(formId).orderBy('revision', 'desc').limit(1));
          n = last.empty ? 1 : last.docs[0].data().revision + 1;
        }
        const revision = {
          formId, revision: n, status: 'draft', schema, changeNote: String(changeNote || '').slice(0, 500),
          createdBy: existing ? existing.createdBy : req.user.uid, createdAt: existing ? existing.createdAt : now(),
          updatedBy: req.user.uid, updatedAt: now(),
          // Any edit voids an earlier approval.
          approvedBy: null, approvedRevisionHash: null,
        };
        tx.set(revs(formId).doc(String(n)), revision, { merge: false });
        tx.set(defRef, {
          formId, title: schema.title, category: def ? def.category : schema.category, collection: schema.collection, route: schema.route,
          draftRevision: n, draftSeq: seq + 1, publishedRevision: def ? def.publishedRevision || null : null, updatedAt: now(), updatedBy: req.user.uid,
        }, { merge: true });
        return { status: 200, body: { revision: n, seq: seq + 1 } };
      });
      if (result.status !== 200) return res.status(result.status).json(result.body);
      const pubs = await publishedSchemas(formId);
      const issues = [
        ...engine.lintSchema(schema),
        ...policy.lockedKeyViolations(pubs, schema),
        ...policy.live.liveKeyIssues(formId, schema),
      ];
      const changes = pubs.length ? engine.diffSchemas(pubs[pubs.length - 1], schema) : [];
      audit(req, 'form-draft-saved', formId, { revision: result.body.revision, changes: changes.length });
      res.json({ ...result.body, issues, changes });
    } catch (e) {
      res.status(500).json({ error: 'Could not save the draft' });
    }
  });

  app.post('/api/form-cms/:formId/approve', requireAuth, requireRole('compliance', 'admin', 'super admin'), async (req, res) => {
    if (badId(req, res)) return;
    const { formId } = req.params;
    const f = await load(formId);
    if (!f || !f.draft) return res.status(404).json({ error: 'No draft to approve' });
    const verdict = policy.canApprove(req.user.role, f.def.category, req.user.uid, f.draft);
    if (!verdict.ok) return res.status(403).json({ error: verdict.reason });
    await revs(formId).doc(String(f.draft.revision)).update({
      approvedBy: req.user.uid, approvedAt: now(), approvedRevisionHash: policy.hashSchema(f.draft.schema),
    });
    audit(req, 'form-draft-approved', formId, { revision: f.draft.revision });
    res.json({ ok: true });
  });

  app.post('/api/form-cms/:formId/publish', requireAuth, requireRole('admin', 'super admin'), async (req, res) => {
    if (badId(req, res)) return;
    const { formId } = req.params;
    try {
      const pubs = await publishedSchemas(formId);
      const result = await db.runTransaction(async (tx) => {
        const defRef = defs.doc(formId);
        const defSnap = await tx.get(defRef);
        if (!defSnap.exists || !defSnap.data().draftRevision) return { status: 404, body: { error: 'No draft to publish' } };
        const def = defSnap.data();
        const draftRef = revs(formId).doc(String(def.draftRevision));
        const draft = (await tx.get(draftRef)).data();
        const blocking = policy.publishChecks({ draft, publishedSchemas: pubs, publisherRole: req.user.role, publisherUid: req.user.uid });
        if (blocking.length) return { status: 422, body: { error: 'This form can\'t be published yet', problems: blocking } };
        if (def.publishedRevision) tx.update(revs(formId).doc(String(def.publishedRevision)), { status: 'archived' });
        tx.update(draftRef, { status: 'published', publishedBy: req.user.uid, publishedAt: now(), changeNote: String((req.body && req.body.changeNote) || draft.changeNote || '').slice(0, 500) });
        tx.update(defRef, { publishedRevision: def.draftRevision, draftRevision: null, updatedAt: now(), updatedBy: req.user.uid });
        return { status: 200, body: { published: def.draftRevision } };
      });
      if (result.status === 200) audit(req, 'form-published', formId, result.body);
      res.status(result.status).json(result.body);
    } catch (e) {
      res.status(500).json({ error: 'Could not publish' });
    }
  });

  app.post('/api/form-cms/:formId/restore/:rev', requireAuth, requireRole(...STAFF), async (req, res) => {
    if (badId(req, res)) return;
    const { formId } = req.params;
    const n = Number(req.params.rev);
    if (!Number.isInteger(n) || n < 1) return res.status(400).json({ error: 'Invalid revision' });
    const f = await load(formId);
    if (!f) return res.status(404).json({ error: 'Form not found' });
    if (!policy.canEdit(req.user.role, f.def.category)) return res.status(403).json({ error: 'Not your form area' });
    if (f.def.draftRevision) return res.status(409).json({ error: 'Discard or publish the current draft first' });
    const old = await revs(formId).doc(String(n)).get();
    if (!old.exists) return res.status(404).json({ error: 'Revision not found' });
    const last = await revs(formId).orderBy('revision', 'desc').limit(1).get();
    const next = last.docs[0].data().revision + 1;
    await revs(formId).doc(String(next)).set({
      formId, revision: next, status: 'draft', schema: old.data().schema, changeNote: `Restored from v${n}`,
      createdBy: req.user.uid, createdAt: now(), updatedBy: req.user.uid, updatedAt: now(),
    });
    await defs.doc(formId).update({ draftRevision: next, draftSeq: (f.def.draftSeq || 0) + 1, updatedAt: now(), updatedBy: req.user.uid });
    audit(req, 'form-revision-restored', formId, { from: n, draft: next });
    res.json({ revision: next });
  });

  // Validation with the same engine the browser uses. Public: customers submit as guests.
  app.post('/api/form-cms/:formId/validate', async (req, res) => {
    if (badId(req, res)) return;
    const f = await load(req.params.formId);
    if (!f || !f.published) return res.status(404).json({ error: 'Form not found' });
    const answers = (req.body && req.body.answers) || {};
    if (typeof answers !== 'object' || Array.isArray(answers)) return res.status(400).json({ error: 'Answers must be an object' });
    const errors = engine.validate(f.published.schema, answers);
    res.json({ ok: errors.length === 0, errors, revision: f.published.revision });
  });

  // Stand-alone forms (made in the CMS, with no hand-written page): the public page at
  // /forms/:formId posts here. Checked with the published schema; hidden answers are dropped;
  // stored in the collection for the form's area (server-utils/cmsSubmissions.cjs) with a ticket.
  const MAX_ANSWER_BYTES = 256 * 1024;
  const submitLimiter = rateLimit ? rateLimit({
    name: 'form-cms-public-submit', windowMs: 10 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many submissions. Please wait a few minutes and try again.' },
  }) : (req, res, next) => next();
  const humanCheck = guestProtection && guestProtection.requireHumanCheck ? guestProtection.requireHumanCheck : (req, res, next) => next();
  const bucketName = () => { try { return ctx.bucket && ctx.bucket.name; } catch { return null; } };

  /** Uploaded files are kept only as the reference the public upload returned for this form. */
  function cleanFiles(schema, answers, formId) {
    const prefix = `gs://${bucketName()}/cms-forms/`;
    const one = (v) => (v && typeof v === 'object' && typeof v.url === 'string' && v.url.startsWith(prefix)
      ? { name: String(v.name || '').slice(0, 200), size: Number(v.size) || 0, type: String(v.type || '').slice(0, 100), url: v.url } : null);
    for (const s of schema.sections) for (const f of s.fields) {
      if ((f.type !== 'file' && f.type !== 'files') || !(f.key in answers)) continue;
      const v = answers[f.key];
      if (Array.isArray(v)) answers[f.key] = v.map(one).filter(Boolean);
      else { const c = one(v); if (c) answers[f.key] = c; else delete answers[f.key]; }
    }
    return answers;
  }

  // The schema of any revision customers could have answered (published or archived), so a record
  // is always shown with the questions it was answered against.
  app.get('/api/form-cms/public/:formId/revisions/:rev', async (req, res) => {
    if (badId(req, res)) return;
    const n = Number(req.params.rev);
    if (!Number.isInteger(n) || n < 1) return res.status(400).json({ error: 'Invalid revision' });
    try {
      const snap = await revs(req.params.formId).doc(String(n)).get();
      if (!snap.exists || !['published', 'archived'].includes(snap.data().status)) return res.status(404).json({ error: 'Form not found' });
      const schema = JSON.parse(JSON.stringify(snap.data().schema, (k, v) => (k === 'sourceRef' ? undefined : v)));
      res.set('Cache-Control', 'private, max-age=300');
      res.json({ formId: req.params.formId, revision: n, schema });
    } catch (e) {
      res.status(500).json({ error: 'Could not load the form' });
    }
  });

  const maybeUser = optionalAuth || ((req, res, next) => next());
  app.post('/api/form-cms/public/:formId/submit', submitLimiter, maybeUser, humanCheck, async (req, res) => {
    if (badId(req, res)) return;
    const { formId } = req.params;
    try {
      const f = await load(formId);
      if (!f || !f.published || f.def.standalone !== true) return res.status(404).json({ error: 'Form not found' });
      const answers = (req.body && req.body.answers) || {};
      if (typeof answers !== 'object' || Array.isArray(answers)) return res.status(400).json({ error: 'Answers must be an object' });
      if (Buffer.byteLength(JSON.stringify(answers)) > MAX_ANSWER_BYTES) return res.status(413).json({ error: 'The answers are too large' });
      const schema = f.published.schema;
      const clean = cleanFiles(schema, engine.pruneHidden(schema, answers), formId);
      const errors = engine.validate(schema, clean);
      if (errors.length) return res.status(422).json({ error: 'Some answers need attention', errors, revision: f.published.revision });
      const FieldValue = admin && admin.firestore && admin.firestore.FieldValue;
      const stamp = () => (FieldValue ? FieldValue.serverTimestamp() : now());
      const collection = cms.collectionForCategory(f.def.category);
      let ticketId = cms.newTicketId();
      for (let i = 0; i < 5 && !(await db.collection(collection).where('ticketId', '==', ticketId).limit(1).get()).empty; i++) ticketId = cms.newTicketId();
      // Owner fields come from the verified sign-in only; a guest's record has no owner.
      const owner = req.user && req.user.uid ? {
        submittedBy: String(req.user.email || '').trim().toLowerCase() || null, submittedByUid: req.user.uid, userUid: req.user.uid,
      } : { submittedBy: null, submittedByUid: null, userUid: null };
      const record = {
        formId, formTitle: schema.title, formType: schema.title, category: f.def.category, cmsRevision: f.published.revision,
        answers: clean, email: cms.emailFromAnswers(schema, clean), ticketId, status: 'pending',
        submittedAt: stamp(), createdAt: stamp(), timestamp: stamp(), ...owner,
        // A claim form made in the CMS moves through the same claim steps as every other claim.
        ...(collection === cms.CMS_COLLECTION_BY_AREA.claims ? { claim: claimLifecycle.initialClaimBlock() } : {}),
      };
      const ref = db.collection(collection).doc();
      // Uploaded files in the answers are marked attached with the record, so the clean-up of
      // unattached uploads never deletes them (server-utils/uploadRegistry.cjs).
      await db.runTransaction(async (transaction) => {
        const attachUploads = await uploadRegistry.prepareAttach(transaction, db, uploadRegistry.referencedObjects(clean, bucketName()));
        transaction.set(ref, record);
        attachUploads({ collection, id: ref.id }, FieldValue);
      });
      res.status(201).json({ ok: true, id: ref.id, ticketId, collection, revision: f.published.revision });
    } catch (e) {
      res.status(500).json({ error: 'Could not send the form. Please try again.' });
    }
  });

  // Exposed for the submission path once a form is switched to the CMS.
  ctx.formCms = {
    /**
     * Required answers missing from a submission to a live engine form, judged by the schema the
     * customer page shows: the published revision, or the bundled one while nothing is published.
     * Presence only (the pages send dates as text). Returns null for other forms.
     */
    async missingRequired(formType, formData) {
      const formId = policy.live.formIdForType(formType);
      if (!formId) return null;
      const f = await load(formId);
      const schema = (f && f.published && f.published.schema) || policy.live.baselineSchema(formId);
      return { formId, revision: f && f.published ? f.published.revision : null, missing: engine.missingRequired(schema, formData || {}) };
    },
    async validateSubmission(formId, answers) {
      const f = await load(formId);
      if (!f || !f.published) return null;
      const errors = engine.validate(f.published.schema, answers);
      return { errors, revision: f.published.revision, clean: engine.pruneHidden(f.published.schema, answers) };
    },
  };
};
