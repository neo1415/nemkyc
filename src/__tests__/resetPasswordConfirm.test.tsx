import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const firebase = vi.hoisted(() => ({
  applyActionCode: vi.fn(),
  confirmPasswordReset: vi.fn(),
  verifyPasswordResetCode: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
}));
vi.mock('firebase/auth', () => firebase);
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), updateDoc: vi.fn() }));
vi.mock('../firebase/config', () => ({ auth: {}, db: {} }));

import ResetPasswordConfirm from '../pages/auth/ResetPasswordConfirm';

const renderAt = (query: string) =>
  render(
    <MemoryRouter initialEntries={[`/resetpassword?${query}`]}>
      <Routes>
        <Route path="/resetpassword" element={<ResetPasswordConfirm />} />
      </Routes>
    </MemoryRouter>
  );

describe('reset password page', () => {
  beforeEach(() => vi.clearAllMocks());

  it('verifies an email link instead of treating it as an expired reset link', async () => {
    firebase.applyActionCode.mockResolvedValue(undefined);
    renderAt('mode=verifyEmail&oobCode=abc');
    expect(await screen.findByText('Email verified')).toBeInTheDocument();
    expect(firebase.verifyPasswordResetCode).not.toHaveBeenCalled();
  });

  it('spends the reset code once even if the form is submitted twice', async () => {
    firebase.verifyPasswordResetCode.mockResolvedValue('a@b.com');
    let finish: () => void = () => {};
    firebase.confirmPasswordReset.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    const { container } = renderAt('mode=resetPassword&oobCode=abc');
    await screen.findByText('Set New Password');

    fireEvent.change(container.querySelector('#newPassword')!, { target: { value: 'Harbour7mango!' } });
    fireEvent.change(container.querySelector('#confirmPassword')!, { target: { value: 'Harbour7mango!' } });
    const form = container.querySelector('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    finish();

    await waitFor(() => expect(screen.getByText(/Password reset successful/)).toBeInTheDocument());
    expect(firebase.confirmPasswordReset).toHaveBeenCalledTimes(1);
  });

  // Audit L-02: the page checked `strength.isValid`, which does not exist, so it refused every password.
  it('accepts a password that meets the rules and sets it', async () => {
    firebase.verifyPasswordResetCode.mockResolvedValue('a@b.com');
    firebase.confirmPasswordReset.mockResolvedValue(undefined);
    const { container } = renderAt('mode=resetPassword&oobCode=abc');
    await screen.findByText('Set New Password');

    fireEvent.change(container.querySelector('#newPassword')!, { target: { value: 'Harbour7mango!' } });
    fireEvent.change(container.querySelector('#confirmPassword')!, { target: { value: 'Harbour7mango!' } });
    fireEvent.submit(container.querySelector('form')!);

    await waitFor(() => expect(firebase.confirmPasswordReset).toHaveBeenCalledWith({}, 'abc', 'Harbour7mango!'));
    expect(screen.queryByText(/stronger password/)).toBeNull();
  });
});
