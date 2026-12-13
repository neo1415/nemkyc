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

// The device copy of a draft (guests, and signed-in customers' local copy) is AES-GCM encrypted.
// It must never be written readable, not even as base64 when encryption fails.
describe('the device copy of a draft', () => {
  beforeEach(() => localStorage.clear());

  it('is stored as an AES-GCM envelope, with no answer readable', async () => {
    await secureStorageSet('formDraft_individualKYC', { values: { NIN: '12345678901', bvn: '22233344455' } }, 1);
    const raw = localStorage.getItem('formDraft_individualKYC')!;
    expect(isEncryptedEnvelope(raw)).toBe(true);
    expect(raw).not.toContain('12345678901');
    expect(raw).not.toContain('NIN');
    expect(await secureStorageGet('formDraft_individualKYC')).toEqual({ values: { NIN: '12345678901', bvn: '22233344455' } });
  });

  it('is not saved at all when encryption fails, rather than saved readable', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const encrypt = vi.spyOn(crypto.subtle, 'encrypt').mockRejectedValue(new Error('no crypto'));
    try {
      expect(await secureStorageSet('formDraft_x', { values: { NIN: '12345678901' } }, 1)).toBe(false);
      expect(localStorage.getItem('formDraft_x')).toBeNull();
    } finally {
      encrypt.mockRestore();
      errors.mockRestore();
    }
  });
});
