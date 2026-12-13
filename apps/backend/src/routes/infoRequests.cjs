'use strict';

/**
 * "Request more information" (rules in server-utils/infoRequests.cjs).
 *
 * Staff (only those who may open the submission: src/lib/formAccess.cjs):
 *   GET  /api/info-requests/:collection/:id/fields    the form's questions, current recipient, history
 *   POST /api/info-requests/:collection/:id           { fields: [key], custom: [{label,type,required}], message }
 *   POST /api/info-requests/:collection/:id/seen      clears the "information received" badge
 *   POST /api/info-requests/item/:requestId/cancel    { reason? }
 *   POST /api/info-requests/item/:requestId/remind    new link (the old one stops working), new email
 *   GET  /api/info-requests/item/:requestId/files/:fileId          a file the person uploaded
 *   GET  /api/info-requests/item/:requestId/previous/:key          the file an upload replaced
 *
 * The person who sent the submission, by the emailed link (no sign-in):
 *   GET  /api/public/info-requests/:token             what was asked, current answers filled in
 *   POST /api/public/info-requests/:token/files       one upload (checked by its first bytes)
 *   POST /api/public/info-requests/:token             { answers }
 * or signed in as the owner, from their dashboard:
 *   GET  /api/my-info-requests                       open requests on their submissions
 *   GET|POST /api/my-info-requests/:requestId, POST .../files
 *
 * Every step is written to the event log. Requests live in `info-requests` (server-only).
 */
const path = require('path');
const ir = require('../../server-utils/infoRequests.cjs');
const lifecycle = require('../lib/claimLifecycle.cjs');
const engine = require('../lib/formEngine.generated.cjs');
const { staffCanAccessCollection, customerOwnsSubmission, CLAIM_COLLECTIONS } = require('../lib/formAccess.cjs');
const { recipientOf, formLabel } = require('../../server-utils/decisionEmail.cjs');
const { isCmsSubmissionCollection, CMS_COLLECTION_BY_AREA } = require('../../server-utils/cmsSubmissions.cjs');
const { verifiedFileType } = require('../../server-utils/fileSignature.cjs');

const ID = /^[A-Za-z0-9_-]{1,128}$/;

module.exports = function register(app, ctx) {
  const {
    db, admin, getStorage, multer, uuidv4, rateLimit, requireAuth, requireClaims, sensitiveOperationLimiter,
    validateCollectionName, logAction, getUserDetailsForLogging, sendEmail, normalizeRole, buildAdminSubmissionDeepLink,
    publicUploadLimiter,
  } = ctx;
  const now = () => (typeof ctx.now === 'function' ? ctx.now() : Date.now());
  const frontendUrl = () => String(process.env.FRONTEND_URL || 'https://nemforms.com').replace(/\/+$/, '');
  const serverTime = () => (admin && admin.firestore && admin.firestore.FieldValue ? admin.firestore.FieldValue.serverTimestamp() : new Date());
  const requests = () => db.collection(ir.COLLECTION);
  const passThrough = (req, res, next) => next();
  const limiter = sensitiveOperationLimiter || passThrough;

  const publicLimiter = rateLimit ? rateLimit({
    name: 'info-request-public',
    windowMs: 15 * 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a few minutes and try again.' },
  }) : passThrough;
  const uploadLimiter = publicUploadLimiter || publicLimiter;

  const receive = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: ir.MAX_FILE_BYTES, files: 1, fields: 5, parts: 8 },
  }).single('file');
  const receiveFile = (req, res, next) => receive(req, res, (err) => {
    if (!err) return next();
    const tooBig = err && err.code === 'LIMIT_FILE_SIZE';
    return res.status(tooBig ? 413 : 400).json({
      error: tooBig ? 'File too large' : 'File not accepted',
      message: tooBig ? 'This file is larger than 10 MB. Choose a smaller file.' : 'This file could not be read. Choose another file.',
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------------------------

  function checkCollection(collection) {
    if (!ID.test(String(collection || ''))) return false;
    try {
      validateCollectionName(collection);
      return true;
    } catch {
      return false;
    }
  }

  async function actorOf(req) {
    const details = await Promise.resolve(getUserDetailsForLogging ? getUserDetailsForLogging(req.user.uid) : {}).catch(() => ({}));
    const name = details && details.displayName && details.displayName !== 'Unknown' ? details.displayName : req.user.name || req.user.email || 'Staff';
    return { uid: req.user.uid, name, email: req.user.email || details.email || null, role: normalizeRole ? normalizeRole(req.user.role) : req.user.role };
  }

  function log(req, action, actor, targetType, targetId, details) {
    if (!logAction) return;
    Promise.resolve(logAction({
      action,
      actorUid: actor.uid || 'customer',
      actorDisplayName: actor.name || 'Customer',
      actorEmail: actor.email || null,
      actorRole: actor.role || 'customer',
      targetType,
      targetId: String(targetId),
      details,
      ipMasked: req.ipData?.masked,
      ipHash: req.ipData?.hash,
      rawIP: req.ipData?.raw,
      userAgent: req.headers['user-agent'] || 'Unknown',
      meta: { collection: targetType, documentId: String(targetId) },
    })).catch((error) => console.error(`Failed to log ${action}:`, error.message));
  }

  /** Sends one email; true only when it really went (the allow-list wrapper reports a drop). */
  async function deliver(to, mail) {
    try {
      const info = await sendEmail(to, mail.subject, mail);
      return !(info && info.suppressed);
    } catch (error) {
      console.error('Information request email not sent:', error.message);
      return false;
    }
  }

  /** The questions of a submission: the Form CMS revision it was answered with, or the bundled form. */
  async function schemaFor(collection, record) {
    if (isCmsSubmissionCollection(collection)) {
      if (!record.formId || !record.cmsRevision) return null;
      const snap = await db.collection('formDefinitions').doc(String(record.formId)).collection('revisions').doc(String(record.cmsRevision)).get();
      return snap.exists ? snap.data().schema : null;
    }
    return ir.bundledSchemaFor(collection, record);
  }

  const titleOf = (collection, record, schema) => String(record.formTitle || record.formType || (schema && schema.title) || formLabel(collection)).slice(0, 120);
  const referenceOf = (record, id) => String(record.ticketId || id);

  /** Loads a submission a staff member may open; answers the request itself when they may not. */
  async function staffSubmission(req, res) {
    const { collection, id } = req.params;
    if (!checkCollection(collection) || !ID.test(String(id))) {
      res.status(400).json({ error: 'Unknown submission' });
      return null;
    }
    if (!staffCanAccessCollection(req.user, collection)) {
      res.status(403).json({ error: 'You cannot open this kind of submission, so you cannot ask for information on it.' });
      return null;
    }
    const ref = db.collection(collection).doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Submission not found' });
      return null;
    }
    return { ref, collection, id: String(id), record: snap.data(), cms: isCmsSubmissionCollection(collection) };
  }

  async function historyOf(collection, id) {
    const snap = await requests().where('collection', '==', collection).where('submissionId', '==', id).get();
    return snap.docs.map((d) => ir.staffView(d.id, d.data(), now())).sort((a, b) => b.createdAt - a.createdAt);
  }

  /** The short summary kept on the submission, read by the staff tables for their badge. */
  function summaryFor(list, extra = {}) {
    const open = list.filter((r) => r.state === 'waiting');
    const latest = list[0] || null;
    return {
      status: open.length ? 'waiting' : latest ? latest.state : null,
      openCount: open.length,
      latestId: latest ? latest.id : null,
      updatedAt: now(),
      ...extra,
    };
  }

  /** A claim's history gets a line the customer and staff both see, and who the claim waits on. */
  /** Claims (hand-written, form-engine and Form CMS) get a line in their status history. */
  const isClaimCollection = (collection) => CLAIM_COLLECTIONS.has(collection) || collection === CMS_COLLECTION_BY_AREA.claims;
  function claimWithEntry(collection, record, label, note, actor, waitingOn) {
    if (!isClaimCollection(collection)) return null;
    let block = record.claim;
    if (!block || !lifecycle.isValidStep(block.step)) {
      // A claim from before the lifecycle: start where its legacy status puts it, as a status change would.
      const step = lifecycle.stepFromLegacyStatus(record.status);
      block = { ...lifecycle.initialClaimBlock(now()), step, stage: lifecycle.STEPS[step].stage, history: [] };
    }
    return {
      ...block,
      waitingOn: waitingOn || lifecycle.STEPS[block.step].waitingOn,
      history: [...(block.history || []), { step: block.step, stage: block.stage, at: now(), byUid: actor.uid || null, byName: actor.name || 'Customer', label, note: String(note || '').slice(0, 2000), customerVisible: true, event: 'info_request' }],
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Staff
  // ---------------------------------------------------------------------------------------------

  app.get('/api/info-requests/:collection/:id/fields', requireAuth, requireClaims, async (req, res) => {
    try {
      const sub = await staffSubmission(req, res);
      if (!sub) return;
      const schema = await schemaFor(sub.collection, sub.record);
      const fields = ir.requestableFields(schema).map(({ field, ...rest }) => ({ ...rest, answered: !isBlankAnswer(ir.readAnswer(sub.record, rest.key, sub.cms)) }));
      const { email } = recipientOf(sub.record);
      res.json({
        formTitle: titleOf(sub.collection, sub.record, schema),
        fields,
        customTypes: Object.entries(ir.CUSTOM_TYPES).map(([value, spec]) => ({ value, label: spec.label })),
        recipientEmail: email,
        expiryDays: ir.EXPIRY_DAYS,
        requests: await historyOf(sub.collection, sub.id),
      });
    } catch (error) {
      console.error('Loading information request fields failed:', error.message);
      res.status(500).json({ error: 'Could not load the questions of this submission' });
    }
  });

  app.post('/api/info-requests/:collection/:id', requireAuth, requireClaims, limiter, async (req, res) => {
    try {
      const sub = await staffSubmission(req, res);
      if (!sub) return;
      const body = req.body || {};
      const checked = ir.checkMessage(body.message);
      if (!checked.ok) return res.status(400).json({ error: checked.error });
      const schema = await schemaFor(sub.collection, sub.record);
      const built = ir.buildItems({ fields: ir.requestableFields(schema), picked: body.fields, custom: body.custom });
      if (!built.ok) return res.status(400).json({ error: built.error });
      const { email, name } = recipientOf(sub.record);
      if (!email) return res.status(422).json({ error: 'This submission has no email address, so nobody can be asked.' });

      const actor = await actorOf(req);
      const token = ir.newToken();
      const at = now();
      const request = {
        collection: sub.collection,
        submissionId: sub.id,
        formTitle: titleOf(sub.collection, sub.record, schema),
        reference: referenceOf(sub.record, sub.id),
        recipientEmail: email.toLowerCase(),
        recipientName: name || null,
        message: checked.message,
        items: built.items,
        status: 'waiting',
        tokenHash: ir.hashToken(token),
        expiresAt: ir.expiryFrom(at),
        createdAt: at,
        createdBy: actor,
        reminders: [],
        uploads: [],
        answers: [],
        emailSent: null,
      };
      const reqRef = requests().doc();
      await reqRef.set(request);

      const mail = ir.requestEmail({ name, formTitle: request.formTitle, reference: request.reference, message: request.message, items: request.items, url: `${frontendUrl()}/respond/${token}`, expiresAt: request.expiresAt });
      const emailSent = await deliver(email, mail);
      await reqRef.update({ emailSent });

      const list = await historyOf(sub.collection, sub.id);
      const update = { infoRequest: summaryFor(list, { seenAt: null }) };
      const claim = claimWithEntry(sub.collection, sub.record, 'Information requested', `We asked for: ${request.items.map((i) => i.label).join(', ')}`, actor, 'customer');
      if (claim) update.claim = claim;
      await sub.ref.update(update);

      log(req, 'info-request-sent', actor, sub.collection, sub.id, { requestId: reqRef.id, items: request.items.map((i) => i.label), emailSent });
      res.status(201).json({ success: true, emailSent, request: ir.staffView(reqRef.id, { ...request, emailSent }, now()), requests: list, infoRequest: update.infoRequest, claim: claim || undefined });
    } catch (error) {
      console.error('Creating an information request failed:', error.message);
      res.status(500).json({ error: 'The request was not sent. Try again.' });
    }
  });

  app.post('/api/info-requests/:collection/:id/seen', requireAuth, requireClaims, async (req, res) => {
    try {
      const sub = await staffSubmission(req, res);
      if (!sub) return;
      const current = sub.record.infoRequest;
      if (current && current.status === 'answered' && !current.seenAt) {
        await sub.ref.update({ 'infoRequest.seenAt': now() });
      }
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: 'Could not update the submission' });
    }
  });

  /** Loads a request and its submission for a staff member who may open that submission. */
  async function staffRequest(req, res) {
    const { requestId } = req.params;
    if (!ID.test(String(requestId))) {
      res.status(400).json({ error: 'Unknown request' });
      return null;
    }
    const ref = requests().doc(String(requestId));
    const snap = await ref.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Request not found' });
      return null;
    }
    const request = snap.data();
    if (!staffCanAccessCollection(req.user, request.collection)) {
      res.status(403).json({ error: 'You cannot open this kind of submission.' });
      return null;
    }
    return { ref, id: snap.id, request, subRef: db.collection(request.collection).doc(String(request.submissionId)) };
  }

  app.post('/api/info-requests/item/:requestId/cancel', requireAuth, requireClaims, limiter, async (req, res) => {
    try {
      const found = await staffRequest(req, res);
      if (!found) return;
      const actor = await actorOf(req);
      const reason = String((req.body && req.body.reason) || '').trim().slice(0, 1000) || null;
      let outcome = null;
      await db.runTransaction(async (t) => {
        const fresh = (await t.get(found.ref)).data();
        const state = ir.stateOf(fresh, now());
        if (state !== 'waiting' && state !== 'expired') {
          outcome = { status: 409, error: `This request is already ${state === 'answered' ? 'answered' : 'cancelled'}.` };
          return;
        }
        t.update(found.ref, { status: 'cancelled', cancelledAt: now(), cancelledBy: actor, cancelReason: reason });
      });
      if (outcome) return res.status(outcome.status).json({ error: outcome.error });

      const subSnap = await found.subRef.get();
      const list = await historyOf(found.request.collection, found.request.submissionId);
      const update = { infoRequest: summaryFor(list) };
      if (subSnap.exists) {
        const stillOpen = list.some((r) => r.state === 'waiting');
        const claim = claimWithEntry(found.request.collection, subSnap.data(), 'Information request cancelled', reason || '', actor, stillOpen ? 'customer' : null);
        if (claim) update.claim = claim;
        await found.subRef.update(update);
      }
      log(req, 'info-request-cancelled', actor, found.request.collection, found.request.submissionId, { requestId: found.id, reason });
      res.json({ success: true, requests: list, infoRequest: update.infoRequest, claim: update.claim });
    } catch (error) {
      console.error('Cancelling an information request failed:', error.message);
      res.status(500).json({ error: 'The request was not cancelled. Try again.' });
    }
  });

  app.post('/api/info-requests/item/:requestId/remind', requireAuth, requireClaims, limiter, async (req, res) => {
    try {
      const found = await staffRequest(req, res);
      if (!found) return;
      const state = ir.stateOf(found.request, now());
      if (state !== 'waiting' && state !== 'expired') return res.status(409).json({ error: `This request is already ${state === 'answered' ? 'answered' : 'cancelled'}.` });
      const lastReminder = (found.request.reminders || []).slice(-1)[0];
      if (lastReminder && now() - lastReminder.at < 60 * 1000) return res.status(429).json({ error: 'A reminder was sent less than a minute ago.' });
      const actor = await actorOf(req);
      const token = ir.newToken();
      const expiresAt = ir.expiryFrom(now());
      const r = found.request;
      const mail = ir.requestEmail({ name: r.recipientName, formTitle: r.formTitle, reference: r.reference, message: r.message, items: r.items, url: `${frontendUrl()}/respond/${token}`, expiresAt, reminder: true });
      // The new link replaces the old one before the email goes, so only the newest link works.
      await found.ref.update({ tokenHash: ir.hashToken(token), expiresAt });
      const emailSent = await deliver(r.recipientEmail, mail);
      await found.ref.update({ reminders: [...(r.reminders || []), { at: now(), byUid: actor.uid, byName: actor.name, emailSent }] });
      const list = await historyOf(r.collection, r.submissionId);
      await found.subRef.update({ infoRequest: summaryFor(list) }).catch(() => {});
      log(req, 'info-request-reminder', actor, r.collection, r.submissionId, { requestId: found.id, emailSent });
      res.json({ success: true, emailSent, requests: list });
    } catch (error) {
      console.error('Sending an information request reminder failed:', error.message);
      res.status(500).json({ error: 'The reminder was not sent. Try again.' });
    }
  });

  async function streamObject(res, objectPath) {
    const bucket = getStorage().bucket();
    const name = resolveObject(objectPath, bucket.name);
    if (!name) return res.status(404).json({ error: 'File not found' });
    const file = bucket.file(name);
    const [exists] = await file.exists();
    if (!exists) return res.status(404).json({ error: 'File not found' });
    const [metadata] = await file.getMetadata();
    const safeName = (name.split('/').pop() || 'document').replace(/[\r\n"\\]/g, '_').slice(0, 180);
    res.set({
      'Content-Type': metadata.contentType || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${safeName}"`,
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    });
    file.createReadStream().on('error', () => { if (!res.headersSent) res.status(500).end(); else res.destroy(); }).pipe(res);
  }

  app.get('/api/info-requests/item/:requestId/files/:fileId', requireAuth, requireClaims, async (req, res) => {
    try {
      const found = await staffRequest(req, res);
      if (!found) return;
      const upload = (found.request.uploads || []).find((u) => u.fileId === req.params.fileId);
      const used = (found.request.answers || []).some((a) => (a.files || []).some((f) => f.fileId === req.params.fileId));
      if (!upload || !used) return res.status(404).json({ error: 'File not found' });
      return streamObject(res, upload.path);
    } catch (error) {
      if (!res.headersSent) res.status(500).json({ error: 'Download failed' });
    }
  });

  app.get('/api/info-requests/item/:requestId/previous/:key', requireAuth, requireClaims, async (req, res) => {
    try {
      const found = await staffRequest(req, res);
      if (!found) return;
      const entry = (found.request.answers || []).find((a) => a.key === req.params.key && ir.isFileType(a.type));
      const index = Number.parseInt(String(req.query.index ?? '0'), 10);
      const before = entry ? [].concat(entry.before || [])[Number.isInteger(index) && index >= 0 ? index : 0] : null;
      if (!before) return res.status(404).json({ error: 'File not found' });
      return streamObject(res, typeof before === 'string' ? before : before.url);
    } catch (error) {
      if (!res.headersSent) res.status(500).json({ error: 'Download failed' });
    }
  });

  // ---------------------------------------------------------------------------------------------
  // The person who sent the submission
  // ---------------------------------------------------------------------------------------------

  /** By the emailed token. */
  async function byToken(req, res) {
    const { token } = req.params;
    if (!ir.isTokenShaped(token)) {
      const closed = ir.CLOSED_REASONS.missing;
      res.status(closed.status).json({ error: closed.message, reason: closed.reason });
      return null;
    }
    const snap = await requests().where('tokenHash', '==', ir.hashToken(token)).limit(1).get();
    const doc = snap.docs[0];
    return openOrRefuse(res, doc ? { ref: doc.ref, id: doc.id, request: doc.data() } : null);
  }

  /** By request id, for the signed-in owner of the submission. */
  async function byOwner(req, res) {
    const { requestId } = req.params;
    if (!ID.test(String(requestId))) {
      res.status(400).json({ error: 'Unknown request' });
      return null;
    }
    const snap = await requests().doc(String(requestId)).get();
    if (!snap.exists) return openOrRefuse(res, null);
    const request = snap.data();
    const subSnap = await db.collection(request.collection).doc(String(request.submissionId)).get();
    if (!subSnap.exists || !customerOwnsSubmission(req.user, subSnap.data())) {
      res.status(404).json({ error: ir.CLOSED_REASONS.missing.message, reason: 'not-found' });
      return null;
    }
    return openOrRefuse(res, { ref: snap.ref, id: snap.id, request });
  }

  function openOrRefuse(res, found) {
    const state = found ? ir.stateOf(found.request, now()) : 'missing';
    if (state !== 'waiting') {
      const closed = ir.CLOSED_REASONS[state];
      res.status(closed.status).json({ error: closed.message, reason: closed.reason });
      return null;
    }
    return found;
  }

  async function showRequest(req, res, find) {
    try {
      const found = await find(req, res);
      if (!found) return;
      const r = found.request;
      const subSnap = await db.collection(r.collection).doc(String(r.submissionId)).get();
      res.set('Cache-Control', 'no-store');
      res.json(ir.publicView(r, subSnap.exists ? subSnap.data() : {}, isCmsSubmissionCollection(r.collection), now()));
    } catch (error) {
      console.error('Opening an information request failed:', error.message);
      res.status(500).json({ error: 'This page could not be loaded. Try again.' });
    }
  }

  async function uploadFile(req, res, find) {
    try {
      const found = await find(req, res);
      if (!found) return;
      if (!req.file) return res.status(400).json({ error: 'Choose a file to upload.' });
      const item = (found.request.items || []).find((i) => i.key === String((req.body && req.body.item) || ''));
      if (!item || !ir.isFileType(item.type)) return res.status(400).json({ error: 'This question does not take a file.' });
      if ((found.request.uploads || []).length >= ir.MAX_UPLOADS) return res.status(409).json({ error: 'Too many files were uploaded to this request.' });
      // Trust the file's first bytes, not the type the browser declared.
      const type = verifiedFileType(req.file.buffer, req.file.mimetype);
      const accepted = ir.acceptedTypes(item.field);
      if (!type || !accepted.includes(type)) {
        return res.status(400).json({ error: `This file is not one we can accept here. Choose a ${accepted.map(labelOfMime).join(', ')} file.` });
      }
      const fileId = uuidv4();
      const name = ir.safeFileName(req.file.originalname);
      const objectPath = `${ir.UPLOAD_ROOT}/${found.id}/${fileId}_${name}`;
      await getStorage().bucket().file(objectPath).save(req.file.buffer, {
        resumable: false,
        metadata: { contentType: type, cacheControl: 'private, max-age=0, no-store' },
      });
      const upload = { fileId, key: item.key, name, size: req.file.size, type, path: objectPath, at: now() };
      await db.runTransaction(async (t) => {
        const fresh = (await t.get(found.ref)).data();
        t.update(found.ref, { uploads: [...(fresh.uploads || []), upload] });
      });
      res.status(201).json({ fileId, name, size: upload.size, type });
    } catch (error) {
      console.error('Information request upload failed:', error.message);
      res.status(500).json({ error: 'The file was not uploaded. Try again.' });
    }
  }

  async function submitAnswers(req, res, find, respondent) {
    try {
      const found = await find(req, res);
      if (!found) return;
      const answers = req.body && req.body.answers;
      const subRef = db.collection(found.request.collection).doc(String(found.request.submissionId));
      const cms = isCmsSubmissionCollection(found.request.collection);
      const bucketName = getStorage().bucket().name;
      const othersOpen = (await historyOf(found.request.collection, found.request.submissionId)).some((x) => x.state === 'waiting' && x.id !== found.id);
      let result = null;
      let record = null;
      await db.runTransaction(async (t) => {
        const fresh = (await t.get(found.ref)).data();
        const state = ir.stateOf(fresh, now());
        if (state !== 'waiting') {
          result = { refused: ir.CLOSED_REASONS[state] };
          return;
        }
        const subSnap = await t.get(subRef);
        if (!subSnap.exists) {
          result = { refused: ir.CLOSED_REASONS.cancelled };
          return;
        }
        record = subSnap.data();
        const checked = ir.checkAnswers({ items: fresh.items, answers, uploads: fresh.uploads || [], record, cms, validate: engine.validate, bucketName });
        if (!checked.ok) {
          result = { errors: checked.errors };
          return;
        }
        const at = now();
        const entries = checked.entries;
        const actor = { uid: req.user ? req.user.uid : null, name: respondent || fresh.recipientName || fresh.recipientEmail, email: fresh.recipientEmail, role: 'customer' };
        const subUpdate = { ...checked.updates, updatedAt: serverTime() };
        const claim = claimWithEntry(found.request.collection, record, 'Information received', `Answered: ${entries.map((e) => e.label).join(', ')}`, actor, othersOpen ? 'customer' : null);
        if (claim) subUpdate.claim = claim;
        t.update(found.ref, { status: 'answered', answeredAt: at, answers: entries, answeredBy: actor });
        t.update(subRef, subUpdate);
        result = { entries, actor };
      });
      if (result && result.refused) return res.status(result.refused.status).json({ error: result.refused.message, reason: result.refused.reason });
      if (result && result.errors) return res.status(422).json({ error: 'Some answers need attention', errors: result.errors });

      const r = found.request;
      const list = await historyOf(r.collection, r.submissionId);
      await subRef.update({ infoRequest: summaryFor(list, { status: list.some((x) => x.state === 'waiting') ? 'waiting' : 'answered', answeredAt: now(), seenAt: null }) }).catch(() => {});
      log(req, 'info-request-answered', result.actor, r.collection, r.submissionId, { requestId: found.id, changed: result.entries.filter((e) => e.changed).map((e) => e.key) });

      // Tell the staff member who asked. The answer is saved whatever happens to this email.
      let staffEmailSent = null;
      if (r.createdBy && r.createdBy.email) {
        const link = buildAdminSubmissionDeepLink ? buildAdminSubmissionDeepLink(r.collection, r.submissionId, frontendUrl()) : `${frontendUrl()}/admin/form/${r.collection}/${r.submissionId}`;
        const mail = ir.answeredEmail({ staffName: r.createdBy.name, formTitle: r.formTitle, reference: r.reference, respondent: r.recipientName, entries: result.entries, requestedAt: r.createdAt, url: link });
        staffEmailSent = await deliver(r.createdBy.email, mail);
      }
      res.json({ success: true, staffEmailSent });
    } catch (error) {
      console.error('Saving information request answers failed:', error.message);
      res.status(500).json({ error: 'Your answers were not sent. Try again; nothing has been lost.' });
    }
  }

  app.get('/api/public/info-requests/:token', publicLimiter, (req, res) => showRequest(req, res, byToken));
  app.post('/api/public/info-requests/:token/files', uploadLimiter, receiveFile, (req, res) => uploadFile(req, res, byToken));
  app.post('/api/public/info-requests/:token', publicLimiter, (req, res) => submitAnswers(req, res, byToken));

  app.get('/api/my-info-requests', requireAuth, async (req, res) => {
    try {
      const email = String(req.user.email || '').trim().toLowerCase();
      if (!email) return res.json({ requests: [] });
      const snap = await requests().where('recipientEmail', '==', email).where('status', '==', 'waiting').get();
      const out = [];
      for (const doc of snap.docs) {
        const r = doc.data();
        if (ir.stateOf(r, now()) !== 'waiting') continue;
        const subSnap = await db.collection(r.collection).doc(String(r.submissionId)).get();
        if (!subSnap.exists || !customerOwnsSubmission(req.user, subSnap.data())) continue;
        out.push({ id: doc.id, formTitle: r.formTitle, reference: r.reference, createdAt: r.createdAt, expiresAt: r.expiresAt, itemCount: (r.items || []).length, collection: r.collection, submissionId: r.submissionId });
      }
      res.json({ requests: out.sort((a, b) => b.createdAt - a.createdAt) });
    } catch (error) {
      console.error('Listing information requests failed:', error.message);
      res.status(500).json({ error: 'Could not load your requests' });
    }
  });
  app.get('/api/my-info-requests/:requestId', requireAuth, (req, res) => showRequest(req, res, byOwner));
  app.post('/api/my-info-requests/:requestId/files', requireAuth, uploadLimiter, receiveFile, (req, res) => uploadFile(req, res, byOwner));
  app.post('/api/my-info-requests/:requestId', requireAuth, limiter, (req, res) => submitAnswers(req, res, byOwner, req.user && (req.user.name || req.user.email)));
};

function isBlankAnswer(v) {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

function labelOfMime(type) {
  return { 'application/pdf': 'PDF', 'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/gif': 'GIF', 'application/msword': 'Word', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word' }[type] || type;
}

/** gs://bucket/info-requests/... or a bare object path -> the object name, only inside this bucket. */
function resolveObject(value, bucketName) {
  const raw = String(value || '');
  let name = raw;
  if (raw.startsWith('gs://')) {
    const rest = raw.slice(5);
    const slash = rest.indexOf('/');
    if (slash === -1 || rest.slice(0, slash) !== bucketName) return null;
    name = rest.slice(slash + 1);
  } else if (/^https?:/i.test(raw)) {
    const match = raw.match(/\/o\/([^?]+)/);
    if (!match) return null;
    name = decodeURIComponent(match[1]);
  }
  if (!name || name.includes('..') || name.includes('\0') || path.posix.isAbsolute(name)) return null;
  return name;
}

module.exports.resolveObject = resolveObject;
