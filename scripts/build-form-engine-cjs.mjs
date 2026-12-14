/**
 * Bundle src/formEngine (pure TS) to CommonJS for the Express backend, so the browser and the
 * server validate with the same code.  node scripts/build-form-engine-cjs.mjs [--check]
 * --check exits 1 if the committed bundle is out of date (used by tests).
 *
 * Also copies the bundled schemas of the forms whose customer page is drawn by the engine
 * (src/formEngine/seed/smart-*-protection-claim.json, the same files the pages bundle) to the
 * backend, which deploys without src/. The server uses them as the key baseline for publishing
 * and for the required-answer check while nothing is published.
 *
 * And writes every bundled schema (all 37 forms) to apps/backend/src/lib/formSchemas.generated.json,
 * so the "request more information" flow can list a submission's questions and check the answers
 * with the same rules as the form (server-utils/infoRequests.cjs).
 *
 * And writes the full migrated revisions (all 37 forms, unchanged) to
 * apps/backend/src/lib/formSeeds.generated.json, so an admin can load the existing forms into the
 * Form CMS as drafts from the Forms page (POST /api/form-cms/load-existing).
 */
import { build } from 'vite';
import fs from 'node:fs';

const outfile = 'apps/backend/src/lib/formEngine.generated.cjs';
const [result] = [await build({
  configFile: false, logLevel: 'error',
  build: {
    write: false, minify: false, ssr: true, target: 'node22',
    lib: { entry: 'src/formEngine/index.ts', formats: ['cjs'], fileName: () => 'formEngine.cjs' },
    rollupOptions: { output: { banner: '/* GENERATED from src/formEngine by scripts/build-form-engine-cjs.mjs. Do not edit. */' } },
  },
})].flat();
const code = result.output[0].code;

const seedDir = 'src/formEngine/seed';
const baselineFile = 'apps/backend/src/lib/liveEngineForms.generated.json';
const baseline = {};
for (const file of fs.readdirSync(seedDir).filter(f => /^smart-.*-protection-claim\.json$/.test(f)).sort()) {
  const rev = JSON.parse(fs.readFileSync(`${seedDir}/${file}`, 'utf8'));
  baseline[rev.formId] = JSON.parse(JSON.stringify(rev.schema, (k, v) => (k === 'sourceRef' ? undefined : v)));
}
const baselineJson = `${JSON.stringify(baseline, null, 1)}\n`;

// Every bundled schema, without the audit-only source references and legacy validation notes.
const allSchemasFile = 'apps/backend/src/lib/formSchemas.generated.json';
const allSchemas = {};
for (const file of fs.readdirSync(seedDir).filter(f => f.endsWith('.json') && f !== 'index.json').sort()) {
  const rev = JSON.parse(fs.readFileSync(`${seedDir}/${file}`, 'utf8'));
  allSchemas[rev.formId] = JSON.parse(JSON.stringify(rev.schema, (k, v) => (k === 'sourceRef' || k === 'message' ? undefined : v)));
}
const allSchemasJson = `${JSON.stringify(allSchemas)}\n`;

// The full migrated revisions, exactly as in src/formEngine/seed, for loading into the CMS as drafts.
const seedsFile = 'apps/backend/src/lib/formSeeds.generated.json';
const seeds = fs.readdirSync(seedDir).filter(f => f.endsWith('.json') && f !== 'index.json').sort()
  .map(file => JSON.parse(fs.readFileSync(`${seedDir}/${file}`, 'utf8')));
const seedsJson = `${JSON.stringify(seeds)}\n`;

const outputs = [[seedsFile, seedsJson, 'node scripts/build-form-engine-cjs.mjs'], [outfile, code, 'node scripts/build-form-engine-cjs.mjs'], [baselineFile, baselineJson, 'node scripts/build-form-engine-cjs.mjs'], [allSchemasFile, allSchemasJson, 'node scripts/build-form-engine-cjs.mjs']];
if (process.argv.includes('--check')) {
  let stale = false;
  for (const [file, content, fix] of outputs) {
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (current !== content) { console.error(`${file} is out of date: run ${fix}`); stale = true; }
  }
  if (stale) process.exit(1);
  console.log('up to date');
} else {
  for (const [file, content] of outputs) {
    fs.writeFileSync(file, content);
    console.log(`wrote ${file} (${content.length} bytes)`);
  }
}
