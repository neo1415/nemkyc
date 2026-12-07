/**
 * "No answer is lost" checks, across the three places a customer's answers live:
 *   1. the legacy form page (what customers fill in today),
 *   2. the Form CMS schema built from the inventory (what they will fill in),
 *   3. the staff record viewer and PDF (what staff see).
 * Step 2 is proven field-by-field in src/formEngine/__tests__/migration.test.ts. This file checks
 * 1 → inventory against the page source, and that staff screens show every saved answer.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { otherAnswerKeys, SYSTEM_KEYS } from '@/pages/admin/otherAnswers';

const ROOT = path.resolve(__dirname, '../..');
const INV = path.join(ROOT, 'redesign/inventory');

type InvField = { key: string; type: string; children?: InvField[] };
const flat = (fields: InvField[]): InvField[] => fields.flatMap(f => [f, ...flat(f.children ?? [])]);
const forms = fs.readdirSync(INV).filter(f => f.endsWith('.json')).flatMap(f => {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(INV, f), 'utf8'));
    return d && Array.isArray(d.sections) && ['claims', 'kyc', 'cdd', 'nfiu', 'identity'].includes(d.category) ? [d] : [];
  } catch { return []; }
});

describe('legacy form pages → inventory', () => {
  it('every field name a live form page uses is in the inventory (redesign/tools/form-field-audit.mjs)', () => {
    // Throws with the script's report if any name is unexplained.
    execFileSync(process.execPath, [path.join(ROOT, 'redesign/tools/form-field-audit.mjs')], { cwd: ROOT, encoding: 'utf8' });
  });
});

describe('staff record viewer and PDF show every saved answer', () => {
  it('no form field is named like a system key (those are left out of "Other answers")', () => {
    const clashes = forms.flatMap(form => form.sections.flatMap((s: { fields: InvField[] }) => flat(s.fields))
      .filter((f: InvField) => f.type !== 'static' && (SYSTEM_KEYS.has(f.key) || f.key.startsWith('_')))
      .map((f: InvField) => `${form.id}.${f.key}`));
    expect(clashes).toEqual([]);
  });

  it('lists answers the layout did not show, in saved order, skipping empty values and bookkeeping', () => {
    const record = {
      id: 'abc', status: 'pending', ticketId: 'MOT-1', claim: { step: 'registered' },
      insuredSurname: 'Okafor', employerPhone: '0800', notes: '', emptyList: [''],
      directors: [{ firstName: 'Ada' }], naicomCertificate: 'https://firebasestorage.googleapis.com/x', _internal: 1,
    };
    expect(otherAnswerKeys(record, ['insuredSurname'])).toEqual(['employerPhone', 'directors', 'naicomCertificate']);
  });

  it('keeps answers of any value type, including false and 0', () => {
    expect(otherAnswerKeys({ hasWitness: false, count: 0, when: new Date(0) }, [])).toEqual(['hasWitness', 'count', 'when']);
  });
});
