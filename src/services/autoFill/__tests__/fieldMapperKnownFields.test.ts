// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { FieldMapper } from '../FieldMapper';
import { findFormField } from '../../../utils/autoFill/fieldMatching';
import { hasFormPath } from '../../../hooks/useAutoFill';

// Audit L-09: autofill wrote "dob", "birthstate", "birthlga" as stray keys and never filled the
// form's real "dateOfBirth" / "placeOfBirth".

const form = (html: string) => {
  const el = document.createElement('form');
  el.innerHTML = html;
  return el;
};
const nin = { firstName: 'Ada', lastName: 'Obi', gender: 'female' as const, dateOfBirth: '1990-04-02', birthstate: 'Lagos', birthlga: 'Ikeja' };

describe('hasFormPath', () => {
  it('finds plain and nested fields, empty or not', () => {
    const values = { dateOfBirth: '', directors: [{ dob: undefined }] };
    expect(hasFormPath(values, 'dateOfBirth')).toBe(true);
    expect(hasFormPath(values, 'directors.0.dob')).toBe(true);
    expect(hasFormPath(values, 'dob')).toBe(false);
    expect(hasFormPath(values, 'directors.1.dob')).toBe(false);
  });
});

describe('findFormField', () => {
  it('returns null for a name the form does not have', () => {
    expect(findFormField(form('<input name="firstName">'), 'birthlga', () => false)).toBeNull();
    expect(findFormField(form('<input name="firstName">'), 'birthlga')).toBeNull();
  });
  it('stands in for a form field that has no DOM input', () => {
    const el = findFormField(form(''), 'gender', (n) => n === 'gender');
    expect(el?.getAttribute('data-virtual')).toBe('true');
  });
});

describe('FieldMapper with the form\'s own fields', () => {
  it('fills dateOfBirth and placeOfBirth on an individual form, and nothing that is not there', () => {
    const values = { firstName: '', lastName: '', gender: '', dateOfBirth: '', placeOfBirth: '' };
    const mapper = new FieldMapper();
    mapper.setFormFieldCheck((n) => hasFormPath(values, n));
    const mapped = mapper.mapNINFields(nin, form('<input name="firstName"><input name="lastName">'));
    const names = mapped.map((m) => m.formFieldName);
    expect(names).toEqual(expect.arrayContaining(['firstName', 'lastName', 'gender', 'dateOfBirth', 'placeOfBirth']));
    for (const stray of ['dob', 'birthstate', 'birthlga']) expect(names).not.toContain(stray);
  });

  it('still fills dob on a form that names it dob', () => {
    const values = { directors: [{ firstName: '', lastName: '', dob: undefined }] };
    const mapper = new FieldMapper();
    mapper.setFormFieldCheck((n) => hasFormPath(values, n));
    const names = mapper.mapNINFields(nin, form(''), 'directors.0.').map((m) => m.formFieldName);
    expect(names).toContain('directors.0.dob');
    expect(names).not.toContain('directors.0.dateOfBirth');
  });
});
