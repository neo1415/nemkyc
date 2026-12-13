/**
 * Two-step sign-in for staff (audit S-04): the code helpers, the MFA_REQUIRED signal from API
 * responses, and the logic of the set-up and sign-in screens. Firebase calls are mocked; the Auth
 * emulator does not support TOTP.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios, { AxiosError } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MultiFactorResolver } from 'firebase/auth';

const authState: Record<string, any> = {};
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => authState }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../services/mfa/totp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/mfa/totp')>()),
  startTotpSetup: vi.fn(),
  finishTotpSetup: vi.fn(),
  confirmPassword: vi.fn(),
  hasSecondFactor: vi.fn(),
}));

import * as totp from '../services/mfa/totp';
import { installMfaRequiredWatch, isMfaRequiredBody, onMfaRequired } from '../services/mfa/mfaRequiredSignal';
import TwoStepCode from '../components/auth/TwoStepCode';
import TwoStepSetup from '../components/auth/TwoStepSetup';
import TwoStepGate from '../components/auth/TwoStepGate';

const WRONG_CODE = "That code didn't work. Codes change every 30 seconds; try the newest one.";
const firebaseError = (code: string) => Object.assign(new Error(code), { code });
const mocked = vi.mocked(totp);

const fakeUser = (providerId = 'password') => ({
  uid: 'staff-1',
  email: 'staff@example.com',
  providerData: [{ providerId }],
});

const setup = { secret: { id: 'secret' } as any, otpauthUrl: 'otpauth://totp/NEM%20Forms:staff@example.com?secret=JBSWY3DPEHPK3PXP', secretKey: 'JBSWY3DPEHPK3PXP' };

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(authState)) delete authState[key];
  Object.assign(authState, {
    firebaseUser: fakeUser(),
    mfaRequired: false,
    mfaEnrollmentRequired: false,
    logout: vi.fn().mockResolvedValue(undefined),
    completeMfaSignIn: vi.fn().mockResolvedValue(undefined),
    cancelMfaSignIn: vi.fn(),
    completeMfaEnrollment: vi.fn().mockResolvedValue('signed-in'),
    sendVerificationEmail: vi.fn().mockResolvedValue(undefined),
    checkEmailVerification: vi.fn().mockResolvedValue(true),
  });
  mocked.hasSecondFactor.mockReturnValue(false);
  mocked.startTotpSetup.mockResolvedValue(setup);
  mocked.finishTotpSetup.mockResolvedValue(undefined);
  mocked.confirmPassword.mockResolvedValue(undefined);
});

describe('code helpers', () => {
  it('keeps six digits from whatever is typed or pasted', () => {
    expect(totp.cleanCode('123 456')).toBe('123456');
    expect(totp.cleanCode('12-34-567')).toBe('123456');
    expect(totp.isCompleteCode('12345')).toBe(false);
    expect(totp.isCompleteCode('123456')).toBe(true);
    expect(totp.formatSecretKey('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP');
  });

  it('explains Firebase errors in plain words', () => {
    expect(totp.twoStepErrorMessage(firebaseError('auth/invalid-verification-code'))).toBe(WRONG_CODE);
    expect(totp.twoStepErrorMessage(firebaseError('auth/too-many-requests'))).toMatch(/Too many tries/);
    expect(totp.twoStepErrorMessage(firebaseError('auth/invalid-credential'), 'password')).toBe("That password didn't work. Try again.");
    expect(totp.twoStepErrorMessage(new Error('boom'))).toBe('Something went wrong. Please try again.');
  });

  it('signs in with the authenticator app factor, not an old phone factor', async () => {
    const resolveSignIn = vi.fn().mockResolvedValue({ user: {} });
    const resolver = {
      hints: [{ factorId: 'phone', uid: 'phone-1' }, { factorId: 'totp', uid: 'totp-1' }],
      resolveSignIn,
    } as unknown as MultiFactorResolver;
    await totp.signInWithTotp(resolver, '123456');
    expect(resolveSignIn).toHaveBeenCalledTimes(1);
    expect(resolveSignIn.mock.calls[0][0].factorId).toBe('totp');

    const phoneOnly = { hints: [{ factorId: 'phone', uid: 'phone-1' }], resolveSignIn } as unknown as MultiFactorResolver;
    await expect(totp.signInWithTotp(phoneOnly, '123456')).rejects.toMatchObject({ code: 'nem/no-totp-factor' });
  });
});

describe('MFA_REQUIRED from the API', () => {
  it('is reported from fetch and axios responses, and only for that code', async () => {
    const responses = [
      new Response(JSON.stringify({ error: 'Insufficient permissions' }), { status: 403 }),
      new Response(JSON.stringify({ code: 'MFA_REQUIRED' }), { status: 403 }),
    ];
    window.fetch = vi.fn(async () => responses.shift()!) as typeof fetch;
    installMfaRequiredWatch();
    const listener = vi.fn();
    const stop = onMfaRequired(listener);

    const plain403 = await fetch('/api/forms');
    expect(await plain403.json()).toEqual({ error: 'Insufficient permissions' }); // body still readable
    await new Promise((r) => setTimeout(r, 0));
    expect(listener).not.toHaveBeenCalled();

    await fetch('/api/forms');
    await waitFor(() => expect(listener).toHaveBeenCalledTimes(1));

    const adapter = async (config: any) => {
      const response = { data: { code: 'MFA_REQUIRED' }, status: 403, statusText: 'Forbidden', headers: {}, config };
      throw new AxiosError('Forbidden', 'ERR_BAD_REQUEST', config, null, response as any);
    };
    await expect(axios.get('/api/users', { adapter })).rejects.toBeTruthy();
    expect(listener).toHaveBeenCalledTimes(2);

    stop();
    expect(isMfaRequiredBody({ code: 'MFA_REQUIRED' })).toBe(true);
    expect(isMfaRequiredBody(null)).toBe(false);
  });
});

describe('sign-in code screen', () => {
  const typeAndSubmit = (value: string) => {
    fireEvent.change(screen.getByLabelText('Code'), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  };

  it('asks for all six digits before calling Firebase', async () => {
    render(<TwoStepCode />);
    typeAndSubmit('123');
    expect(await screen.findByText('Enter the 6-digit code from your authenticator app.')).toBeInTheDocument();
    expect(authState.completeMfaSignIn).not.toHaveBeenCalled();
  });

  it('sends the code and shows the plain error when it is wrong', async () => {
    authState.completeMfaSignIn.mockRejectedValueOnce(firebaseError('auth/invalid-verification-code'));
    render(<TwoStepCode />);
    typeAndSubmit('123 456');
    expect(await screen.findByText(WRONG_CODE)).toBeInTheDocument();
    expect(authState.completeMfaSignIn).toHaveBeenCalledWith('123456');
    expect(screen.getByLabelText('Code')).toHaveValue('');
  });

  it('can go back to the password step', () => {
    render(<TwoStepCode />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(authState.cancelMfaSignIn).toHaveBeenCalled();
  });
});

describe('set-up screen', () => {
  const enterSetupCode = (value: string) => {
    fireEvent.change(screen.getByLabelText(/Type the 6-digit code/), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on two-step sign-in' }));
  };

  it('explains the app, shows the QR code and the key, and turns it on with a code', async () => {
    render(<TwoStepSetup />);
    expect(await screen.findByRole('img', { name: /QR code/ })).toBeInTheDocument();
    expect(screen.getByText(/An authenticator app on your phone/)).toBeInTheDocument();
    expect(screen.getByTestId('totp-secret')).toHaveTextContent('JBSW Y3DP EHPK 3PXP');

    enterSetupCode('654321');
    await waitFor(() => expect(authState.completeMfaEnrollment).toHaveBeenCalled());
    expect(mocked.finishTotpSetup).toHaveBeenCalledWith(authState.firebaseUser, setup.secret, '654321');
    expect(mocked.startTotpSetup).toHaveBeenCalledTimes(1);
  });

  it('shows the plain error for a wrong code and lets the user retry', async () => {
    mocked.finishTotpSetup.mockRejectedValueOnce(firebaseError('auth/invalid-verification-code'));
    render(<TwoStepSetup />);
    await screen.findByRole('img', { name: /QR code/ });
    enterSetupCode('111111');
    expect(await screen.findByText(WRONG_CODE)).toBeInTheDocument();
    expect(authState.completeMfaEnrollment).not.toHaveBeenCalled();
  });

  it('asks for the password again when Firebase wants a recent sign-in, then starts over', async () => {
    mocked.startTotpSetup.mockRejectedValueOnce(firebaseError('auth/requires-recent-login'));
    render(<TwoStepSetup />);
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'my-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('img', { name: /QR code/ })).toBeInTheDocument();
    expect(mocked.confirmPassword).toHaveBeenCalledWith(authState.firebaseUser, 'my-password');
    expect(mocked.startTotpSetup).toHaveBeenCalledTimes(2);
  });

  it('says so when the password is wrong', async () => {
    mocked.startTotpSetup.mockRejectedValueOnce(firebaseError('auth/requires-recent-login'));
    mocked.confirmPassword.mockRejectedValueOnce(firebaseError('auth/invalid-credential'));
    render(<TwoStepSetup />);
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText("That password didn't work. Try again.")).toBeInTheDocument();
  });

  it('asks for a recent sign-in again if enrolling itself needs it', async () => {
    mocked.finishTotpSetup.mockRejectedValueOnce(firebaseError('auth/requires-recent-login'));
    render(<TwoStepSetup />);
    await screen.findByRole('img', { name: /QR code/ });
    enterSetupCode('222222');
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  });

  it('sends a verification email first when Firebase needs a confirmed address', async () => {
    mocked.startTotpSetup.mockRejectedValueOnce(firebaseError('auth/unverified-email'));
    render(<TwoStepSetup />);
    expect(await screen.findByText('Confirm your email first')).toBeInTheDocument();
    expect(authState.sendVerificationEmail).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('img', { name: /QR code/ })).toBeInTheDocument();
  });

  it('sends an account that already has the app back to sign in', async () => {
    mocked.hasSecondFactor.mockReturnValue(true);
    render(<TwoStepSetup />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out and sign in again' }));
    expect(authState.logout).toHaveBeenCalled();
    expect(mocked.startTotpSetup).not.toHaveBeenCalled();
  });
});

describe('gate', () => {
  it('shows the page normally, and the code screen while sign-in waits for it', () => {
    const { rerender } = render(<TwoStepGate><p>Admin dashboard</p></TwoStepGate>);
    expect(screen.getByText('Admin dashboard')).toBeInTheDocument();

    authState.mfaRequired = true;
    rerender(<TwoStepGate><p>Admin dashboard</p></TwoStepGate>);
    expect(screen.queryByText('Admin dashboard')).toBeNull();
    expect(screen.getByText('Enter your 6-digit code')).toBeInTheDocument();
  });

  it('shows the set-up screen instead of any page when the backend requires it', async () => {
    authState.mfaEnrollmentRequired = true;
    render(<TwoStepGate><p>Admin dashboard</p></TwoStepGate>);
    expect(screen.queryByText('Admin dashboard')).toBeNull();
    expect(await screen.findByRole('img', { name: /QR code/ })).toBeInTheDocument();
  });
});
