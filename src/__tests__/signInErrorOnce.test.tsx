/**
 * QA: a wrong password on /signin showed its message three times (in the form, as a toast, and as
 * a second toast when the page was remounted). AuthContext turns `loading` on during sign-in and
 * Layout swapped the page for a spinner, unmounting the form; the new form then replayed the error
 * it had stored in sessionStorage. Now the page stays mounted and the message shows once, in the form.
 */
import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const authState: Record<string, any> = {};
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => authState }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock('../components/layout/Navbar', () => ({ default: () => <nav>Navbar</nav> }));

import { toast } from 'sonner';
import SignIn from '../pages/auth/SignIn';
import Layout from '../components/layout/Layout';

const WRONG = 'The email or password you entered is incorrect. Please try again.';

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  for (const key of Object.keys(authState)) delete authState[key];
  Object.assign(authState, {
    user: null,
    loading: false,
    isAdmin: () => false,
    mfaRequired: false,
    mfaEnrollmentRequired: false,
    emailVerificationRequired: false,
    signIn: vi.fn(),
    signInWithGoogle: vi.fn(),
    sendVerificationEmail: vi.fn(),
    checkEmailVerification: vi.fn(),
  });
});

/** Re-renders whenever the fake auth state changes, like the real provider. */
function App() {
  const [, setTick] = useState(0);
  authState.rerender = () => setTick((n) => n + 1);
  return (
    <MemoryRouter initialEntries={['/signin']}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="signin" element={<SignIn />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

describe('wrong password on /signin', () => {
  it('shows the message once, in the form, and keeps what was typed', async () => {
    authState.signIn = vi.fn(async () => {
      // Like AuthContext.signIn: loading on, Firebase refuses, loading off.
      act(() => { authState.loading = true; authState.rerender(); });
      await Promise.resolve();
      act(() => { authState.loading = false; authState.rerender(); });
      throw Object.assign(new Error('Firebase: Error (auth/invalid-credential).'), { code: 'auth/invalid-credential' });
    });
    render(<App />);

    const email = await screen.findByLabelText('Email');
    fireEvent.change(email, { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Wrong-Password-1!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(screen.getAllByText(WRONG)).toHaveLength(1));
    expect(toast.error).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('authError')).toBeNull();
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('ada@example.com');
  });
});
