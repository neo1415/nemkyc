#!/usr/bin/env node
/**
 * Load the migrated forms (src/formEngine/seed/*.json) into the Form CMS as DRAFT revision 1.
 * Nothing is published: each form is switched over deliberately after review.
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-nemforms node scripts/seed-form-cms.cjs
 *
 * Refuses to run against a real project unless --allow-production is passed (owner approval needed).
 * Skips forms that already exist in the CMS.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

const prod = !process.env.FIRESTORE_EMULATOR_HOST;
if (prod && !process.argv.includes('--allow-production')) {
  console.error('Refusing to write to a real Firebase project. Set FIRESTORE_EMULATOR_HOST, or pass --allow-production with the owner\'s approval.');
  process.exit(1);
}
const projectId = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || 'demo-nemforms';
initializeApp({ projectId });
const db = getFirestore();

(async () => {
  const dir = path.resolve(__dirname, '../../../src/formEngine/seed');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'index.json');
  let created = 0, skipped = 0;
  for (const file of files) {
    const rev = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const defRef = db.collection('formDefinitions').doc(rev.formId);
    if ((await defRef.get()).exists) { skipped++; continue; }
    const at = new Date().toISOString();
    await defRef.collection('revisions').doc('1').set({ ...rev, createdAt: at, updatedAt: at, updatedBy: 'migration' });
    await defRef.set({
      formId: rev.formId, title: rev.schema.title, category: rev.schema.category, collection: rev.schema.collection,
      route: rev.schema.route, draftRevision: 1, publishedRevision: null, updatedAt: at, updatedBy: 'migration',
    });
    created++;
  }
  console.log(`Form CMS seed: ${created} created, ${skipped} already present (project ${projectId}${prod ? ', PRODUCTION' : ', emulator'})`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
