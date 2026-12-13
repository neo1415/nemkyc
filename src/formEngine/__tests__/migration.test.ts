/**
 * Proves the migration is lossless: every inventoried legacy form converts to a CMS schema whose
 * fields match the inventory exactly, except for the documented representation fixes.
 * Compared independently of the converter's own code paths (raw JSON vs converted JSON).
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { allFields, diffSchemas, fromInventory, legacyParity, lintSchema, type Field, type InventoryForm } from '..';

const dir = path.resolve(__dirname, '../../../redesign/inventory');
const forms: InventoryForm[] = fs.readdirSync(dir)
  .filter(f => f.endsWith('.json'))
  .map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
  .filter(d => d && Array.isArray(d.sections));

// Forms the CMS will host. Choosers and auth screens stay as code.
const cmsForms = forms.filter(f => ['claims', 'kyc', 'cdd', 'nfiu', 'identity'].includes(f.category) && !/chooser|landing/.test(f.id));

const flat = (fs: Field[], prefix = ''): [string, Field][] =>
  fs.flatMap(f => [[prefix + f.key, f] as [string, Field], ...flat(f.children ?? [], `${prefix}${f.key}[].`)]);

const PRESERVED: (keyof Field)[] = ['key', 'label', 'type', 'required', 'options', 'otherSpecifyField', 'verification',
  'autofillFrom', 'placeholder', 'helpText', 'defaultValue', 'minItems', 'maxItems', 'sourceRef'];

/** Undo the documented normalisations so converted conditions can be compared with raw ones. */
const denormCond = (c: any): any => {
  if (!c) return c;
  if (c.all) return { all: c.all.map(denormCond) };
  if (c.any) return { any: c.any.map(denormCond) };
  return c.op === 'contains' ? { ...c, op: 'in' } : c;
};
const rawCond = (c: any): any => {
  if (!c) return c;
  if (c.all) return { all: c.all.map(rawCond) };
  if (c.any) return { any: c.any.map(rawCond) };
  return c;
};

describe('legacy form migration', () => {
  it('finds every inventoried form the CMS will host (26 claims + 11 KYC/CDD/NFIU/verification)', () => {
    expect(cmsForms.filter(f => f.category === 'claims')).toHaveLength(26);
    expect(cmsForms).toHaveLength(37);
  });

  for (const inv of cmsForms) {
    describe(inv.id, () => {
      const rev = fromInventory(inv, { createdAt: '2026-01-01T00:00:00Z' });

      it('keeps every field, in order, with identical properties', () => {
        const before = inv.sections.flatMap(s => flat(s.fields).map(([p, f]) => [`${s.id}/${p}`, f] as [string, Field]));
        const after = rev.schema.sections.flatMap(s => flat(s.fields).map(([p, f]) => [`${s.id}/${p}`, f] as [string, Field]));
        expect(after.map(([p]) => p)).toEqual(before.map(([p]) => p));
        after.forEach(([p, f], i) => {
          const old = before[i][1];
          for (const prop of PRESERVED) expect({ p, prop, v: f[prop] }).toEqual({ p, prop, v: old[prop] });
          expect({ p, v: denormCond(f.showWhen) }).toEqual({ p, v: rawCond(old.showWhen) });
          expect({ p, v: denormCond(f.requiredWhen) }).toEqual({ p, v: rawCond(old.requiredWhen) });
        });
      });

      it('keeps sections, declaration and submit behaviour', () => {
        expect(rev.schema.sections.map(s => [s.id, s.title, s.description])).toEqual(inv.sections.map(s => [s.id, s.title, s.description]));
        expect(rev.schema.declaration).toEqual(inv.declaration);
        expect(rev.schema.postSubmit).toEqual(inv.postSubmit);
        expect(rev.schema.collection).toBe(inv.collection);
        expect(rev.schema.authRequired).toBe(inv.authRequired);
        expect(rev.legacy?.discrepancies).toEqual(inv.discrepancies ?? []);
      });

      it('reports parity with the legacy form', () => {
        expect(legacyParity(rev.schema, inv)).toEqual([]);
      });

      it('has no blocking lint errors', () => {
        const errors = lintSchema(rev.schema).filter(i => i.level === 'error');
        expect(errors).toEqual([]);
      });
    });
  }

  it('parity catches a changed required flag', () => {
    const inv = cmsForms.find(f => f.id === 'motor-claim')!;
    const rev = fromInventory(inv);
    const target = allFields(rev.schema).find(e => e.field.required)!.field;
    target.required = false;
    const changes = legacyParity(rev.schema, inv);
    expect(changes).toEqual([expect.objectContaining({ kind: 'changed', property: 'required', path: target.key, before: true, after: false })]);
  });

  it('diff reports added and removed fields', () => {
    const rev = fromInventory(cmsForms[0]);
    const next = JSON.parse(JSON.stringify(rev.schema));
    const removed = next.sections[0].fields.shift();
    next.sections[0].fields.push({ key: 'dashcam', label: 'Dashcam footage', type: 'file', required: false });
    const changes = diffSchemas(rev.schema, next);
    expect(changes).toContainEqual({ kind: 'removed', path: removed.key, label: removed.label });
    expect(changes).toContainEqual({ kind: 'added', path: 'dashcam', label: 'Dashcam footage' });
  });
});
