'use strict';

/**
 * Unfinished forms saved to a signed-in customer's account (server-utils/draftStore.cjs).
 *
 *   PUT    /api/drafts/:draftKey   save { savedAt, hadFiles, values, meta: { title, path, step, steps } }
 *   GET    /api/drafts             the customer's unfinished forms: name, page, step, when (never answers)
 *   GET    /api/drafts/:draftKey   one draft with its answers, for its owner only ({ draft: null } if none)
 *   DELETE /api/drafts/:draftKey   remove it (submitted, discarded or started again)
 *
 * The owner is always the verified session (requireAuth); the document id is built from it, so a
 * customer can only ever reach their own drafts. Answers are encrypted before they are stored.
 */
const store = require('../../server-utils/draftStore.cjs');
const uploads = require('../../server-utils/uploadRegistry.cjs');

function register(app, ctx) {
  const { admin, db, requireAuth, rateLimit, bucket, encryptData, decryptData } = ctx;
  const { Timestamp, FieldValue } = admin.firestore;
  const collection = () => db.collection(store.COLLECTION);

  // Saves are spaced out by the browser (one every few seconds while typing), so this is generous.
  const draftLimiter = rateLimit({
    name: 'drafts',
    windowMs: 10 * 60 * 1000,
    max: 400,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => (req.user && req.user.uid ? `uid:${req.user.uid}` : req.ip || 'unknown'),
    message: { error: 'Too many saves. Your answers are still on this device; they will be saved to your account shortly.' },
  });

  const keyOf = (req, res) => {
    const { draftKey } = req.params;
    if (store.isDraftKey(draftKey)) return draftKey;
    res.status(400).json({ error: 'Unknown form' });
    return null;
  };
  const docFor = (req, draftKey) => collection().doc(store.draftDocId(req.user.uid, draftKey));

  app.get('/api/drafts', requireAuth, draftLimiter, async (req, res) => {
    try {
      const snap = await collection().where('ownerUid', '==', req.user.uid).get();
      const now = Date.now();
      const drafts = snap.docs.map((d) => store.toSummary(d.data(), req.user.uid, now)).filter(Boolean)
        .sort((a, b) => b.savedAt - a.savedAt);
      res.set('Cache-Control', 'no-store');
      res.json({ drafts, keptForDays: store.draftDays() });
    } catch (error) {
      console.error('Listing drafts failed:', error.message);
      res.status(500).json({ error: 'Your unfinished forms could not be loaded' });
    }
  });

  app.get('/api/drafts/:draftKey', requireAuth, draftLimiter, async (req, res) => {
    const draftKey = keyOf(req, res);
    if (!draftKey) return;
    try {
      const snap = await docFor(req, draftKey).get();
      res.set('Cache-Control', 'no-store');
      res.json({ draft: snap.exists ? store.toOwnerView(snap.data(), req.user.uid, decryptData) : null });
    } catch (error) {
      console.error('Reading a draft failed:', error.message);
      res.status(500).json({ error: 'The saved form could not be loaded' });
    }
  });

  app.put('/api/drafts/:draftKey', requireAuth, draftLimiter, async (req, res) => {
    const draftKey = keyOf(req, res);
    if (!draftKey) return;
    const now = Date.now();
    const checked = store.checkDraftInput(req.body, now);
    if (!checked.ok) return res.status(checked.status).json({ error: checked.error });
    try {
      const ref = docFor(req, draftKey);
      const existing = await ref.get();
      if (!existing.exists) {
        const count = await collection().where('ownerUid', '==', req.user.uid).count().get();
        if (count.data().count >= store.MAX_DRAFTS_PER_USER) {
          return res.status(409).json({ error: `You have ${store.MAX_DRAFTS_PER_USER} unfinished forms. Finish or discard one to save this one to your account.` });
        }
      }
      const doc = store.toStoredDocument({ uid: req.user.uid, draftKey, draft: checked.draft, encryptData, Timestamp, FieldValue, now });
      await ref.set(doc);
      // Files the draft lists are kept while the draft is (they are deleted after 7 days otherwise).
      const files = uploads.referencedObjects(req.body.values, bucket && bucket.name);
      if (files.length) await uploads.holdForDraft(db, files, doc.expireAt.toMillis(), { Timestamp });
      res.json({ ok: true, savedAt: checked.draft.savedAt, expiresAt: doc.expireAt.toMillis() });
    } catch (error) {
      console.error('Saving a draft failed:', error.message);
      res.status(500).json({ error: 'Your answers could not be saved to your account. They are still on this device.' });
    }
  });

  app.delete('/api/drafts/:draftKey', requireAuth, draftLimiter, async (req, res) => {
    const draftKey = keyOf(req, res);
    if (!draftKey) return;
    try {
      await docFor(req, draftKey).delete();
      res.json({ ok: true });
    } catch (error) {
      console.error('Deleting a draft failed:', error.message);
      res.status(500).json({ error: 'The saved form could not be removed' });
    }
  });
}

module.exports = register;
