/**
 * Build CMS revision-1 seeds from the legacy inventory.
 *   npx vite-node scripts/build-form-seeds.ts
 * Writes src/formEngine/seed/<formId>.json and fails if any form loses parity or has lint errors.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fromInventory, legacyParity, lintSchema, type InventoryForm } from '../src/formEngine';

const inDir = path.resolve('redesign/inventory');
const outDir = path.resolve('src/formEngine/seed');
const HOSTED = ['claims', 'kyc', 'cdd', 'nfiu', 'identity'];
let failed = false;
const index: { id: string; title: string; category: string; route: string; fields: number; notes: number }[] = [];

for (const file of fs.readdirSync(inDir).filter(f => f.endsWith('.json')).sort()) {
  const inv = JSON.parse(fs.readFileSync(path.join(inDir, file), 'utf8')) as InventoryForm;
  if (!Array.isArray(inv.sections) || !HOSTED.includes(inv.category) || /chooser|landing/.test(inv.id)) continue;
  const rev = fromInventory(inv, { createdAt: '2026-01-01T00:00:00.000Z' });
  const parity = legacyParity(rev.schema, inv);
  const errors = lintSchema(rev.schema).filter(i => i.level === 'error');
  if (parity.length || errors.length) { failed = true; console.error(inv.id, { parity, errors }); }
  fs.writeFileSync(path.join(outDir, `${inv.id}.json`), JSON.stringify(rev, null, 2) + '\n');
  const count = (fs: any[]): number => fs.reduce((n, f) => n + 1 + count(f.children ?? []), 0);
  index.push({ id: inv.id, title: inv.title, category: inv.category, route: inv.route, fields: rev.schema.sections.reduce((n, s) => n + count(s.fields), 0), notes: rev.migrationNotes!.length });
}
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index, null, 2) + '\n');
console.log(`${index.length} forms, ${index.reduce((n, f) => n + f.fields, 0)} fields`);
if (failed) process.exit(1);
