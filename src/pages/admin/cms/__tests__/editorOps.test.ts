import { describe, expect, it } from 'vitest';
import type { FormSchema } from '@/formEngine';
import { addSection, deleteField, deleteSection, describeCondition, duplicateField, insertField, keyFromLabel, moveField, moveFieldToSection, newField, topLevelKeys, updateField } from '../editorOps';

const schema = (): FormSchema => ({
  id: 'f', title: 'F', category: 'claims', audience: 'any', route: '/f', collection: 'f', authRequired: false,
  postSubmit: { emailToCustomer: false, emailToAdmins: false, pdfGenerated: false },
  sections: [
    { id: 'a', title: 'A', fields: [
      { key: 'injured', label: 'Was anyone injured?', type: 'yesno', required: true, options: [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] },
      { key: 'injuries', label: 'Describe the injuries', type: 'textarea', required: true, showWhen: { field: 'injured', op: 'eq', value: true } },
    ] },
    { id: 'b', title: 'B', fields: [] },
  ],
});

describe('editor operations', () => {
  it('makes unique camelCase keys from labels', () => {
    expect(keyFromLabel('Date of loss', new Set())).toBe('dateOfLoss');
    expect(keyFromLabel('Date of loss', new Set(['dateOfLoss']))).toBe('dateOfLoss2');
    expect(keyFromLabel('2nd driver?', new Set())).toBe('q2ndDriver');
    expect(keyFromLabel('!!!', new Set())).toBe('question');
  });

  it('inserts, updates and never mutates the input', () => {
    const s = schema();
    const f = newField('date', 'Date of loss', topLevelKeys(s));
    const s2 = insertField(s, 0, 1, f);
    expect(s.sections[0].fields).toHaveLength(2);
    expect(s2.sections[0].fields.map(x => x.key)).toEqual(['injured', 'dateOfLoss', 'injuries']);
    expect(s2.sections[0].fields[1].validation).toEqual({ maxDate: 'today' });
    const s3 = updateField(s2, { s: 0, f: [1] }, { required: false, helpText: undefined });
    expect(s3.sections[0].fields[1].required).toBe(false);
    expect(s2.sections[0].fields[1].required).toBe(true);
  });

  it('moves within and between sections', () => {
    const { schema: s2, addr } = moveField(schema(), { s: 0, f: [0] }, 1);
    expect(s2.sections[0].fields[1].key).toBe('injured');
    expect(addr).toEqual({ s: 0, f: [1] });
    expect(moveField(schema(), { s: 0, f: [0] }, -1).addr).toEqual({ s: 0, f: [0] });
    const moved = moveFieldToSection(schema(), { s: 0, f: [1] }, 1);
    expect(moved.schema.sections[1].fields[0].key).toBe('injuries');
  });

  it('duplicates with a new key and no legacy source reference', () => {
    const s = updateField(schema(), { s: 0, f: [0] }, { sourceRef: 'x.tsx:1' });
    const { schema: s2 } = duplicateField(s, { s: 0, f: [0] });
    expect(s2.sections[0].fields[1]).toMatchObject({ key: 'wasAnyoneInjured', label: 'Was anyone injured?' });
    expect(s2.sections[0].fields[1].sourceRef).toBeUndefined();
  });

  it('refuses to delete a question other rules depend on', () => {
    expect(deleteField(schema(), { s: 0, f: [0] }).blockedBy).toEqual(['Describe the injuries']);
    expect(deleteField(schema(), { s: 0, f: [1] }).schema.sections[0].fields).toHaveLength(1);
  });

  it('sections: add with unique id, refuse deleting non-empty or last', () => {
    const s = addSection(schema(), 'A');
    expect(s.sections.map(x => x.id)).toEqual(['a', 'b', 'a-2']);
    expect(deleteSection(schema(), 0).blockedBy[0]).toMatch(/still has 2/);
    expect(deleteSection(schema(), 1).schema.sections).toHaveLength(1);
  });

  it('describes conditions in plain words', () => {
    expect(describeCondition(schema(), { field: 'injured', op: 'eq', value: true })).toBe('Was anyone injured? is "Yes"');
    expect(describeCondition(schema(), undefined)).toBe('Always');
    expect(describeCondition(schema(), { all: [{ field: 'injured', op: 'truthy' }, { field: 'x', op: 'gt', value: 5 }] })).toBe('Was anyone injured? is answered and x is more than 5');
  });
});
