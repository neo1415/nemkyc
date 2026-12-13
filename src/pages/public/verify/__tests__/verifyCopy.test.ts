import { describe, expect, it } from 'vitest';
import { cleanNumber, greeting, numberProblem, policyLine, triesLeftText } from '../verifyCopy';

describe('identity link page wording and input rules', () => {
  it('keeps only what each number may contain', () => {
    expect(cleanNumber('NIN', '123 4567-8901 23')).toBe('12345678901');
    expect(cleanNumber('CAC', 'rc 123-456')).toBe('RC123456');
  });

  it('explains what is wrong with the number in plain words', () => {
    expect(numberProblem('NIN', '')).toBe('Enter your 11-digit NIN.');
    expect(numberProblem('NIN', '1234')).toBe('Your NIN has 11 digits. You have entered 4.');
    expect(numberProblem('NIN', '12345678901')).toBeNull();
    expect(numberProblem('CAC', 'RC')).toMatch(/contains digits/);
    expect(numberProblem('CAC', 'RC1234567')).toBeNull();
  });

  it('counts tries in plain words', () => {
    expect(triesLeftText(2)).toBe('You have 2 tries left.');
    expect(triesLeftText(1)).toBe('You have 1 try left.');
    expect(triesLeftText(0)).toBe('You have no tries left.');
  });

  it('greets without needing personal details', () => {
    expect(greeting('NIN', 'Yetunde')).toBe('Hello Yetunde.');
    expect(greeting('NIN', null)).toBe('Hello.');
    expect(greeting('CAC', 'Bello Agro Ventures Ltd')).toBe('This is for Bello Agro Ventures Ltd.');
    expect(policyLine('4630')).toMatch(/ending 4630/);
    expect(policyLine(null)).not.toMatch(/ending/);
  });
});
