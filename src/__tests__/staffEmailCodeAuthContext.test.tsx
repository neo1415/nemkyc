/**
 * AuthContext's part of the emailed staff sign-in code: the code screen after a staff password
 * sign-in, after a reload with the code still owed, and after any API call answers
 * SECOND_STEP_REQUIRED; customers never see it. Firebase and the backend are mocked.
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
  signOut: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDoc: vi.fn().mockResolvedValue({ exists: () => false }), setDoc: vi.fn() }));
vi.mock('../services/authService', () => ({ exchangeToken: vi.fn() }));
vi.mock('../utils/csrfToken', () => ({ getCSRFToken: vi.fn().mockResolvedValue('csrf') }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));

import * as firebaseAuth from 'firebase/auth';
import * as firestore from 'firebase/firestore';
import { exchangeToken } from '../services/authService';
import { AuthProvider, useAuth } from '../contexts/AuthContext';

let ctx: ReturnType<typeof useAuth>;
const Probe = () => {
  ctx = useAuth();
  return <p>{`email-code:${ctx.emailCode ? ctx.emailCode.emailHint || 'yes' : 'none'}`}</p>;
};

const renderProvider = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider><Probe /></AuthProvider>
    </QueryClientProvider>,
  );

const networkFetch = vi.fn();
window.fetch = networkFetch as typeof fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const staffUser = {
  uid: 'staff-1',
  email: 'jane@nem-insurance.com',
  getIdToken: vi.fn().mockResolvedValue('id-token'),
  getIdTokenResult: vi.fn().mockResolvedValue({ signInSecondFactor: null, token: 'id-token' }),
};

beforeEach(() => {
  vi.clearAllMocks();
  fakeAuth.currentUser = null;
  networkFetch.mockImplementation(async () => json({}));
});

describe('AuthContext emailed sign-in code', () => {
  it('shows the code screen when the exchange says a code was emailed, and clears it once verified', async () => {
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue({ user: staffUser } as any);
    vi.mocked(exchangeToken).mockResolvedValue({
      success: true, role: 'claims', secondStepRequired: true,
      secondStep: { method: 'email', emailHint: 'j***@nem-insurance.com', sent: true, retryAfterSeconds: 30 },
    });
    renderProvider();
    await act(() => ctx.signIn('jane@nem-insurance.com', 'pw'));
    expect(screen.getByText('email-code:j***@nem-insurance.com')).toBeInTheDocument();

    fakeAuth.currentUser = staffUser;
    networkFetch.mockImplementation(async () => json({ success: true, required: false }));
    let result: any;
    await act(async () => { result = await ctx.verifyEmailCode('123456', true); });
    expect(result.ok).toBe(true);
    const [url, init] = networkFetch.mock.calls.at(-1)!;
    expect(url).toBe('http://localhost:3001/api/auth/second-step/verify');
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(JSON.parse(init.body)).toEqual({ code: '123456', remember: true });
    expect(init.headers.Authorization).toBe('Bearer id-token');
    expect(screen.getByText('email-code:none')).toBeInTheDocument();
  });

  it('keeps the screen when the code is wrong', async () => {
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue({ user: staffUser } as any);
    vi.mocked(exchangeToken).mockResolvedValue({ success: true, secondStepRequired: true, secondStep: { method: 'email', emailHint: 'j***@x.com', sent: true } });
    renderProvider();
    await act(() => ctx.signIn('jane@nem-insurance.com', 'pw'));
    fakeAuth.currentUser = staffUser;
    networkFetch.mockImplementation(async () => json({ success: false, code: 'CODE_WRONG', error: 'That code is not right. Check the email and try again.', attemptsLeft: 4 }, 400));
    let result: any;
    await act(async () => { result = await ctx.verifyEmailCode('000000', true); });
    expect(result).toMatchObject({ ok: false, code: 'CODE_WRONG', attemptsLeft: 4 });
    expect(screen.getByText('email-code:j***@x.com')).toBeInTheDocument();
  });

  it('after a reload, a staff sign-in that still owes the code gets the screen (a code is sent)', async () => {
    vi.mocked(firestore.getDoc).mockResolvedValue({ exists: () => true, data: () => ({ role: 'admin', name: 'Jane' }) } as any);
    fakeAuth.currentUser = staffUser;
    networkFetch.mockImplementation(async (url: string) => {
      if (String(url).includes('/api/auth/mfa-status/')) return json({ success: true });
      if (String(url).endsWith('/api/auth/second-step')) return json({ required: true, emailHint: 'j***@nem-insurance.com' });
      if (String(url).endsWith('/api/auth/second-step/start')) return json({ success: true, required: true, emailHint: 'j***@nem-insurance.com', sent: true, retryAfterSeconds: 30 });
      return json({});
    });
    renderProvider();
    const onChange = vi.mocked(firebaseAuth.onAuthStateChanged).mock.calls.at(-1)![1] as (u: unknown) => Promise<void>;
    await act(() => onChange(staffUser));
    expect(screen.getByText('email-code:j***@nem-insurance.com')).toBeInTheDocument();
    expect(networkFetch.mock.calls.map(([u]) => String(u))).toContain('http://localhost:3001/api/auth/second-step/start');
  });

  it('a remembered device ends the step without showing the screen', async () => {
    vi.mocked(firestore.getDoc).mockResolvedValue({ exists: () => true, data: () => ({ role: 'claims', name: 'Jane' }) } as any);
    fakeAuth.currentUser = staffUser;
    networkFetch.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/api/auth/second-step')) return json({ required: true });
      if (String(url).endsWith('/api/auth/second-step/start')) return json({ success: true, required: false, via: 'device' });
      return json({});
    });
    renderProvider();
    const onChange = vi.mocked(firebaseAuth.onAuthStateChanged).mock.calls.at(-1)![1] as (u: unknown) => Promise<void>;
    await act(() => onChange(staffUser));
    expect(screen.getByText('email-code:none')).toBeInTheDocument();
  });

  it('any API call answering SECOND_STEP_REQUIRED brings the screen back', async () => {
    fakeAuth.currentUser = staffUser;
    renderProvider();
    networkFetch.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/api/auth/second-step/start')) return json({ success: true, required: true, emailHint: 'j***@nem-insurance.com', sent: true });
      return json({ code: 'SECOND_STEP_REQUIRED' }, 403);
    });
    await act(async () => { await fetch('/api/forms'); });
    await waitFor(() => expect(screen.getByText('email-code:j***@nem-insurance.com')).toBeInTheDocument());
  });

  it('customers and brokers are never asked', async () => {
    for (const role of ['default', 'broker']) {
      vi.mocked(firestore.getDoc).mockResolvedValue({ exists: () => true, data: () => ({ role, name: 'C' }) } as any);
      const { unmount } = renderProvider();
      const onChange = vi.mocked(firebaseAuth.onAuthStateChanged).mock.calls.at(-1)![1] as (u: unknown) => Promise<void>;
      await act(() => onChange({ uid: 'c1', email: 'c@example.com', getIdTokenResult: vi.fn() }));
      expect(screen.getByText('email-code:none')).toBeInTheDocument();
      unmount();
    }
    expect(networkFetch).not.toHaveBeenCalled();
  });
});
