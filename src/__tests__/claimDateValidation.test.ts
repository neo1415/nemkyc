import { describe, expect, it } from 'vitest';
import * as yup from 'yup';
import {
  createDOBValidation, createEmailValidation, createFromDateValidation, createPhoneValidation, createToDateValidation,
} from '@/utils/validation';

/**
 * Audit L-03: these helpers rejected empty values in their own custom test, so `.optional()`,
 * `.notRequired()` and hidden conditional fields still blocked submission on about ten claim forms.
 */
const errorsOf = async (schema: yup.AnySchema, value: unknown) => {
  try {
    await schema.validate(value, { abortEarly: false });
    return [];
  } catch (e) {
    return (e as yup.ValidationError).errors;
  }
};

describe('shared field validators (audit L-03)', () => {
  const helpers = { createFromDateValidation, createToDateValidation, createDOBValidation, createEmailValidation, createPhoneValidation };

  for (const [name, make] of Object.entries(helpers)) {
    it(`${name}: still required by default`, async () => {
      expect(await errorsOf(make(), '')).not.toHaveLength(0);
      expect(await errorsOf(make(), undefined)).not.toHaveLength(0);
    });

    it(`${name}: .optional()/.notRequired() accept an empty answer`, async () => {
      expect(await errorsOf(make().optional(), undefined)).toEqual([]);
      expect(await errorsOf(make().notRequired(), '')).toEqual([]);
    });
  }

  it('still rejects a bad value when one is given', async () => {
    expect(await errorsOf(createEmailValidation().optional(), 'not-an-email')).not.toHaveLength(0);
    expect(await errorsOf(createPhoneValidation().optional(), '12')).not.toHaveLength(0);
  });
});

describe('claim form patterns that were blocked', () => {
  it('Smart protection forms: the four optional incapacity dates may be left empty', async () => {
    const schema = yup.object({
      totalIncapacityFrom: createFromDateValidation().optional(),
      totalIncapacityTo: createToDateValidation().optional(),
      partialIncapacityFrom: createFromDateValidation().optional(),
      partialIncapacityTo: createToDateValidation().optional(),
    });
    expect(await errorsOf(schema, {})).toEqual([]);
  });

  it('Burglary / Fire: a date that only applies after "Yes" is not needed after "No"', async () => {
    const schema = yup.object({
      policeInformed: yup.boolean(),
      policeDate: createFromDateValidation().when('policeInformed', {
        is: true, then: s => s.required('Police date required'), otherwise: s => s.notRequired(),
      }),
    });
    expect(await errorsOf(schema, { policeInformed: false })).toEqual([]);
    expect(await errorsOf(schema, { policeInformed: true })).toContain('Police date required');
  });

  it('Employers Liability: date of employment follows the string "true"/"false" select', async () => {
    const schema = yup.object({
      isInDirectEmployment: yup.boolean().required(),
      dateOfEmployment: createFromDateValidation().when('isInDirectEmployment', {
        is: true, then: s => s.required('Date of employment is required'), otherwise: s => s.notRequired(),
      }),
      totallyDisabled: yup.string().required(),
      dateStoppedWorking: createFromDateValidation().when('totallyDisabled', {
        is: 'yes', then: s => s.required('Date stopped working required'), otherwise: s => s.notRequired(),
      }),
    });
    expect(await errorsOf(schema, { isInDirectEmployment: 'false', totallyDisabled: 'no' })).toEqual([]);
    expect(await errorsOf(schema, { isInDirectEmployment: 'true', totallyDisabled: 'no' })).toContain('Date of employment is required');
  });

  it('Combined GPA: discharge date is not required once treatment is answered "No"', async () => {
    const schema = yup.object({
      receivingTreatment: yup.string(),
      stillInHospital: yup.string(),
      dischargeDate: yup.date().when(['receivingTreatment', 'stillInHospital'], {
        is: (r: string, s: string) => r === 'yes' && s === 'no',
        then: s => s.required('Discharge date required'),
        otherwise: s => s.notRequired(),
      }),
    });
    expect(await errorsOf(schema, { receivingTreatment: 'no', stillInHospital: 'no' })).toEqual([]);
    expect(await errorsOf(schema, { receivingTreatment: 'yes', stillInHospital: 'no' })).toContain('Discharge date required');
  });
});
