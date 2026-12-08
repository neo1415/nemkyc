import { describe, expect, it } from 'vitest';
import { evaluate, fromInventory, isFieldRequired, lintSchema, pruneHidden, resolveDateToken, validate, type FormSchema } from '..';

const base = (fields: FormSchema['sections'][number]['fields']): FormSchema => ({
  id: 't', title: 'T', category: 'claims', audience: 'any', route: '/t', collection: 't', authRequired: false,
  sections: [{ id: 's1', title: 'S1', fields }],
  postSubmit: { emailToCustomer: false, emailToAdmins: false, pdfGenerated: false },
});
const NOW = new Date(2026, 2, 15); // 15 Mar 2026

describe('conditions', () => {
  it('eq treats legacy "true" strings like booleans', () => {
    expect(evaluate({ field: 'a', op: 'eq', value: true }, { a: 'true' })).toBe(true);
    expect(evaluate({ field: 'a', op: 'eq', value: 'yes' }, { a: 'Yes' })).toBe(false);
  });
  it('in works on single and multi answers; contains on multi', () => {
    expect(evaluate({ field: 'a', op: 'in', value: ['x', 'y'] }, { a: 'y' })).toBe(true);
    expect(evaluate({ field: 'a', op: 'in', value: ['x'] }, { a: ['z', 'x'] })).toBe(true);
    expect(evaluate({ field: 'a', op: 'contains', value: 'x' }, { a: ['x'] })).toBe(true);
    expect(evaluate({ field: 'a', op: 'contains', value: 'x' }, { a: [] })).toBe(false);
  });
  it('all / any / truthy / falsy', () => {
    const c = { all: [{ field: 'a', op: 'truthy' as const }, { any: [{ field: 'b', op: 'falsy' as const }, { field: 'c', op: 'eq' as const, value: 1 }] }] };
    expect(evaluate(c, { a: 'x', b: '' })).toBe(true);
    expect(evaluate(c, { a: 'x', b: 'y', c: 2 })).toBe(false);
  });
  it('row-scoped references read the current repeater row', () => {
    expect(evaluate({ field: 'directors[].src', op: 'eq', value: 'Other' }, {}, { src: 'Other' })).toBe(true);
  });
});

describe('required and visibility', () => {
  const schema = base([
    { key: 'injured', label: 'Was anyone injured?', type: 'yesno', required: true },
    { key: 'injuries', label: 'Describe the injuries', type: 'textarea', required: true, showWhen: { field: 'injured', op: 'eq', value: 'yes' } },
    { key: 'lastInspection', label: 'Date of last inspection', type: 'date', required: false, showWhen: { field: 'injured', op: 'eq', value: 'yes' } },
    { key: 'police', label: 'Police station', type: 'text', required: false, requiredWhen: { field: 'injured', op: 'eq', value: 'yes' } },
  ]);

  it('a hidden required field never blocks', () => {
    expect(isFieldRequired(schema.sections[0].fields[1], { injured: 'no' })).toBe(false);
    expect(validate(schema, { injured: 'no' })).toEqual([]);
  });
  it('a hidden optional date with junk never blocks (legacy bug)', () => {
    expect(validate(schema, { injured: 'no', lastInspection: 'not a date' })).toEqual([]);
  });
  it('shown + required + requiredWhen are enforced', () => {
    const errs = validate(schema, { injured: 'yes' }).map(e => e.key);
    expect(errs).toEqual(['injuries', 'police']);
  });
  it('pruneHidden drops answers to hidden questions', () => {
    expect(pruneHidden(schema, { injured: 'no', injuries: 'old text', police: 'Maroko' })).toEqual({ injured: 'no', police: 'Maroko' });
  });
});

describe('value checks', () => {
  it('phone: legacy pattern plus at least 10 digits', () => {
    const s = base([{ key: 'p', label: 'Phone', type: 'phone', required: true, validation: { pattern: '^(\\+\\d{1,4}|0)[\\d\\s\\-\\(\\)]{9,}$', minDigits: 10 } }]);
    expect(validate(s, { p: '0803 123 4567' })).toEqual([]);
    expect(validate(s, { p: '+234 803 123 4567' })).toEqual([]);
    expect(validate(s, { p: '0803-12' })).toHaveLength(1);
    expect(validate(s, { p: '0( ) - ( ) - ( )' })[0].message).toMatch(/10 digits/);
  });
  it('dates: today / tomorrow / 18 years', () => {
    const s = base([
      { key: 'loss', label: 'Date of loss', type: 'date', required: true, validation: { maxDate: 'today' } },
      { key: 'dob', label: 'Date of birth', type: 'date', required: true, validation: { maxDate: 'today-18y' } },
    ]);
    expect(validate(s, { loss: '2026-03-15', dob: '2008-03-15' }, { now: NOW })).toEqual([]);
    const errs = validate(s, { loss: '2026-03-16', dob: '2008-03-16' }, { now: NOW });
    expect(errs.map(e => e.message)).toEqual(['Date cannot be in the future', 'Must be at least 18 years ago']);
  });
  it('a picked day is the customer\'s calendar day, west of Greenwich too', () => {
    const s = base([{ key: 'loss', label: 'Date of loss', type: 'date', required: true, validation: { maxDate: 'today' } }]);
    const before = process.env.TZ;
    try {
      for (const zone of ['America/New_York', 'Africa/Lagos', 'Pacific/Auckland']) {
        process.env.TZ = zone;
        const now = new Date(2026, 2, 15, 12);
        expect({ zone, errors: validate(s, { loss: '2026-03-15' }, { now }) }).toEqual({ zone, errors: [] });
        expect({ zone, n: validate(s, { loss: '2026-03-16' }, { now }).length }).toEqual({ zone, n: 1 });
      }
    } finally {
      if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
    }
  });
  it('date tokens resolve', () => {
    expect(resolveDateToken('tomorrow', NOW)!.getDate()).toBe(16);
    expect(resolveDateToken('today-18y', NOW)!.getFullYear()).toBe(2008);
  });
  it('options must be one of the choices; checkbox must be ticked', () => {
    const s = base([
      { key: 'c', label: 'Cover', type: 'select', required: true, options: [{ value: 'a', label: 'A' }] },
      { key: 'ok', label: 'I agree', type: 'checkbox', required: true },
    ]);
    expect(validate(s, { c: 'b', ok: false }).map(e => e.message)).toEqual(['Choose one of the options', 'Tick this box to continue']);
  });
  it('repeaters validate each row with row-scoped rules', () => {
    const s = base([{ key: 'directors', label: 'Directors', type: 'repeater', required: true, minItems: 1, children: [
      { key: 'src', label: 'Source of income', type: 'select', required: true, options: [{ value: 'Salary', label: 'Salary' }, { value: 'Other', label: 'Other' }] },
      { key: 'srcOther', label: 'Please specify', type: 'text', required: true, showWhen: { field: 'directors[].src', op: 'eq', value: 'Other' } },
    ] }]);
    expect(validate(s, { directors: [] })[0].message).toMatch(/at least one/);
    expect(validate(s, { directors: [{ src: 'Salary' }] })).toEqual([]);
    expect(validate(s, { directors: [{ src: 'Other' }] }).map(e => e.path)).toEqual(['directors[0].srcOther']);
  });
});

describe('converter normalisations', () => {
  it('string "in" becomes contains; phrase dates become tokens; prose phone rule becomes regex', () => {
    const rev = fromInventory({
      ...base([
        { key: 'cause', label: 'Cause', type: 'multiselect', required: true, options: [{ value: 'Pest', label: 'Pest' }] },
        { key: 'pest', label: 'Specify', type: 'text', required: false, showWhen: { field: 'cause', op: 'in', value: 'Pest' } },
        { key: 'dob', label: 'DOB', type: 'date', required: true, validation: { maxDate: 'today minus 18 years' } },
        { key: 'phone', label: 'Phone', type: 'phone', required: true, validation: { pattern: 'validatePhone: >=10 digits and ^(...)$' } },
      ]),
      sourceFiles: ['x.tsx'], discrepancies: ['d1'],
    });
    const [, pest, dob, phone] = rev.schema.sections[0].fields;
    expect(pest.showWhen).toEqual({ field: 'cause', op: 'contains', value: 'Pest' });
    expect(dob.validation!.maxDate).toBe('today-18y');
    expect(phone.validation).toMatchObject({ pattern: '^(\\+\\d{1,4}|0)[\\d\\s\\-\\(\\)]{9,}$', minDigits: 10 });
    expect(rev.migrationNotes).toHaveLength(3);
    expect(rev.legacy).toEqual({ sourceFiles: ['x.tsx'], discrepancies: ['d1'] });
  });
});

describe('lint', () => {
  it('flags dangling references, loops, missing options and duplicate keys', () => {
    const issues = lintSchema(base([
      { key: 'a', label: 'A', type: 'text', required: false, showWhen: { field: 'b', op: 'truthy' } },
      { key: 'b', label: 'B', type: 'text', required: false, showWhen: { field: 'a', op: 'truthy' } },
      { key: 'c', label: 'C', type: 'text', required: false, showWhen: { field: 'gone', op: 'truthy' } },
      { key: 'd', label: 'D', type: 'select', required: true },
      { key: 'a', label: 'A again', type: 'text', required: false },
    ]));
    const msgs = issues.filter(i => i.level === 'error').map(i => i.message).join('\n');
    expect(msgs).toMatch(/Rules loop/);
    expect(msgs).toMatch(/"gone"/);
    expect(msgs).toMatch(/no options/);
    expect(msgs).toMatch(/overwrite/);
  });
});

import { fromStored, toStored } from '..';
describe('numbered storage keys (legacy pictureOfLoss1, 2, …)', () => {
  const s = base([{ key: 'pictureOfLoss{n}', label: 'Pictures', type: 'files', required: true }, { key: 'name', label: 'Name', type: 'text', required: false }]);
  it('expands for storage and collapses back', () => {
    const stored = toStored(s, { 'pictureOfLoss{n}': ['a', 'b', 'c'], name: 'x' });
    expect(stored).toEqual({ pictureOfLoss1: 'a', pictureOfLoss2: 'b', pictureOfLoss3: 'c', name: 'x' });
    expect(fromStored(s, { pictureOfLoss2: 'b', pictureOfLoss1: 'a', pictureOfLoss10: 'j', name: 'x' })).toEqual({ 'pictureOfLoss{n}': ['a', 'b', 'j'], name: 'x' });
  });
});
