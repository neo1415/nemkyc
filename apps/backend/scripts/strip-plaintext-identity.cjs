#!/usr/bin/env node
/**
 * One-off clean-up for audit S-10: removes plain-text national identifiers and surplus registry
 * data from documents written before the fix. Full notes: redesign/IDENTITY-DATA.md.
 *
 * What it changes
 *   identity-entries     NIN / BVN / CAC columns in `data` are masked (last 4 kept) once the same
 *                        number is stored encrypted on the document; a number with no encrypted
 *                        copy is encrypted first; plain-text top-level numbers are encrypted;
 *                        registry values are removed from verificationDetails.matchDetails.
 *   verified-identities  the cached registry record is cut down to the fields the app uses,
 *                        `expiresAt` is added, and the requester's name and email are removed.
 * It never deletes a document, and it leaves a column alone (and says so) when the plain-text
 * number differs from the encrypted one.
 *
 * Safety
 *   - Dry run by default: prints what would change, writes nothing. Pass --apply to write.
 *   - Runs only against the local emulator (FIRESTORE_EMULATOR_HOST + a demo- project id).
 *     Anything else needs --allow-production --confirm-project=<project id>, and the owner's
 *     approval first (HANDOFF.md, ground rule 5).
 *   - Identity numbers are never printed.
 *   - Safe to run twice: clean documents are skipped.
 *
 * Usage (emulator; <backend.env> comes from redesign/tools/make-emulator-env.sh)
 *   node --env-file=<backend.env> apps/backend/scripts/strip-plaintext-identity.cjs           # dry run
 *   node --env-file=<backend.env> apps/backend/scripts/strip-plaintext-identity.cjs --apply   # write
 * ENCRYPTION_KEY must be the key the backend uses, or existing encrypted numbers cannot be compared.
 */
'use strict';

const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { encryptData, decryptData } = require('../server-utils/encryption.cjs');
const { checkTarget, planCacheCleanup, planEntryCleanup } = require('../server-utils/identityCleanup.cjs');

const args = process.argv.slice(2);
const apply = args.includes('--apply');

function connect(target) {
  if (target.target === 'emulator') return getFirestore(initializeApp({ projectId: target.projectId }));
  return getFirestore(initializeApp({
    credential: cert({
      projectId: process.env.PROJECT_ID,
      clientEmail: process.env.CLIENT_EMAIL,
      privateKey: String(process.env.PRIVATE_KEY || '').replace(/\\n/g, '\n'),
    }),
  }));
}

/** Runs `plan` over every document of a collection. Returns counts. */
async function cleanCollection(db, name, plan, toWrite) {
  const counts = { scanned: 0, changed: 0, problems: 0 };
  const snapshot = await db.collection(name).get();
  for (const doc of snapshot.docs) {
    counts.scanned++;
    const planned = plan(doc.data());
    for (const problem of planned.problems || []) {
      counts.problems++;
      console.log(`  NEEDS A LOOK ${name}/${doc.id}: ${problem}`);
    }
    if (!planned.update) continue;
    counts.changed++;
    console.log(`  ${apply ? 'UPDATED' : 'would update'} ${name}/${doc.id}`);
    for (const change of planned.changes) console.log(`      ${change}`);
    if (apply) await doc.ref.update(toWrite(planned));
  }
  return counts;
}

async function main() {
  const target = checkTarget({ env: process.env, args });
  if (!target.allowed) {
    console.error(`Refusing to run. ${target.reason}`);
    process.exit(2);
  }
  if (!process.env.ENCRYPTION_KEY) {
    console.error('Refusing to run. ENCRYPTION_KEY is not set, so numbers could not be encrypted or compared.');
    process.exit(2);
  }
  console.log(`Target: ${target.target} (${target.projectId}). Mode: ${apply ? 'APPLY - writing changes' : 'dry run - nothing is written'}.\n`);
  const db = connect(target);

  console.log('identity-entries');
  const entries = await cleanCollection(
    db, 'identity-entries',
    (entry) => planEntryCleanup(entry, { encryptData, decryptData }),
    (planned) => planned.update,
  );

  console.log('\nverified-identities');
  const cache = await cleanCollection(
    db, 'verified-identities',
    planCacheCleanup,
    (planned) => ({
      ...planned.update,
      ...(planned.update.expiresAt ? { expiresAt: Timestamp.fromDate(planned.update.expiresAt) } : {}),
      ...Object.fromEntries(planned.remove.map((field) => [field, FieldValue.delete()])),
    }),
  );

  const verb = apply ? 'Updated' : 'Would update';
  console.log(`\n${verb} ${entries.changed} of ${entries.scanned} identity entries; ${entries.problems} need a look.`);
  console.log(`${verb} ${cache.changed} of ${cache.scanned} cached registry results.`);
  if (!apply) console.log('Dry run only. Re-run with --apply to write these changes.');
}

main().then(() => process.exit(0)).catch((error) => {
  console.error('Clean-up failed:', error.message);
  process.exit(1);
});
