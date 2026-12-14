import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import AuthLayout, { AuthError } from './AuthLayout';
import { cleanCode, isCompleteCode } from '../../services/mfa/totp';
import { EMAIL_CODE_MESSAGES } from '../../services/mfa/emailCode';

const formatWait = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * Staff sign-in, second step: the 6-digit code we emailed. Replaces every page until it is right
 * (TwoStepGate); the backend refuses staff routes meanwhile. Customers and brokers never see it.
 */
const EmailCodeStep: React.FC = () => {
  const { emailCode, verifyEmailCode, resendEmailCode, logout } = useAuth();
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState(emailCode?.error ?? '');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<'verify' | 'resend' | 'leave' | null>(null);
  const [wait, setWait] = useState(emailCode?.retryAfterSeconds ?? 0);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const hint = emailCode?.emailHint;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setNotice('');
    if (!isCompleteCode(code)) {
      setError(EMAIL_CODE_MESSAGES.incomplete);
      return;
    }
    setBusy('verify');
    setError('');
    const result = await verifyEmailCode(code, remember);
    if (!result.ok) {
      const left = result.code === 'CODE_WRONG' && typeof result.attemptsLeft === 'number'
        ? ` ${result.attemptsLeft} ${result.attemptsLeft === 1 ? 'try' : 'tries'} left.`
        : '';
      setError(`${result.error ?? EMAIL_CODE_MESSAGES.wrong}${left}`);
      setCode('');
      setBusy(null);
    }
    // On success the gate opens and this screen goes away.
  };

  const resend = async () => {
    setBusy('resend');
    setError('');
    setNotice('');
    const result = await resendEmailCode();
    setBusy(null);
    if (result.done) return;
    if (result.ok) {
      setNotice('We sent a new code. Use the newest email.');
      setCode('');
      setWait(result.state?.retryAfterSeconds || 30);
    } else {
      setError(result.error ?? EMAIL_CODE_MESSAGES.notSent);
      if (result.state?.retryAfterSeconds) setWait(result.state.retryAfterSeconds);
    }
  };

  const useDifferentAccount = async () => {
    setBusy('leave');
    await logout();
  };

  return (
    <AuthLayout
      narrow
      title="Check your email"
      description={hint ? <>Enter the 6-digit code we sent to <strong className="font-semibold text-foreground">{hint}</strong>.</> : 'Enter the 6-digit code we sent to your email.'}
    >
      {error && <AuthError>{error}</AuthError>}
      {notice && <p role="status" className="mb-5 rounded-xl bg-success-soft px-4 py-3 text-[15px] text-success">{notice}</p>}

      <form onSubmit={submit} className="space-y-5" noValidate>
        <div className="space-y-2">
          <Label htmlFor="email-code" className="text-[15px] font-medium">Code</Label>
          <Input
            id="email-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            value={code}
            onChange={(e) => { setCode(cleanCode(e.target.value)); if (error) setError(''); }}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby="email-code-help"
            className="h-14 text-center font-mono text-2xl tracking-[0.5em]"
            disabled={busy !== null}
          />
          <p id="email-code-help" className="text-sm text-muted-foreground">The code works once, for 10 minutes.</p>
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-primary"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            disabled={busy !== null}
          />
          <span className="text-[15px] text-foreground">Remember this device for 30 days</span>
        </label>

        <Button type="submit" size="lg" className="w-full" disabled={busy !== null}>
          {busy === 'verify' ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
              Checking…
            </>
          ) : (
            'Continue'
          )}
        </Button>
      </form>

      <div className="mt-6 space-y-3 border-t border-border pt-5 text-[15px] text-muted-foreground">
        <p>
          No email? Check your junk folder, or{' '}
          {wait > 0 ? (
            <span aria-live="polite">send a new code in {formatWait(wait)}.</span>
          ) : (
            <button
              type="button"
              onClick={resend}
              disabled={busy !== null}
              className="font-semibold text-primary underline-offset-4 hover:underline disabled:opacity-60"
            >
              {busy === 'resend' ? 'Sending…' : 'Send a new code'}
            </button>
          )}
        </p>
        <p>
          Not you, or the wrong account?{' '}
          <button
            type="button"
            onClick={useDifferentAccount}
            disabled={busy !== null}
            className="font-semibold text-primary underline-offset-4 hover:underline disabled:opacity-60"
          >
            Use a different account
          </button>
        </p>
      </div>
    </AuthLayout>
  );
};

export default EmailCodeStep;
