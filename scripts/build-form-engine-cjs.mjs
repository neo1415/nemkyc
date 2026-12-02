/**
 * Bundle src/formEngine (pure TS) to CommonJS for the Express backend, so the browser and the
 * server validate with the same code.  node scripts/build-form-engine-cjs.mjs [--check]
 * --check exits 1 if the committed bundle is out of date (used by tests).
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
if (process.argv.includes('--check')) {
  const current = fs.existsSync(outfile) ? fs.readFileSync(outfile, 'utf8') : '';
  if (current !== code) { console.error(`${outfile} is out of date: run node scripts/build-form-engine-cjs.mjs`); process.exit(1); }
  console.log('up to date');
} else {
  fs.writeFileSync(outfile, code);
  console.log(`wrote ${outfile} (${code.length} bytes)`);
}
