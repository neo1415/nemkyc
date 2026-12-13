/**
 * The staff sign-in code screen (emailed 6-digit code): what it shows, the countdown on "Send a new
 * code", wrong/expired/not-sent messages, "Remember this device", "Use a different account", the
 * gate that shows it, and the SECOND_STEP_REQUIRED signal from API responses.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authState: Record<string, any> = {};
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => authState }));

import EmailCodeStep from '../components/auth/EmailCodeStep';
import TwoStepGate from '../components/auth/TwoStepGate';
import { stateFromExchange, EMAIL_CODE_MESSAGES } from '../services/mfa/emailCode';
import { isSecondStepRequiredBody, onSecondStepRequired, reportSecondStepRequired } from '../services/mfa/mfaRequiredSignal';

const codeBox = () => screen.getByLabelText('Code') as HTMLInputElement;
const typeCode = (value: string) => fireEvent.change(codeBox(), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

beforeEach(() => {
  for (const key of Object.keys(authState)) delete authState[key];
  Object.assign(authState, {
    mfaRequired: false,
    mfaEnrollmentRequired: false,
    emailCode: { emailHint: 'j***@nem-insurance.com', sent: true, retryAfterSeconds: 30 },
    verifyEmailCode: vi.fn().mockResolvedValue({ ok: true, done: true }),
    resendEmailCode: vi.fn().mockResolvedValue({ ok: true, state: { emailHint: 'j***@nem-insurance.com', sent: true, retryAfterSeconds: 30 } }),
    logout: vi.fn().mockResolvedValue(undefined),
  });
});

afterEach(() => vi.useRealTimers());

describe('EmailCodeStep', () => {
  it('names the masked address and remembers the device by default', async () => {
    render(<EmailCodeStep />);
    expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText('j***@nem-insurance.com')).toBeInTheDocument();
    expect(screen.getByText(/Enter the 6-digit code we sent to/)).toBeInTheDocument();
    const remember = screen.getByLabelText('Remember this device for 30 days') as HTMLInputElement;
    expect(remember.checked).toBe(true);
    expect(codeBox()).toHaveAttribute('autocomplete', 'one-time-code');

    typeCode('12 34 56x');
    expect(codeBox().value).toBe('123456');
    await act(async () => submit());
    expect(authState.verifyEmailCode).toHaveBeenCalledWith('123456', true);
  });

  it('sends remember=false when the box is cleared', async () => {
    render(<EmailCodeStep />);
    fireEvent.click(screen.getByLabelText('Remember this device for 30 days'));
    typeCode('654321');
    await act(async () => submit());
    expect(authState.verifyEmailCode).toHaveBeenCalledWith('654321', false);
  });

  it('asks for all 6 digits before checking', async () => {
    render(<EmailCodeStep />);
    typeCode('123');
    await act(async () => submit());
    expect(screen.getByRole('alert')).toHaveTextContent(EMAIL_CODE_MESSAGES.incomplete);
    expect(authState.verifyEmailCode).not.toHaveBeenCalled();
  });

  it('says plainly when the code is wrong (with tries left) or expired, and clears the box', async () => {
    authState.verifyEmailCode = vi.fn()
      .mockResolvedValueOnce({ ok: false, code: 'CODE_WRONG', error: 'That code is not right. Check the email and try again.', attemptsLeft: 3 })
      .mockResolvedValueOnce({ ok: false, code: 'CODE_EXPIRED', error: 'That code has expired. Send a new code and use that one.' });
    render(<EmailCodeStep />);
    typeCode('000000');
    await act(async () => submit());
    expect(screen.getByRole('alert')).toHaveTextContent('That code is not right. Check the email and try again. 3 tries left.');
    expect(codeBox().value).toBe('');
    typeCode('111111');
    await act(async () => submit());
    expect(screen.getByRole('alert')).toHaveTextContent('That code has expired. Send a new code and use that one.');
  });

  it('counts down before "Send a new code", then sends one', async () => {
    vi.useFakeTimers();
    authState.emailCode = { emailHint: 'j***@nem-insurance.com', sent: true, retryAfterSeconds: 3 };
    render(<EmailCodeStep />);
    expect(screen.getByText('send a new code in 0:03.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send a new code' })).toBeNull();
    for (let i = 0; i < 3; i++) await act(async () => { vi.advanceTimersByTime(1000); });
    const resend = screen.getByRole('button', { name: 'Send a new code' });
    await act(async () => { fireEvent.click(resend); });
    expect(authState.resendEmailCode).toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('We sent a new code. Use the newest email.');
    expect(screen.getByText('send a new code in 0:30.')).toBeInTheDocument();
  });

  it('shows "We couldn’t send your code" when the email failed', async () => {
    authState.emailCode = stateFromExchange({ emailHint: 'j***@nem-insurance.com', sent: false, error: 'We couldn’t send your code. Try again or contact IT.' });
    authState.resendEmailCode = vi.fn().mockResolvedValue({ ok: false, code: 'CODE_NOT_SENT', error: 'We couldn’t send your code. Try again or contact IT.' });
    render(<EmailCodeStep />);
    expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t send your code. Try again or contact IT.');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send a new code' })); });
    expect(authState.resendEmailCode).toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t send your code. Try again or contact IT.');
  });

  it('"Use a different account" signs out', async () => {
    render(<EmailCodeStep />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Use a different account' })); });
    expect(authState.logout).toHaveBeenCalled();
  });
});

describe('TwoStepGate and the signal', () => {
  it('shows the code screen instead of the page only while a code is owed', () => {
    const { rerender } = render(<TwoStepGate><p>Staff dashboard</p></TwoStepGate>);
    expect(screen.queryByText('Staff dashboard')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    authState.emailCode = null;
    rerender(<TwoStepGate><p>Staff dashboard</p></TwoStepGate>);
    expect(screen.getByText('Staff dashboard')).toBeInTheDocument();
  });

  it('recognises SECOND_STEP_REQUIRED answers', () => {
    expect(isSecondStepRequiredBody({ code: 'SECOND_STEP_REQUIRED' })).toBe(true);
    expect(isSecondStepRequiredBody({ code: 'MFA_REQUIRED' })).toBe(false);
    const listener = vi.fn();
    const stop = onSecondStepRequired(listener);
    reportSecondStepRequired();
    stop();
    reportSecondStepRequired();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('reads the exchange-token answer', () => {
    expect(stateFromExchange({ emailHint: 'a***@b.com', sent: true, retryAfterSeconds: 30 })).toEqual({ emailHint: 'a***@b.com', sent: true, retryAfterSeconds: 30, error: undefined });
    expect(stateFromExchange({ emailHint: 'a***@b.com', sent: false }).error).toBe(EMAIL_CODE_MESSAGES.notSent);
  });
});
