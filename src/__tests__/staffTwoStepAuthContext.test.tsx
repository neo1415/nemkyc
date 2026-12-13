/**
 * AuthContext's part of two-step sign-in (audit S-04): which step it asks for after a password,
 * and how it finishes. Firebase and the backend are mocked.
 */
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakeAuth = vi.hoisted(() => ({ currentUser: null as any }));
vi.mock('../firebase/config', () => ({ auth: fakeAuth, db: {} }));
vi.mock('../firebase/app', () => ({ auth: fakeAuth }));
vi.mock('firebase/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/auth')>()),
  onAuthStateChanged: vi.fn(() => () => undefined),
  signInWithEmailAndPassword: vi.fn(),
  getMultiFactorResolver: vi.fn(() => ({ hints: [{ factorId: 'totp', uid: 'totp-1' }] })),
  signOut: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDoc: vi.fn().mockResolvedValue({ exists: () => false }), setDoc: vi.fn() }));
vi.mock('../services/authService', () => ({ exchangeToken: vi.fn(), reportAuthEvent: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../services/mfa/totp', () => ({ signInWithTotp: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

import * as firebaseAuth from 'firebase/auth';
import * as firestore from 'firebase/firestore';
import { exchangeToken, reportAuthEvent } from '../services/authService';
import { signInWithTotp } from '../services/mfa/totp';
import { AuthProvider, useAuth } from '../contexts/AuthContext';

let ctx: ReturnType<typeof useAuth>;
const Probe = () => {
  ctx = useAuth();
  return <p>{`code:${ctx.mfaRequired} setup:${ctx.mfaEnrollmentRequired}`}</p>;
};

const renderProvider = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider><Probe /></AuthProvider>
    </QueryClientProvider>,
  );

// The provider wraps window.fetch once per test file; this is what it wraps.
const networkFetch = vi.fn();
window.fetch = networkFetch as typeof fetch;

const passwordUser = { uid: 'staff-1', getIdToken: vi.fn().mockResolvedValue('password-token') };

beforeEach(() => {
  vi.clearAllMocks();
  fakeAuth.currentUser = null;
  networkFetch.mockImplementation(async () => new Response('{}', { status: 200 }));
});

describe('AuthContext two-step sign-in', () => {
  it('asks for the app code when the account has two-step sign-in, then opens a session', async () => {
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockRejectedValue(
      Object.assign(new Error('mfa'), { code: 'auth/multi-factor-auth-required' }),
    );
    vi.mocked(signInWithTotp).mockResolvedValue({ user: { getIdToken: async () => 'two-step-token' } } as any);
    vi.mocked(exchangeToken).mockResolvedValue({ success: true });
    renderProvider();

    await act(() => ctx.signIn('staff@example.com', 'pw'));
    expect(screen.getByText('code:true setup:false')).toBeInTheDocument();

    await act(() => ctx.completeMfaSignIn('123456'));
    expect(signInWithTotp).toHaveBeenCalledWith(expect.objectContaining({ hints: expect.any(Array) }), '123456');
    expect(exchangeToken).toHaveBeenCalledWith('two-step-token');
    expect(screen.getByText('code:false setup:false')).toBeInTheDocument();
  });

  it('keeps asking for the code when it is wrong', async () => {
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockRejectedValue(
      Object.assign(new Error('mfa'), { code: 'auth/multi-factor-auth-required' }),
    );
    vi.mocked(signInWithTotp).mockRejectedValue(Object.assign(new Error('bad'), { code: 'auth/invalid-verification-code' }));
    renderProvider();
    await act(() => ctx.signIn('staff@example.com', 'pw'));
    await expect(ctx.completeMfaSignIn('000000')).rejects.toMatchObject({ code: 'auth/invalid-verification-code' });
    expect(exchangeToken).not.toHaveBeenCalled();
    expect(screen.getByText('code:true setup:false')).toBeInTheDocument();
  });

  it('shows set-up when the backend refuses a session without a second factor', async () => {
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue({ user: passwordUser } as any);
    vi.mocked(exchangeToken).mockResolvedValue({ success: false, requireMFAEnrollment: true });
    renderProvider();
    await act(() => ctx.signIn('staff@example.com', 'pw'));
    expect(screen.getByText('code:false setup:true')).toBeInTheDocument();
  });

  it('shows set-up when any API call answers MFA_REQUIRED for a signed-in user', async () => {
    fakeAuth.currentUser = passwordUser;
    renderProvider();
    networkFetch.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'MFA_REQUIRED' }), { status: 403 }));
    await act(async () => { await fetch('/api/forms'); });
    await waitFor(() => expect(screen.getByText('code:false setup:true')).toBeInTheDocument());
  });

  it('on page load, asks the backend whether a staff user without a second factor must set it up', async () => {
    const staffWithoutFactor = {
      uid: 'staff-1',
      email: 'staff@example.com',
      getIdTokenResult: vi.fn().mockResolvedValue({ signInSecondFactor: null, token: 'id-token' }),
    };
    const loadAs = async (role: string) => {
      vi.mocked(firestore.getDoc).mockResolvedValue({ exists: () => true, data: () => ({ role, name: 'Staff' }) } as any);
      renderProvider();
      const onChange = vi.mocked(firebaseAuth.onAuthStateChanged).mock.calls.at(-1)![1] as (u: unknown) => Promise<void>;
      await act(() => onChange(staffWithoutFactor));
    };

    networkFetch.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'MFA_REQUIRED' }), { status: 403 }));
    await loadAs('admin');
    expect(networkFetch).toHaveBeenCalledWith(
      'http://localhost:3001/api/auth/mfa-status/staff-1',
      { headers: { Authorization: 'Bearer id-token' } },
    );
    expect(screen.getByText('code:false setup:true')).toBeInTheDocument();
  });

  it('reads the backend\'s 200 answer (mfaRequired), so the check is never a refused request', async () => {
    const staffWithoutFactor = {
      uid: 'staff-1',
      email: 'staff@example.com',
      getIdTokenResult: vi.fn().mockResolvedValue({ signInSecondFactor: null, token: 'id-token' }),
    };
    vi.mocked(firestore.getDoc).mockResolvedValue({ exists: () => true, data: () => ({ role: 'admin', name: 'Staff' }) } as any);
    networkFetch.mockResolvedValueOnce(new Response(JSON.stringify({ success: true, mfaRequired: true }), { status: 200 }));
    renderProvider();
    const onChange = vi.mocked(firebaseAuth.onAuthStateChanged).mock.calls.at(-1)![1] as (u: unknown) => Promise<void>;
    await act(() => onChange(staffWithoutFactor));
    expect(screen.getByText('code:false setup:true')).toBeInTheDocument();
  });

  it('a staff user whose answer is mfaRequired: false goes straight in', async () => {
    vi.mocked(firestore.getDoc).mockResolvedValue({ exists: () => true, data: () => ({ role: 'admin', name: 'Staff' }) } as any);
    networkFetch.mockResolvedValueOnce(new Response(JSON.stringify({ success: true, mfaRequired: false }), { status: 200 }));
    renderProvider();
    const onChange = vi.mocked(firebaseAuth.onAuthStateChanged).mock.calls.at(-1)![1] as (u: unknown) => Promise<void>;
    await act(() => onChange({ uid: 'staff-1', email: 's@example.com', getIdTokenResult: vi.fn().mockResolvedValue({ signInSecondFactor: null, token: 't' }) }));
    expect(screen.getByText('code:false setup:false')).toBeInTheDocument();
  });

  it('reports a wrong password for the events log with the email and Firebase code, never the password', async () => {
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockRejectedValue(Object.assign(new Error('bad'), { code: 'auth/wrong-password' }));
    renderProvider();
    await act(async () => { await expect(ctx.signIn('ada@example.com', 'Secret-pass-1')).rejects.toThrow(); });
    expect(reportAuthEvent).toHaveBeenCalledTimes(1);
    expect(reportAuthEvent).toHaveBeenCalledWith({ type: 'sign-in-failed', email: 'ada@example.com', code: 'auth/wrong-password', method: 'password' });
    expect(JSON.stringify(vi.mocked(reportAuthEvent).mock.calls)).not.toContain('Secret-pass-1');
  });

  it('does not report the password step of a two-step sign-in as a failure; a wrong code is reported', async () => {
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockRejectedValue(
      Object.assign(new Error('mfa'), { code: 'auth/multi-factor-auth-required' }),
    );
    vi.mocked(signInWithTotp).mockRejectedValue(Object.assign(new Error('bad'), { code: 'auth/invalid-verification-code' }));
    renderProvider();
    await act(() => ctx.signIn('staff@example.com', 'pw'));
    expect(reportAuthEvent).not.toHaveBeenCalled();
    await act(async () => { await expect(ctx.completeMfaSignIn('000000')).rejects.toThrow(); });
    expect(reportAuthEvent).toHaveBeenCalledWith({ type: 'sign-in-failed', email: 'staff@example.com', code: 'auth/invalid-verification-code', method: 'two-step' });
  });

  it('never asks the backend about customers or brokers', async () => {
    for (const role of ['default', 'broker']) {
      vi.mocked(firestore.getDoc).mockResolvedValue({ exists: () => true, data: () => ({ role, name: 'C' }) } as any);
      const { unmount } = renderProvider();
      const onChange = vi.mocked(firebaseAuth.onAuthStateChanged).mock.calls.at(-1)![1] as (u: unknown) => Promise<void>;
      await act(() => onChange({ uid: 'c1', email: 'c@example.com', getIdTokenResult: vi.fn() }));
      expect(screen.getByText('code:false setup:false')).toBeInTheDocument();
      unmount();
    }
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it('after enrolling, continues with the new token, or signs out when it lacks the factor', async () => {
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue({ user: passwordUser } as any);
    vi.mocked(exchangeToken).mockResolvedValueOnce({ success: false, requireMFAEnrollment: true });
    renderProvider();
    await act(() => ctx.signIn('staff@example.com', 'pw'));

    fakeAuth.currentUser = { getIdTokenResult: vi.fn().mockResolvedValue({ signInSecondFactor: 'totp', token: 'new-token' }) };
    vi.mocked(exchangeToken).mockResolvedValueOnce({ success: true });
    let next: string | undefined;
    await act(async () => { next = await ctx.completeMfaEnrollment(); });
    expect(next).toBe('signed-in');
    expect(exchangeToken).toHaveBeenLastCalledWith('new-token');
    expect(screen.getByText('code:false setup:false')).toBeInTheDocument();

    fakeAuth.currentUser = { getIdTokenResult: vi.fn().mockResolvedValue({ signInSecondFactor: null, token: 'old-token' }) };
    await act(async () => { next = await ctx.completeMfaEnrollment(); });
    expect(next).toBe('sign-in-again');
    expect(firebaseAuth.signOut).toHaveBeenCalled();
  });
});
