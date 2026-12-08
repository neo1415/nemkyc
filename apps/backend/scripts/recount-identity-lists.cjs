/**
 * Recounts the counters on every identity list (verified, didn't match, link sent, waiting) from
 * its entries. The old code nudged these counters and they drifted (customers who confirmed
 * stayed counted as "link sent"). The server now recounts after each change; this script fixes
 * lists written before that.
 *
 * Dry run by default: prints each list whose counters are wrong. --write saves the recount.
 * Runs only against the emulator unless --allow-production is given (ask the owner first;
 * redesign/HANDOFF.md section 1).
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-nemforms \
 *     node apps/backend/scripts/recount-identity-lists.cjs [--write]
 */
'use strict';

const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { refreshListCounts } = require('../server-utils/identityListCounts.cjs');

const args = process.argv.slice(2);
const write = args.includes('--write');
const project = process.env.GCLOUD_PROJECT || '';
if (!args.includes('--allow-production') && !(process.env.FIRESTORE_EMULATOR_HOST && project.startsWith('demo-'))) {
  console.error('Refusing: set FIRESTORE_EMULATOR_HOST and a demo-* GCLOUD_PROJECT (or pass --allow-production after asking the owner).');
  process.exit(1);
}

const FIELDS = ['verifiedCount', 'failedCount', 'linkSentCount', 'pendingCount'];

(async () => {
  initializeApp({ projectId: project || undefined });
  const db = getFirestore();
  // In a dry run, refreshListCounts writes to this stand-in list instead of the real one.
  const dryDb = {
    collection: (name) => name === 'identity-lists'
      ? { doc: () => ({ update: async () => {} }) }
      : db.collection(name),
  };
  const lists = await db.collection('identity-lists').get();
  let wrong = 0;
  for (const list of lists.docs) {
    const before = list.data();
    const after = await refreshListCounts(write ? db : dryDb, list.id, () => FieldValue.serverTimestamp());
    const changed = FIELDS.filter((field) => (before[field] || 0) !== after[field]);
    if (changed.length === 0) continue;
    wrong += 1;
    const diff = changed.map((field) => `${field} ${before[field] || 0} -> ${after[field]}`).join(', ');
    console.log(`${list.id} "${before.name || ''}": ${diff}`);
  }
  console.log(`${wrong} of ${lists.size} lists had wrong counters${wrong && !write ? ' (dry run; add --write to fix)' : write && wrong ? ' (fixed)' : ''}.`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
