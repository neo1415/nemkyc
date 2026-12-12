/**
 * Ratchet on explicit `any` in app code (P-05). The app compiles with `strict`; what is left
 * untyped is written out as `any`. Each folder may only go down: lower its number here when you
 * remove some, and never raise it. Tests are not counted.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', '..');
const ANY = /:\s*any\b|\bas any\b|<any\b|\bany\[\]/g;

// Folder under src/ (two levels for pages/ and components/) -> allowed count.
const BUDGET: Record<string, number> = {
  '(root)': 3,
  'api': 4,
  'components': 2,
  'components/analytics': 4,
  'components/common': 9,
  'components/gemini': 9,
  'components/identity': 9,
  'components/pdf': 18,
  'config': 5,
  'contexts': 10,
  'hooks': 45,
  'pages/admin': 529,
  'pages/auth': 12,
  'pages/cdd': 73,
  'pages/claims': 178,
  'pages/dashboard': 16,
  'pages/kyc': 22,
  'pages/nfiu': 24,
  'services': 96,
  'types': 72,
  'utils': 74,
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

function bucketOf(file: string): string {
  const parts = relative(SRC, file).split(sep);
  if (parts.length === 1) return '(root)';
  const deep = parts[0] === 'pages' || parts[0] === 'components';
  return deep && parts.length > 2 ? `${parts[0]}/${parts[1]}` : parts[0];
}

function countAny(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const file of walk(SRC)) {
    const n = (readFileSync(file, 'utf8').match(ANY) || []).length;
    if (n) counts[bucketOf(file)] = (counts[bucketOf(file)] || 0) + n;
  }
  return counts;
}

describe('explicit any budget', () => {
  const counts = countAny();
  const folders = [...new Set([...Object.keys(counts), ...Object.keys(BUDGET)])].sort();

  it.each(folders)('%s stays within its budget', (folder) => {
    const used = counts[folder] || 0;
    const allowed = BUDGET[folder] || 0;
    expect(used, `${folder} has ${used} explicit any; the budget is ${allowed}`).toBeLessThanOrEqual(allowed);
  });

  it('budgets are tight (lower a number when you remove an any)', () => {
    const loose = folders.filter((f) => (counts[f] || 0) < (BUDGET[f] || 0))
      .map((f) => `${f}: budget ${BUDGET[f]}, now ${counts[f] || 0}`);
    expect(loose).toEqual([]);
  });
});
