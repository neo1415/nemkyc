/**
 * DRY RUN ONLY. Reports how many OLD `api-usage-logs` rows lack a stored cost, would change day
 * when read in Lagos time, or are billed "no match" lookups saved as free failures, and what the
 * spend would be if those were billed (AN-05, AN-06, AN-10). It never writes: there is no write
 * call in this file. A back-fill, if the owner wants one, is a separate, reviewed step, and only
 * after the owner confirms the real Datapro/VerifyData tariff.
 *
 * Runs only against the emulator unless --allow-production is given (ask the owner first;
 * redesign/HANDOFF.md section 1).
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8511 GCLOUD_PROJECT=demo-nemforms \
 *     node apps/backend/scripts/report-usage-rows.cjs
 */
'use strict';

const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { summariseRowAudit } = require('../server-utils/usageRowAudit.cjs');

const args = process.argv.slice(2);
const project = process.env.GCLOUD_PROJECT || '';
if (!args.includes('--allow-production') && !(process.env.FIRESTORE_EMULATOR_HOST && project.startsWith('demo-'))) {
  console.error('Refusing: set FIRESTORE_EMULATOR_HOST and a demo-* GCLOUD_PROJECT (or pass --allow-production after asking the owner).');
  process.exit(1);
}

(async () => {
  initializeApp({ projectId: project || undefined });
  const snapshot = await getFirestore().collection('api-usage-logs').get();
  const totals = summariseRowAudit(snapshot.docs.map(doc => doc.data()));
  console.log('api-usage-logs', totals);
  console.log('(dry run: nothing was written; extraSpendIfBilled uses the old ₦100 tariff)');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
