import { afterEach, describe, expect, it, vi } from 'vitest';

const firebase = vi.hoisted(() => ({ sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined) }));
vi.mock('firebase/auth', async () => ({
  ...(await vi.importActual<typeof import('firebase/auth')>('firebase/auth')),
  sendPasswordResetEmail: firebase.sendPasswordResetEmail,
}));
vi.mock('../utils/guestSession', () => ({ getGuestSessionHeaders: vi.fn().mockResolvedValue({}), getStoredGuestSessionHeaders: vi.fn(() => ({})) }));

import { requestPasswordReset } from '../pages/auth/ResetPassword';

const reply = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body });

describe('forgot password', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    firebase.sendPasswordResetEmail.mockClear();
  });

  it('sends through the NEM mailbox (backend) and does not also send Firebase’s email', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(200, { success: true }));
    vi.stubGlobal('fetch', fetchMock);

    await requestPasswordReset('tundeoshinowo@nem-insurance.com');

    expect(fetchMock.mock.calls[0][0]).toContain('/api/public/forgot-password');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ email: 'tundeoshinowo@nem-insurance.com' });
    expect(firebase.sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['the backend cannot send (503)', () => Promise.resolve(reply(503))],
    ['the backend is unreachable', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['an older backend without the endpoint (404)', () => Promise.resolve(reply(404))],
  ])('falls back to Firebase’s email when %s', async (_label, response) => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(response));
    await requestPasswordReset('a@b.com');
    expect(firebase.sendPasswordResetEmail).toHaveBeenCalledWith(expect.anything(), 'a@b.com');
  });

  // Firebase keeps only the newest reset code, so a second email would break the NEM link.
  it('does not send Firebase’s email once the backend may have issued a link', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(502, { error: 'We could not send the reset email.', linkIssued: true })));
    await expect(requestPasswordReset('a@b.com')).rejects.toThrow('could not send');
    expect(firebase.sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it('does not send Firebase’s email when the backend is only slow', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    })));
    await expect(requestPasswordReset('a@b.com', 10)).rejects.toThrow('longer than expected');
    expect(firebase.sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it('falls back when the human check refuses the request (403)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(403)));
    await requestPasswordReset('a@b.com');
    expect(firebase.sendPasswordResetEmail).toHaveBeenCalledWith(expect.anything(), 'a@b.com');
  });

  it('shows an invalid address instead of falling back', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(400, { error: 'Please enter a valid email address.' })));
    await expect(requestPasswordReset('nope')).rejects.toThrow('valid email');
    expect(firebase.sendPasswordResetEmail).not.toHaveBeenCalled();
  });
});
