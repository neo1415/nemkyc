import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GuestIdentityDialog } from '../components/auth/GuestIdentityDialog';
import { validateDateOfBirth } from '../pages/auth/ResetPasswordConfirm';

const renderDialog = () => {
  const onClose = vi.fn();
  const signIn = vi.fn().mockResolvedValue(undefined);
  render(<GuestIdentityDialog open onClose={onClose} signIn={signIn} formLabel="Individual KYC" />);
  return { onClose, signIn };
};

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

// Audit L-01: a guest is never asked for a password and the dialog never asks the server whether
// an email has an account.
describe('guest submit dialog', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('takes a name and email and submits as a guest, without asking the server anything', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { onClose, signIn } = renderDialog();

    expect(screen.getByText(/You do not need an account/)).toBeTruthy();
    expect(screen.queryByLabelText('Password')).toBeNull();
    type('Full name', '  Ada Obi ');
    type('Email', 'Ada@Example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    expect(onClose).toHaveBeenCalledWith({ kind: 'guest', identity: { name: 'Ada Obi', email: 'ada@example.com' } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('says what is wrong with the name and the email, and submits nothing', () => {
    const { onClose } = renderDialog();
    type('Full name', 'A');
    type('Email', 'not-an-email');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    expect(screen.getByText('Enter your full name.')).toBeTruthy();
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lets someone with an account choose to sign in, keeping the email they typed', async () => {
    const { onClose, signIn } = renderDialog();
    type('Email', 'Ade@Example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Have an account? Sign in instead' }));

    expect(screen.queryByLabelText('Full name')).toBeNull();
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('Ade@Example.com');
    type('Password', 'secret-pass');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in and submit' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith({ kind: 'signed-in', email: 'ade@example.com' }));
    expect(signIn).toHaveBeenCalledWith('ade@example.com', 'secret-pass');
  });

  it('gives the same message for a wrong password and an unknown email, and offers the guest path back', async () => {
    const { onClose, signIn } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Have an account? Sign in instead' }));
    type('Email', 'ade@example.com');
    type('Password', 'wrong');

    for (const code of ['auth/wrong-password', 'auth/user-not-found']) {
      signIn.mockRejectedValueOnce(new Error(`Firebase: Error (${code}).`));
      fireEvent.click(screen.getByRole('button', { name: 'Sign in and submit' }));
      expect(await screen.findByText('That email and password do not match.')).toBeTruthy();
      await waitFor(() => expect((screen.getByRole('button', { name: 'Sign in and submit' }) as HTMLButtonElement).disabled).toBe(false));
    }
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Submit without signing in' }));
    expect(screen.getByLabelText('Full name')).toBeTruthy();
  });
});

describe('date of birth on account setup', () => {
  it('requires a real date for someone aged 18 or over', () => {
    expect(validateDateOfBirth('')).toMatch(/Enter your date of birth/);
    expect(validateDateOfBirth('1990-05-22')).toBeNull();
    const today = new Date();
    const seventeen = `${today.getFullYear() - 17}-01-01`;
    expect(validateDateOfBirth(seventeen)).toMatch(/at least 18/);
    expect(validateDateOfBirth('1800-01-01')).toMatch(/valid date/);
  });
});
