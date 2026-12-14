import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../contexts/AuthContext';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Alert, AlertDescription } from '../ui/alert';
import { PasswordInput } from '../common/PasswordInput';
import {
  MESSAGES,
  TotpSetup,
  cleanCode,
  confirmPassword,
  finishTotpSetup,
  formatSecretKey,
  hasSecondFactor,
  isCompleteCode,
  startTotpSetup,
  twoStepErrorMessage,
} from '../../services/mfa/totp';
import QrCode from './QrCode';
import TwoStepLayout from './TwoStepLayout';

type Stage =
  | { kind: 'loading' }
  | { kind: 'ready'; setup: TotpSetup }
  | { kind: 'password'; note: string }
  | { kind: 'verify-email' }
  | { kind: 'sign-in-again'; note: string }
  | { kind: 'failed'; message: string };

const errorCode = (error: unknown) => (error as { code?: string } | null)?.code;

/**
 * Shown instead of every page while a staff user whose role needs two-step sign-in has not set it
 * up (audit S-04). Firebase needs a verified email and a recent sign-in before it adds a factor,
 * so the screen asks for those first when Firebase says so.
 */
const TwoStepSetup: React.FC = () => {
  const { firebaseUser, logout, completeMfaEnrollment, sendVerificationEmail, checkEmailVerification } = useAuth();
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleFirebaseError = async (err: unknown) => {
    if (!firebaseUser) return;
    const code = errorCode(err);
    if (code === 'auth/requires-recent-login') {
      const hasPassword = firebaseUser.providerData.some((p) => p.providerId === 'password');
      setStage(hasPassword
        ? { kind: 'password', note: 'For your security, enter your password again before you continue.' }
        : { kind: 'sign-in-again', note: 'For your security, sign out, sign in again, and come straight back here.' });
    } else if (code === 'auth/unverified-email') {
      await sendVerificationEmail().catch(() => undefined);
      setStage({ kind: 'verify-email' });
    } else {
      setStage({ kind: 'failed', message: twoStepErrorMessage(err) });
    }
  };

  const begin = async () => {
    if (!firebaseUser) return;
    setStage({ kind: 'loading' });
    setError('');
    setCode('');
    try {
      setStage({ kind: 'ready', setup: await startTotpSetup(firebaseUser) });
    } catch (err) {
      await handleFirebaseError(err);
    }
  };

  // Once per signed-in user: each start makes a new secret, so it must not rerun on re-renders.
  const uid = firebaseUser?.uid;
  useEffect(() => {
    if (!firebaseUser) return;
    if (hasSecondFactor(firebaseUser)) {
      // Set up already (e.g. on another device): this session simply predates it.
      setStage({ kind: 'sign-in-again', note: 'Two-step sign-in is already on for your account. Sign in again and enter the code from your app.' });
    } else {
      void begin();
    }
  }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const turnOn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (stage.kind !== 'ready' || !firebaseUser) return;
    if (!isCompleteCode(code)) {
      setError(MESSAGES.incomplete);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await finishTotpSetup(firebaseUser, stage.setup.secret, code);
    } catch (err) {
      setBusy(false);
      setCode('');
      if (errorCode(err) === 'auth/requires-recent-login') {
        await handleFirebaseError(err);
      } else {
        setError(twoStepErrorMessage(err));
      }
      return;
    }
    const next = await completeMfaEnrollment();
    toast.success(next === 'signed-in'
      ? 'Two-step sign-in is on.'
      : 'Two-step sign-in is on. Please sign in again with your password and a code from the app.');
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setBusy(true);
    setError('');
    try {
      await confirmPassword(firebaseUser, password);
      setPassword('');
      await begin();
    } catch (err) {
      setError(twoStepErrorMessage(err, 'password'));
    } finally {
      setBusy(false);
    }
  };

  const emailOpened = async () => {
    setBusy(true);
    try {
      if (await checkEmailVerification()) await begin();
    } catch {
      setError(MESSAGES.generic);
    } finally {
      setBusy(false);
    }
  };

  const signOutButton = (
    <Button variant="link" className="mt-4 px-0" onClick={() => void logout()} disabled={busy}>
      Sign out
    </Button>
  );

  const errorAlert = error && (
    <Alert variant="destructive" className="mb-4">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );

  const intro =
    'Your role needs a second step when you sign in. An authenticator app on your phone, such as ' +
    'Google Authenticator or Microsoft Authenticator, shows a new 6-digit code every 30 seconds; ' +
    'you type that code after your password.';

  if (stage.kind === 'loading' || !firebaseUser) {
    return (
      <TwoStepLayout title="Set up two-step sign-in" description={intro}>
        <p className="flex items-center justify-center text-sm text-muted-foreground" role="status">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />Getting your set-up code...
        </p>
      </TwoStepLayout>
    );
  }

  if (stage.kind === 'password') {
    return (
      <TwoStepLayout title="Confirm your password" description={stage.note}>
        {errorAlert}
        <form onSubmit={submitPassword} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="two-step-password">Password</Label>
            <PasswordInput
              id="two-step-password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
          </div>
          <Button type="submit" className="w-full" disabled={busy || !password}>
            {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Checking...</> : 'Continue'}
          </Button>
        </form>
        {signOutButton}
      </TwoStepLayout>
    );
  }

  if (stage.kind === 'verify-email') {
    return (
      <TwoStepLayout
        title="Confirm your email first"
        description={`We sent a link to ${firebaseUser.email}. Open it, then come back and press Continue.`}
      >
        {errorAlert}
        <Button className="w-full" onClick={emailOpened} disabled={busy}>
          {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Checking...</> : 'Continue'}
        </Button>
        {signOutButton}
      </TwoStepLayout>
    );
  }

  if (stage.kind === 'sign-in-again') {
    return (
      <TwoStepLayout title="Sign in again" description={stage.note}>
        <Button className="w-full" onClick={() => void logout()}>Sign out and sign in again</Button>
      </TwoStepLayout>
    );
  }

  if (stage.kind === 'failed') {
    return (
      <TwoStepLayout title="Set up two-step sign-in" description={intro}>
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{stage.message}</AlertDescription>
        </Alert>
        <Button className="w-full" onClick={() => void begin()}>Try again</Button>
        {signOutButton}
      </TwoStepLayout>
    );
  }

  const { setup } = stage;
  return (
    <TwoStepLayout title="Set up two-step sign-in" description={intro}>
      {errorAlert}
      <ol className="space-y-6">
        <li>
          <p className="font-medium">1. Scan this code with the app</p>
          <div className="mt-3 flex justify-center">
            <QrCode value={setup.otpauthUrl} label="QR code to add NEM Forms to your authenticator app" />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            Can't scan it? In the app, choose to enter a key and type this:
          </p>
          <p className="mt-1 rounded bg-muted p-2 text-center font-mono text-sm break-all select-all" data-testid="totp-secret">
            {formatSecretKey(setup.secretKey)}
          </p>
        </li>
        <li>
          <form onSubmit={turnOn} className="space-y-3" noValidate>
            <Label htmlFor="two-step-setup-code" className="font-medium text-base">
              2. Type the 6-digit code the app shows
            </Label>
            <Input
              id="two-step-setup-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(cleanCode(e.target.value))}
              aria-invalid={Boolean(error)}
              className="text-center text-2xl tracking-[0.5em] font-mono"
              disabled={busy}
            />
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Turning on...</> : 'Turn on two-step sign-in'}
            </Button>
          </form>
        </li>
      </ol>
      {signOutButton}
    </TwoStepLayout>
  );
};

export default TwoStepSetup;
