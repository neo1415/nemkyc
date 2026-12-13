import React from 'react';
import { render, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Audit S-05: logout must reach the server so the session is destroyed. Audit S-15: the session id is
// no longer kept in localStorage; logout signs with a fresh ID token and clears any old copy.

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, callback: (user: null) => void) => { callback(null); return () => {}; },
  signOut: vi.fn(async () => {}),
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  GoogleAuthProvider: vi.fn(),
  signInWithPopup: vi.fn(),
  multiFactor: vi.fn(),
  PhoneAuthProvider: vi.fn(),
  PhoneMultiFactorGenerator: {},
  sendEmailVerification: vi.fn(),
  reload: vi.fn(),
  RecaptchaVerifier: vi.fn(),
  signInWithCustomToken: vi.fn(),
}));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDoc: vi.fn(), setDoc: vi.fn(), updateDoc: vi.fn() }));
vi.mock('../firebase/config', () => ({ auth: {}, db: {} }));
vi.mock('../firebase/app', () => ({ auth: { currentUser: { getIdToken: async () => 'fresh-id-token' } } }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ clear: vi.fn() }) }));
vi.mock('../services/authService', () => ({ exchangeToken: vi.fn(), reportAuthEvent: vi.fn().mockResolvedValue(undefined) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { AuthProvider, useAuth } from '../contexts/AuthContext';

describe('logout', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('calls /api/logout with a fresh ID token and clears any old stored session', async () => {
    const fetchMock = vi.fn(async (_url?: unknown, _init?: RequestInit) => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    localStorage.setItem('__session', 'a'.repeat(64));

    let logout: () => Promise<void> = async () => {};
    const Grab = () => { logout = useAuth().logout; return null; };
    render(<AuthProvider><Grab /></AuthProvider>);

    await act(async () => { await logout(); });

    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/api/logout'));
    expect(call, 'logout must call the server').toBeTruthy();
    const headers = (call![1] as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer fresh-id-token');
    expect(localStorage.getItem('__session')).toBeNull();
  });
});
