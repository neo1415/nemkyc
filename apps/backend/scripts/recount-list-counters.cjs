/**
 * Recounts the counters on every identity list and every remediation batch from their entries.
 * The old code nudged these counters and they drifted (customers who confirmed stayed counted as
 * "link sent"; approved or rejected remediation records dropped out of every counter). The server
 * now recounts after each change; this script fixes lists and batches written before that.
 *
 * Dry run by default: prints each list whose counters are wrong. --write saves the recount.
 * Runs only against the emulator unless --allow-production is given (ask the owner first;
 * redesign/HANDOFF.md section 1).
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-nemforms \
 *     node apps/backend/scripts/recount-list-counters.cjs [--write]
 */
'use strict';

const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { IDENTITY_LIST, REMEDIATION_BATCH, refreshCounts } = require('../server-utils/identityListCounts.cjs');

const args = process.argv.slice(2);
const write = args.includes('--write');
const project = process.env.GCLOUD_PROJECT || '';
if (!args.includes('--allow-production') && !(process.env.FIRESTORE_EMULATOR_HOST && project.startsWith('demo-'))) {
  console.error('Refusing: set FIRESTORE_EMULATOR_HOST and a demo-* GCLOUD_PROJECT (or pass --allow-production after asking the owner).');
  process.exit(1);
}

(async () => {
  initializeApp({ projectId: project || undefined });
  const db = getFirestore();
  // In a dry run, refreshCounts writes to this stand-in instead of the real parent document.
  const dryDb = (parents) => ({
    collection: (name) => name === parents ? { doc: () => ({ update: async () => {} }) } : db.collection(name),
  });
  for (const spec of [IDENTITY_LIST, REMEDIATION_BATCH]) {
    const fields = [...spec.groups.map(([field]) => field), spec.rest];
    const parents = await db.collection(spec.parents).get();
    let wrong = 0;
    for (const parent of parents.docs) {
      const before = parent.data();
      const after = await refreshCounts(write ? db : dryDb(spec.parents), spec, parent.id, () => FieldValue.serverTimestamp());
      const changed = fields.filter((field) => (before[field] || 0) !== after[field]);
      if (changed.length === 0) continue;
      wrong += 1;
      const diff = changed.map((field) => `${field} ${before[field] || 0} -> ${after[field]}`).join(', ');
      console.log(`${spec.parents}/${parent.id} "${before.name || ''}": ${diff}`);
    }
    const note = wrong ? (write ? ' (fixed)' : ' (dry run; add --write to fix)') : '';
    console.log(`${spec.parents}: ${wrong} of ${parents.size} had wrong counters${note}.`);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
