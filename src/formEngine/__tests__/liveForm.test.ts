import { describe, expect, it } from 'vitest';
import { answerKeyChanges, answerKeyShape, missingRequired, type FormSchema } from '..';

const base: FormSchema = {
  id: 'f', title: 'F', category: 'claims', audience: 'any', route: '/f', collection: 'f', authRequired: false,
  sections: [{ id: 's', title: 'S', fields: [
    { key: 'note', label: 'Note', type: 'static', required: false },
    { key: 'name', label: 'Name', type: 'text', required: true },
    { key: 'doctor', label: 'Doctor', type: 'text', required: false },
    { key: 'usual', label: 'Usual?', type: 'select', required: true, showWhen: { field: 'doctor', op: 'truthy' }, options: [{ value: 'yes', label: 'Yes' }] },
    { key: 'rows', label: 'Rows', type: 'repeater', required: false, children: [{ key: 'who', label: 'Who', type: 'text', required: true }] },
  ] }],
  postSubmit: { emailToCustomer: false, emailToAdmins: false, pdfGenerated: false },
} as FormSchema;
const clone = (): FormSchema => JSON.parse(JSON.stringify(base));

describe('live form keys', () => {
  it('lists stored answer paths with types, without display-only text', () => {
    expect(answerKeyShape(base)).toEqual({ name: 'text', doctor: 'text', usual: 'select', rows: 'repeater', 'rows[].who': 'text' });
  });

  it('allows wording, order, required and choice changes', () => {
    const next = clone();
    next.sections[0].fields.reverse();
    next.sections[0].fields[0].label = 'Rows of people';
    next.sections[0].fields.find(f => f.key === 'doctor')!.required = true;
    next.sections[0].fields.find(f => f.key === 'usual')!.options = [{ value: 'no', label: 'No' }];
    next.sections[0].fields = next.sections[0].fields.filter(f => f.type !== 'static');
    expect(answerKeyChanges(base, next)).toEqual([]);
  });

  it('refuses removed, renamed, retyped and new keys', () => {
    const next = clone();
    next.sections[0].fields[1].key = 'fullName';
    next.sections[0].fields[2].type = 'textarea';
    next.sections[0].fields[4].children![0].key = 'person';
    expect(answerKeyChanges(base, next).map(p => p.path).sort()).toEqual(['doctor', 'fullName', 'name', 'rows[].person', 'rows[].who']);
  });
});

describe('missingRequired', () => {
  it('checks visible required answers, including list rows, by presence only', () => {
    expect(missingRequired(base, { name: 'Ada', doctor: '' }).map(m => m.path)).toEqual([]);
    expect(missingRequired(base, { name: '', doctor: 'Dr Bola', rows: [{ who: '' }] }).map(m => m.path)).toEqual(['name', 'usual', 'rows[0].who']);
  });
});
