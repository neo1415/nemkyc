import { describe, expect, it, vi } from 'vitest';

vi.mock('@/firebase/config', () => ({ db: {}, auth: {}, storage: {} }));

import { moneyInsuranceSchema } from '@/pages/claims/MoneyInsuranceClaim';

// QA blocker: "Locked in safe" claims could not be sent. The transit-only questions default to ''
// and `oneOf(['yes', 'no'])` rejected '' even though they were hidden and not required.

const base = {
  policyNumber: 'P-1',
  periodOfCoverFrom: new Date('2026-01-01'),
  periodOfCoverTo: new Date('2026-12-31'),
  companyName: 'Acme',
  address: '1 Road',
  phone: '08012345678',
  email: 'a@example.com',
  lossDate: new Date('2026-06-01'),
  lossTime: '10:00',
  lossLocation: 'Office',
  discovererName: 'Ada',
  discovererPosition: '',
  discovererSalary: 0,
  policeEscort: '',
  amountAtStart: 0,
  disbursements: 0,
  doubtIntegrity: '',
  integrityExplanation: '',
  safeType: '',
  keyholders: [] as Array<{ name: string; position: string; salary: number }>,
  howItHappened: 'Stolen',
  policeNotified: 'no',
  policeStation: '',
  previousLoss: 'no',
  lossAmount: 100,
  lossDescription: 'Cash',
  agreeToDataPrivacy: true,
  declarationTrue: true,
  signature: 'Ada',
};

const errorsFor = async (values: Record<string, unknown>) => {
  try {
    await moneyInsuranceSchema.validate(values, { abortEarly: false });
    return {} as Record<string, string>;
  } catch (error) {
    const out: Record<string, string> = {};
    for (const inner of (error as { inner: Array<{ path: string; message: string }> }).inner) out[inner.path] = inner.message;
    return out;
  }
};

describe('Money Insurance claim schema', () => {
  it('lets a "Locked in safe" claim through with the transit questions left empty', async () => {
    const errors = await errorsFor({
      ...base,
      moneyLocation: 'safe',
      safeType: 'Fireproof',
      keyholders: [{ name: 'Bola', position: 'Cashier', salary: 1000 }],
    });
    expect(errors.policeEscort).toBeUndefined();
    expect(errors.doubtIntegrity).toBeUndefined();
    expect(Object.keys(errors).filter((k) => /policeEscort|doubtIntegrity/.test(k))).toEqual([]);
  });

  it('still asks the transit questions, in plain English, when the money was in transit', async () => {
    const errors = await errorsFor({ ...base, moneyLocation: 'transit' });
    expect(errors.policeEscort).toBe('Police escort information is required');
    expect(errors.doubtIntegrity).toBe('Integrity information is required');
  });

  it('accepts yes or no for the transit questions and nothing else', async () => {
    const ok = await errorsFor({ ...base, moneyLocation: 'transit', policeEscort: 'no', doubtIntegrity: 'no' });
    expect(ok.policeEscort).toBeUndefined();
    expect(ok.doubtIntegrity).toBeUndefined();
    const bad = await errorsFor({ ...base, moneyLocation: 'transit', policeEscort: 'maybe', doubtIntegrity: 'no' });
    expect(bad.policeEscort).toBe('Police escort information is required');
  });

  it('never names a field by its code name when a yes/no answer is missing', async () => {
    const errors = await errorsFor({ ...base, moneyLocation: 'safe', policeNotified: '', previousLoss: '' });
    expect(errors.policeNotified).toBe('Police notification status is required');
    expect(errors.previousLoss).toBe('Previous loss status is required');
  });
});
