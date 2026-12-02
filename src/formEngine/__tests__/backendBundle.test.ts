import { it } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

// The backend validates with a CommonJS build of this engine. Fail if it was not rebuilt.
it('apps/backend/src/lib/formEngine.generated.cjs matches src/formEngine', () => {
  execFileSync(process.execPath, ['scripts/build-form-engine-cjs.mjs', '--check'], { cwd: path.resolve(__dirname, '../../..'), stdio: 'pipe' });
}, 60000);
