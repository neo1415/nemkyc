import { describe, expect, it } from 'vitest';
import { validatePasswordStrength } from '../utils/passwordValidation';

describe('password rule (8+ characters, a letter and a number)', () => {
  it.each([
    'tunde2024ok',      // no uppercase, no symbol
    'Tunde/2024~ok',    // symbols outside the old fixed list
    'my pass 123',      // spaces are fine
    'Lagos£2024',
    'abcdefg1',         // exactly 8
  ])('accepts %s', (password) => {
    const result = validatePasswordStrength(password);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it.each([
    ['abc123', /at least 8 characters/],
    ['12345678', /at least one letter/],
    ['passwordonly', /at least one number/],
    ['', /required/],
  ])('rejects %s', (password, message) => {
    const result = validatePasswordStrength(password);
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toMatch(message);
  });

  it('still shows a stronger password as stronger', () => {
    expect(validatePasswordStrength('tunde2024').strength).not.toBe('strong');
    expect(validatePasswordStrength('Tunde/2024~ok').strength).toBe('strong');
  });
});
