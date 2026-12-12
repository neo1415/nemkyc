/**
 * The emulator seed writes each collection's documents under the keys the real form writes
 * (redesign/tools/seedFormValues.cjs), with realistic values.
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { SUBMISSION_COLLECTIONS } from '../../config/submissionCatalog';

const require = createRequire(import.meta.url);
const { schemaForCollection, answersFor } = require('../../../redesign/tools/seedFormValues.cjs') as {
  schemaForCollection: (c: string) => { id: string; sections: { fields: { key: string; type: string }[] }[] } | null;
  answersFor: (schema: unknown, ctx: unknown, h: unknown) => Record<string, unknown>;
};

let seed = 7;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
const int = (min: number, max: number) => Math.floor(min + rand() * (max - min + 1));
let n = 1;
const h = {
  pick, int, DAY: 86400000, FIRST: ['Ada', 'Bola'], LAST: ['Obi', 'Eze'], MAKES: ['Toyota Corolla'],
  person: () => ({ first: 'Bola', last: 'Eze', full: 'Bola Eze (TEST)', email: 'bola.eze@example.com' }),
  fakeAddress: () => '1 Test Close, Ikeja, Lagos (TEST)', fakePhone: () => '+234 800 000 0001',
  fakeNin: () => String(n++).padStart(11, '0'), fakeBvn: () => '00000000001', fakeRc: () => 'RC0000001',
  iso: (d: Date) => d.toISOString().slice(0, 10),
};
const ctx = { date: new Date('2026-11-01T10:00:00Z'), p: { first: 'Ada', last: 'Obi', full: 'Ada Obi (TEST)', email: 'ada.obi@example.com' }, company: 'Okafor Logistics Ltd (TEST)', policy: 'P/TEST/2026/00001', fileUrl: 'https://example.com/doc.pdf' };

describe('emulator seed answers', () => {
  it('every submission collection has a real form schema', () => {
    for (const { collection } of SUBMISSION_COLLECTIONS) expect(schemaForCollection(collection), collection).not.toBeNull();
  });

  it('Corporate CDD documents use the Corporate CDD keys, not Corporate KYC ones', () => {
    const schema = schemaForCollection('corporate-kyc')!;
    expect(schema.id).toBe('corporate-cdd');
    const data = answersFor(schema, ctx, h);
    expect(data.companyName).toBe('Okafor Logistics Ltd (TEST)');
    expect(typeof data.registeredCompanyAddress).toBe('string');
    expect(data.cacNumber).toMatch(/^RC\d+$/);
    expect(data).not.toHaveProperty('insured');
    expect(Array.isArray(data.directors)).toBe(true);
  });

  it('Individual KYC stores the email under emailAddress, as the form does', () => {
    const data = answersFor(schemaForCollection('Individual-kyc-form'), ctx, h);
    expect(data.emailAddress).toBe('ada.obi@example.com');
    expect(data).not.toHaveProperty('email');
  });

  it('no numbers where a country, phone or source of income belongs', () => {
    for (const { collection } of SUBMISSION_COLLECTIONS) {
      const data = answersFor(schemaForCollection(collection), ctx, h);
      for (const [key, value] of Object.entries(data)) {
        if (/country|nationality/i.test(key)) expect(String(value), `${collection}.${key}`).toMatch(/^[A-Z][a-z]+/);
        if (/phone|gsm|telephone/i.test(key) && typeof value !== 'object') expect(String(value), `${collection}.${key}`).toMatch(/^\+234/);
        if (/source/i.test(key)) expect(String(value), `${collection}.${key}`).not.toMatch(/^RC\d/);
      }
    }
  });
});
