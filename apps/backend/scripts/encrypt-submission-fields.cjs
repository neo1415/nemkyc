#!/usr/bin/env node
'use strict';

/**
 * Encrypts the identity and bank numbers already stored on submission records, the same way new
 * submissions are stored (server-utils/submissionProtection.cjs). Plan:
 * apps/backend/docs/SUBMISSION_FIELD_ENCRYPTION_PLAN.md §4.
 *
 * LOCAL EMULATOR ONLY. It refuses to run unless FIRESTORE_EMULATOR_HOST is set and the project id
 * starts with "demo-" (Firebase never accepts a demo- project in the cloud). Running it on the
 * live project is a separate decision for the owner, after a managed Firestore export.
 *
 *   node scripts/encrypt-submission-fields.cjs             dry run: what would be protected (key names, counts; never values)
 *   node scripts/encrypt-submission-fields.cjs --apply     protect every unprotected record, one transaction per record
 *   node scripts/encrypt-submission-fields.cjs --verify    every protected record decrypts; lists the ones that do not
 *   node scripts/encrypt-submission-fields.cjs --rewrap    re-encrypt records whose key-encryption key is not the current one
 *                                                          (after switching SUBMISSION_KEK_PROVIDER to gcp-kms)
 *   --collections=a,b    only these collections      --concurrency=N   parallel transactions (default 8)
 *
 * Safe to stop and run again: protected records are skipped, and every write is checked to decrypt
 * back to exactly the answers it replaced before it is committed.
 */

const fs = require('node:fs');
const path = require('node:path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { checkTarget } = require('../server-utils/identityCleanup.cjs');
const sp = require('../server-utils/submissionProtection.cjs');

const args = process.argv.slice(2);
const arg = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const MODE = args.includes('--apply') ? 'apply' : args.includes('--verify') ? 'verify' : args.includes('--rewrap') ? 'rewrap' : 'dry-run';
const CONCURRENCY = Math.max(1, Math.min(32, Number(arg('concurrency')) || 8));

/** Every collection the Firestore rules define in the KYC/CDD, claims and Form CMS sections, plus formSubmissions. */
function submissionCollections() {
  const rules = fs.readFileSync(path.resolve(__dirname, '../../../firestore.rules'), 'utf8');
  const start = rules.indexOf('// ========== KYC & CDD Collections');
  const end = rules.indexOf('// ========== Identity Collection System');
  if (start < 0 || end < 0) throw new Error('Could not find the submission sections in firestore.rules');
  const names = [...rules.slice(start, end).matchAll(/match \/([A-Za-z0-9_-]+)\/\{docId\}/g)].map((m) => m[1]);
  return [...new Set([...names, 'formSubmissions'])];
}

/** "directors[0].BVNNumber" -> "directors[].BVNNumber", for counts by key. */
const keyOf = (p) => p.replace(/\[\d+\]/g, '[]');

async function main() {
  const target = checkTarget({ env: process.env, args: [] });
  if (target.target !== 'emulator') {
    console.error('Refusing to run: this script only runs against the local Firebase emulator');
    console.error('(FIRESTORE_EMULATOR_HOST set and a demo- project id). Running it on the live project is a');
    console.error('separate decision for the owner, after a managed Firestore export.');
    process.exit(2);
  }
  initializeApp({ projectId: target.projectId });
  const db = getFirestore();
  const keyService = MODE === 'dry-run' ? null : sp.keyServiceFromEnv();
  const collections = arg('collections') ? arg('collections').split(',').map((s) => s.trim()).filter(Boolean) : submissionCollections();

  console.log(`Encrypt submission fields — ${MODE} — project ${target.projectId} (emulator) — ${collections.length} collections`);
  if (keyService) console.log(`Key-encryption key provider: ${keyService.provider}`);

  const schemaCache = new Map();
  async function cmsSchema(record) {
    if (!record.formId || !record.cmsRevision) return null;
    const cacheKey = `${record.formId}/${record.cmsRevision}`;
    if (!schemaCache.has(cacheKey)) {
      const snap = await db.collection('formDefinitions').doc(record.formId).collection('revisions').doc(String(record.cmsRevision)).get();
      schemaCache.set(cacheKey, snap.exists ? snap.data().schema : null);
    }
    return schemaCache.get(cacheKey);
  }

  const totals = { scanned: 0, alreadyProtected: 0, toProtect: 0, written: 0, nothingToProtect: 0, unreadable: 0, failed: 0 };
  const failures = [];

  for (const collection of collections) {
    const snap = await db.collection(collection).get();
    const stats = { scanned: snap.size, alreadyProtected: 0, toProtect: 0, written: 0, nothingToProtect: 0, unreadable: 0, failed: 0 };
    const keyCounts = new Map();

    const work = snap.docs.map((doc) => async () => {
      const record = doc.data();
      const schema = collection.startsWith('cms-') ? await cmsSchema(record) : null;

      if (sp.isProtected(record)) {
        stats.alreadyProtected += 1;
        if (MODE === 'verify' || MODE === 'rewrap') {
          const { unreadable } = await sp.revealRecord(record, { collection, docId: doc.id, keyService });
          if (unreadable) {
            stats.unreadable += 1;
            failures.push(`${collection}/${doc.id}: protected answers do not decrypt`);
            return;
          }
        }
        if (MODE === 'rewrap' && !kekMatches(record[sp.FIELD].kek, keyService.provider)) {
          await writeProtected(db, collection, doc.id, keyService, schema, true, stats, failures);
        }
        return;
      }

      const entries = sp.sensitiveEntries(record, collection, schema);
      if (entries.length === 0) {
        stats.nothingToProtect += 1;
        return;
      }
      stats.toProtect += 1;
      for (const e of entries) {
        const k = keyOf(e.segments.reduce((t, s) => (typeof s === 'number' ? `${t}[${s}]` : t ? `${t}.${s}` : s), ''));
        keyCounts.set(k, (keyCounts.get(k) || 0) + 1);
      }
      if (MODE === 'apply') await writeProtected(db, collection, doc.id, keyService, schema, false, stats, failures);
    });
    await runLimited(work, CONCURRENCY);

    for (const k of Object.keys(totals)) totals[k] += stats[k];
    if (stats.scanned === 0) continue;
    const parts = [`scanned ${stats.scanned}`, `already protected ${stats.alreadyProtected}`, `to protect ${stats.toProtect}`, `nothing to protect ${stats.nothingToProtect}`];
    if (MODE === 'apply' || MODE === 'rewrap') parts.push(`written ${stats.written}`);
    if (stats.unreadable) parts.push(`UNREADABLE ${stats.unreadable}`);
    if (stats.failed) parts.push(`FAILED ${stats.failed}`);
    console.log(`${collection}: ${parts.join(', ')}`);
    if (keyCounts.size) console.log(`  keys: ${[...keyCounts].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ×${n}`).join(', ')}`);
  }

  console.log('\nTotals:', JSON.stringify(totals));
  if (failures.length) {
    console.log('\nNeeds attention (document ids only):');
    for (const f of failures) console.log(`  ${f}`);
  }
  if (MODE === 'dry-run') console.log('\nDry run: nothing was written. Run with --apply to protect these records.');
  process.exit(failures.length ? 1 : 0);
}

const kekMatches = (kek, provider) => (provider === 'local' ? kek === sp.LOCAL_KEK_ID : String(kek).startsWith('projects/'));

/** One record, in a transaction: re-read, protect (or re-protect), check, write only what changed. */
async function writeProtected(db, collection, docId, keyService, schema, rewrap, stats, failures) {
  const ref = db.collection(collection).doc(docId);
  try {
    const wrote = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return false;
      const stored = snap.data();
      let plain = stored;
      if (sp.isProtected(stored)) {
        if (!rewrap) return false; // protected meanwhile (a second run, or a new edit)
        const back = await sp.revealRecord(stored, { collection, docId, keyService, strict: true });
        plain = back.record;
      }
      const next = await sp.protectRecord(plain, { collection, docId, schema, keyService });
      tx.update(ref, sp.updateFor(stored, next, FieldValue.delete()));
      return true;
    });
    if (wrote) stats.written += 1;
  } catch (error) {
    stats.failed += 1;
    failures.push(`${collection}/${docId}: ${error.message}`);
  }
}

async function runLimited(tasks, limit) {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const task = tasks[next];
      next += 1;
      await task();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

main().catch((error) => {
  console.error('Stopped:', error.message);
  process.exit(1);
});
