/**
 * DRY RUN ONLY. Reports which formats `createdAt` is stored in, per submission collection, and
 * what each string would become as a Timestamp (audit L-07). It never writes: there is no write
 * call in this file. A real migration, if the owner wants one, is a separate, reviewed step.
 *
 * Runs only against the emulator unless --allow-production is given (ask the owner first;
 * redesign/HANDOFF.md section 1).
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-nemforms \
 *     node apps/backend/scripts/report-date-formats.cjs [--examples 3]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

const args = process.argv.slice(2);
const examples = Number(args[args.indexOf('--examples') + 1]) || 3;
const project = process.env.GCLOUD_PROJECT || '';
if (!args.includes('--allow-production') && !(process.env.FIRESTORE_EMULATOR_HOST && project.startsWith('demo-'))) {
  console.error('Refusing: set FIRESTORE_EMULATOR_HOST and a demo-* GCLOUD_PROJECT (or pass --allow-production after asking the owner).');
  process.exit(1);
}

// The submission collections, from the frontend's catalog (one list for the whole app).
const catalog = fs.readFileSync(path.join(__dirname, '../../../src/config/submissionCatalog.ts'), 'utf8');
const collections = [...catalog.matchAll(/collection: '([^']+)'/g)].map(m => m[1]);

/** Same rules as src/utils/toDateSafe.ts for the string shapes the old code wrote. */
function classify(value) {
  if (value === undefined || value === null || value === '') return ['missing', null];
  if (value instanceof Timestamp) return ['timestamp', value.toDate()];
  if (value instanceof Date) return ['date', value];
  if (typeof value === 'number') return ['epoch-ms', new Date(value)];
  if (typeof value !== 'string') return ['other', null];
  const dm = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (dm) {
    const d = new Date(Date.UTC(+dm[3], +dm[2] - 1, +dm[1]) - 60 * 60 * 1000); // Lagos midnight
    return ['dd/mm/yyyy', Number.isNaN(d.getTime()) ? null : d];
  }
  const parsed = Date.parse(value);
  return [/^\d{4}-\d{2}-\d{2}T/.test(value) ? 'iso' : 'other-string', Number.isNaN(parsed) ? null : new Date(parsed)];
}

(async () => {
  initializeApp({ projectId: project || undefined });
  const db = getFirestore();
  const totals = {};
  for (const name of collections) {
    const snap = await db.collection(name).get();
    const counts = {};
    const shown = [];
    for (const doc of snap.docs) {
      const raw = doc.get('createdAt');
      const [kind, asDate] = classify(raw);
      counts[kind] = (counts[kind] || 0) + 1;
      totals[kind] = (totals[kind] || 0) + 1;
      if (kind !== 'timestamp' && shown.length < examples) {
        shown.push(`${doc.id}: ${JSON.stringify(raw)} -> ${asDate ? asDate.toISOString() : 'UNREADABLE'}`);
      }
    }
    if (snap.size) console.log(name, counts, ...shown.map(s => `\n    ${s}`));
  }
  console.log('\nTOTAL', totals, '\n(dry run: nothing was written)');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
