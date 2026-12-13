'use strict';
/**
 * Claim photos and videos (server-utils/claimEvidence.cjs has the rules).
 *
 *   POST /api/public/evidence-upload            one photo or video (guests too, like /api/public/upload)
 *   POST /api/claims/:collection/:id/evidence   add uploaded ones to a submitted claim (owner or staff)
 *
 * Files are written to a temporary file on disk, never held whole in memory, and removed after.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const evidence = require('../../server-utils/claimEvidence.cjs');
const uploadRegistry = require('../../server-utils/uploadRegistry.cjs');
const { staffCanAccessCollection, customerOwnsSubmission } = require('../lib/formAccess.cjs');

module.exports = function register(app, ctx) {
  const {
    admin, db, multer, uuidv4, publicUploadLimiter, guestProtection, requireAuth, sensitiveOperationLimiter,
    validateCollectionName, isClaimFormType, logAction, getStorage,
  } = ctx;
  const bucket = () => getStorage().bucket();

  const tempDir = path.join(os.tmpdir(), 'nem-claim-evidence');
  fs.mkdirSync(tempDir, { recursive: true });

  const receive = multer({
    storage: multer.diskStorage({
      destination: tempDir,
      filename: (req, file, cb) => cb(null, `${uuidv4()}.part`),
    }),
    limits: { fileSize: evidence.EVIDENCE_MAX_BYTES, files: 1, fields: 5, parts: 10 },
    fileFilter: (req, file, cb) => {
      if (evidence.declaredEvidenceTypeAllowed(file.mimetype)) return cb(null, true);
      const err = new Error(`Not an accepted photo or video: ${file.mimetype}`);
      err.evidenceStatus = 400;
      cb(err);
    },
  }).single('file');

  /** Runs multer here so its errors get evidence wording, not the generic 10 MB message. */
  const receiveFile = (req, res, next) => receive(req, res, (err) => {
    if (!err) return next();
    if (req.file?.path) fs.rm(req.file.path, { force: true }, () => {});
    const tooBig = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE';
    return res.status(tooBig ? 413 : err.evidenceStatus || 400).json({
      error: tooBig ? 'File too large' : 'File not accepted',
      message: tooBig
        ? 'This file is larger than 50 MB. Please choose a shorter video or a smaller photo.'
        : `This file can't be added. ${evidence.LIMIT_TEXT}.`,
    });
  });

  const readHead = async (filePath) => {
    const handle = await fs.promises.open(filePath, 'r');
    try {
      const buffer = Buffer.alloc(64);
      const { bytesRead } = await handle.read(buffer, 0, 64, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  };

  app.post('/api/public/evidence-upload', publicUploadLimiter, guestProtection.requireHumanCheck, receiveFile, async (req, res) => {
    const tempPath = req.file?.path;
    try {
      if (!req.file) return res.status(400).json({ error: 'A photo or video is required', message: 'Choose a photo or video to add.' });
      const contentType = evidence.verifiedEvidenceType(await readHead(tempPath), req.file.mimetype);
      if (!contentType) {
        return res.status(400).json({ error: 'File not accepted', message: `This file does not look like a photo or video we accept. ${evidence.LIMIT_TEXT}.` });
      }
      const name = evidence.safeEvidenceName(req.file.originalname);
      const objectName = `${evidence.EVIDENCE_ROOT}/${uuidv4()}/${Date.now()}_${name}`;
      await bucket().upload(tempPath, {
        destination: objectName,
        resumable: false,
        validation: 'crc32c',
        metadata: { contentType, cacheControl: 'private, max-age=0, no-store' },
      });
      // Recorded so the file can be deleted if it is never added to a claim (retentionCleanup.cjs).
      await uploadRegistry.recordUpload(db, { objectName, kind: 'evidence', Timestamp: admin.firestore.Timestamp });
      return res.status(201).json({ url: `gs://${bucket().name}/${objectName}`, name, contentType, size: req.file.size });
    } catch (error) {
      console.error('Claim evidence upload failed:', error.message);
      return res.status(500).json({ error: 'Upload failed', message: 'We could not add this file. Please try again.' });
    } finally {
      if (tempPath) fs.rm(tempPath, { force: true }, () => {});
    }
  });

  app.post('/api/claims/:collection/:id/evidence', requireAuth, sensitiveOperationLimiter, async (req, res) => {
    try {
      const { collection, id } = req.params;
      try {
        validateCollectionName(collection);
      } catch {
        return res.status(400).json({ error: 'Bad request', message: 'Unknown collection' });
      }
      if (!isClaimFormType('', collection)) return res.status(400).json({ error: 'Bad request', message: 'This is not a claim collection' });
      const ref = db.collection(collection).doc(String(id));
      const snapshot = await ref.get();
      if (!snapshot.exists) return res.status(404).json({ error: 'Not found', message: 'Claim not found' });
      const staff = staffCanAccessCollection(req.user, collection);
      if (!staff && !customerOwnsSubmission(req.user, snapshot.data())) {
        return res.status(403).json({ error: 'Forbidden', message: 'This claim is not yours' });
      }

      const current = Array.isArray(snapshot.data().evidenceFiles) ? snapshot.data().evidenceFiles : [];
      const room = evidence.EVIDENCE_MAX_PER_CLAIM - current.length;
      const files = req.body?.files;
      if (!Array.isArray(files) || files.length === 0) {
        return res.status(400).json({ error: 'Bad request', message: 'Add at least one photo or video.' });
      }
      const added = await evidence.resolveEvidenceList(files, {
        bucket: bucket(),
        max: Math.min(room, evidence.EVIDENCE_MAX_PER_SUBMISSION),
        addedBy: staff ? 'staff' : 'customer',
        existingUrls: new Set(current.map((f) => f.url)),
      });
      const stamped = added.map((f) => ({ ...f, byUid: req.user.uid }));

      let list = current;
      await db.runTransaction(async (transaction) => {
        const fresh = await transaction.get(ref);
        const attachUploads = await uploadRegistry.prepareAttach(transaction, db, uploadRegistry.referencedObjects(stamped, bucket().name));
        const latest = Array.isArray(fresh.data()?.evidenceFiles) ? fresh.data().evidenceFiles : [];
        if (latest.length + stamped.length > evidence.EVIDENCE_MAX_PER_CLAIM) {
          throw Object.assign(new Error('full'), { userMessage: `A claim can hold up to ${evidence.EVIDENCE_MAX_PER_CLAIM} photos and videos.`, statusCode: 400 });
        }
        list = [...latest, ...stamped];
        transaction.update(ref, { evidenceFiles: list, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        attachUploads({ collection, id: String(id) }, admin.firestore.FieldValue);
      });

      logAction({
        action: 'claim_evidence_added',
        actorUid: req.user.uid,
        actorEmail: req.user.email || null,
        actorRole: req.user.role || null,
        targetType: collection,
        targetId: String(id),
        details: { count: stamped.length, keys: stamped.map((f) => f.key) },
        ipMasked: req.ipData?.masked || 'unknown',
        ipHash: req.ipData?.hash || 'unknown',
        rawIP: req.ipData?.raw || null,
        userAgent: req.headers['user-agent'] || 'unknown',
      }).catch((error) => console.error('Failed to log claim evidence:', error.message));

      return res.json({ success: true, evidenceFiles: list });
    } catch (error) {
      if (error.userMessage) return res.status(error.statusCode || 400).json({ error: 'Bad request', message: error.userMessage });
      console.error('Adding claim evidence failed:', error.message);
      return res.status(500).json({ error: 'Server error', message: 'We could not add these files. Please try again.' });
    }
  });
};
