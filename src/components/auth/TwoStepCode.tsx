import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Alert, AlertDescription } from '../ui/alert';
import { MESSAGES, cleanCode, isCompleteCode, twoStepErrorMessage } from '../../services/mfa/totp';
import TwoStepLayout from './TwoStepLayout';

/** Second step of sign-in: the 6-digit code from the authenticator app. */
const TwoStepCode: React.FC = () => {
  const { completeMfaSignIn, cancelMfaSignIn } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCompleteCode(code)) {
      setError(MESSAGES.incomplete);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await completeMfaSignIn(code);
    } catch (err) {
      setError(twoStepErrorMessage(err));
      setCode('');
      setBusy(false);
    }
  };

  return (
    <TwoStepLayout
      title="Enter your 6-digit code"
      description="Open the authenticator app on your phone and type the code it shows for NEM Forms."
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="space-y-2">
          <Label htmlFor="two-step-code">Code</Label>
          <Input
            id="two-step-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            value={code}
            onChange={(e) => setCode(cleanCode(e.target.value))}
            aria-invalid={Boolean(error)}
            className="text-center text-2xl tracking-[0.5em] font-mono"
            disabled={busy}
          />
        </div>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Checking...</> : 'Sign in'}
        </Button>
      </form>
      <p className="mt-6 text-sm text-muted-foreground">
        Lost your phone? Ask a super admin to turn off two-step sign-in for your account, then sign in
        again and set it up on your new phone.
      </p>
      <Button variant="link" className="mt-2 px-0" onClick={cancelMfaSignIn} disabled={busy}>
        Back to sign in
      </Button>
    </TwoStepLayout>
  );
};

export default TwoStepCode;
