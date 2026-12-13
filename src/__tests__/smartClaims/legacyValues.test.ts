import { describe, expect, it } from 'vitest';
import { DEFAULT_ENGINE_FORMS, parseEngineForms } from '../../config/formEngineForms';
import { dateToDay, dayToDate, fromDraftValues, toDraftValues, toLegacyFormData } from '../../pages/claims/smartEngine/legacyValues';
import { SMART_CLAIM_FORM_IDS, smartClaimSchema } from '../../pages/claims/smartEngine/smartClaimForms';

const schema = smartClaimSchema('smart-students-protection-claim');

describe('VITE_FORM_ENGINE_FORMS', () => {
  it('on this branch, unset means the five Smart forms', () => {
    expect([...parseEngineForms(undefined)].sort()).toEqual([...SMART_CLAIM_FORM_IDS].sort());
    expect(parseEngineForms(DEFAULT_ENGINE_FORMS).size).toBe(5);
  });
  it('is off when set but empty', () => {
    expect(parseEngineForms('').size).toBe(0);
    expect(parseEngineForms(' , ').size).toBe(0);
  });
  it('lists form ids, spaces ignored', () => {
    const forms = parseEngineForms('smart-students-protection-claim, smart-artisan-protection-claim');
    expect([...forms]).toEqual(['smart-students-protection-claim', 'smart-artisan-protection-claim']);
    expect(forms.has('smart-motorist-protection-claim')).toBe(false);
  });
  it('every Smart form id has a schema with that id', () => {
    expect(SMART_CLAIM_FORM_IDS).toHaveLength(5);
    for (const id of SMART_CLAIM_FORM_IDS) expect(smartClaimSchema(id).id).toBe(id);
  });
});

describe('calendar days', () => {
  it('a day is local midnight, in any time zone', () => {
    const before = process.env.TZ;
    try {
      for (const zone of ['America/Los_Angeles', 'Africa/Lagos', 'Pacific/Auckland']) {
        process.env.TZ = zone;
        const date = dayToDate('2026-03-05')!;
        expect([zone, date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([zone, 2026, 2, 5, 0]);
        expect(dateToDay(date)).toBe('2026-03-05');
        // What an old draft or an old payload may hold.
        expect(dateToDay(date.toString())).toBe('2026-03-05');
        expect(dateToDay(date.toISOString())).toBe('2026-03-05');
      }
    } finally {
      if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
    }
  });
  it('rejects what is not a day', () => {
    expect(dayToDate('')).toBeNull();
    expect(dayToDate('05/03/2026')).toBeNull();
    expect(dayToDate(undefined)).toBeNull();
    expect(dateToDay('')).toBeUndefined();
    expect(dateToDay('not a date')).toBeUndefined();
    expect(dateToDay(new Date(Number.NaN))).toBeUndefined();
  });
});

describe('old payload shape', () => {
  it('an empty form: text as "", ticks false, no dates, no choice, no rows', () => {
    expect(toLegacyFormData(schema, {})).toEqual({
      policyNumber: '', nameOfInsured: '', address: '', phone: '', email: '',
      accidentTime: '', accidentLocation: '', accidentDescription: '', injuryDescription: '',
      witnesses: [], doctorNameAddress: '',
      otherInsurerName: '', otherInsurerAddress: '', otherInsurerPolicyNumber: '',
      agreeToDataPrivacy: false, declarationTrue: false, signature: '',
    });
  });
  it('never sends the display-only notices or anything the form does not ask', () => {
    const out = toLegacyFormData(schema, { dataPrivacyNotice: 'x', declarationNotice: 'y', somethingElse: 'z' });
    expect(out).not.toHaveProperty('dataPrivacyNotice');
    expect(out).not.toHaveProperty('declarationNotice');
    expect(out).not.toHaveProperty('somethingElse');
  });
  it('a cleared choice or date is left out, like one never made', () => {
    const out = toLegacyFormData(schema, { isUsualDoctor: '', totalIncapacityFrom: '' });
    expect(out).not.toHaveProperty('isUsualDoctor');
    expect(out).not.toHaveProperty('totalIncapacityFrom');
  });
  it('witness rows always have both parts as text', () => {
    expect(toLegacyFormData(schema, { witnesses: [{ name: 'A' }, {}] }).witnesses).toEqual([{ name: 'A', address: '' }, { name: '', address: '' }]);
  });
});

describe('drafts', () => {
  it('dates are kept as dates and come back as days; everything else is untouched', () => {
    const answers = { policyNumber: 'P1', accidentDate: '2026-03-05', totalIncapacityTo: '', witnesses: [{ name: 'A', address: 'B' }], agreeToDataPrivacy: true };
    const draft = toDraftValues(schema, answers);
    expect(draft).toEqual({ policyNumber: 'P1', accidentDate: new Date(2026, 2, 5), witnesses: [{ name: 'A', address: 'B' }], agreeToDataPrivacy: true });
    expect(fromDraftValues(schema, draft)).toEqual({ policyNumber: 'P1', accidentDate: '2026-03-05', witnesses: [{ name: 'A', address: 'B' }], agreeToDataPrivacy: true });
  });
});
