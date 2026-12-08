import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isEncryptedEnvelope, secureStorageClearExpired, secureStorageGet, secureStorageSet } from '../secureStorage';

// Audit U-10: the expiry sweep tried to decrypt every localStorage key, logged an error for each
// key it had not written, and then deleted it.
describe('secureStorageClearExpired', () => {
  beforeEach(() => localStorage.clear());

  it('leaves keys it did not write alone and logs nothing', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('firebase:host:demo', 'plain text');
    localStorage.setItem('tour-done', 'true');
    localStorage.setItem('prefs', JSON.stringify({ theme: 'light' }));
    await secureStorageSet('draft-a', { answer: 1 }, 1);

    await secureStorageClearExpired();

    expect(localStorage.getItem('firebase:host:demo')).toBe('plain text');
    expect(localStorage.getItem('tour-done')).toBe('true');
    expect(localStorage.getItem('prefs')).toBe('{"theme":"light"}');
    expect(await secureStorageGet('draft-a')).toEqual({ answer: 1 });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('still removes its own expired entries', async () => {
    await secureStorageSet('draft-old', { answer: 2 }, -1);
    await secureStorageClearExpired();
    expect(localStorage.getItem('draft-old')).toBeNull();
  });

  it('recognises only its own envelope', () => {
    expect(isEncryptedEnvelope('{"iv":[1],"data":[2]}')).toBe(true);
    expect(isEncryptedEnvelope('{"theme":"light"}')).toBe(false);
    expect(isEncryptedEnvelope('true')).toBe(false);
    expect(isEncryptedEnvelope('{not json')).toBe(false);
  });
});
