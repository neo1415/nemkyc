import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { confirmGuestAccountLink, type AccountLinkOutcome } from '../../services/guestAccountService';
import AuthLayout, { AuthError } from '../../components/auth/AuthLayout';

interface AccountConfirmProps {
  /** Injected in tests. */
  confirm?: (token: string) => Promise<AccountLinkOutcome>;
  /** Injected in tests; leaves the app for Firebase's set-password link. */
  goTo?: (url: string) => void;
}

/**
 * Where the "create your account" email link lands (/account/confirm?token=...). The account is
 * made when the person presses the button, not when the page loads, so a mail scanner that opens
 * the link cannot use it up.
 */
const AccountConfirm: React.FC<AccountConfirmProps> = ({
  confirm = confirmGuestAccountLink,
  goTo = (url) => window.location.assign(url),
}) => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [working, setWorking] = useState(false);
  const [linked, setLinked] = useState(false);
  const [error, setError] = useState(token ? '' : 'This link is not complete. Open the link from your email again.');

  const createAccount = async () => {
    setWorking(true);
    setError('');
    try {
      const outcome = await confirm(token);
      if (outcome.next === 'set-password') {
        goTo(outcome.setPasswordUrl);
        return; // keep the button busy while the browser leaves
      }
      setLinked(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not set up your account right now. Please try again later.');
    }
    setWorking(false);
  };

  return (
    <AuthLayout
      narrow
      title={linked ? 'You already have an account' : 'Create your account'}
      description={
        linked
          ? 'We added the forms you sent to it. Sign in to see them.'
          : 'Next you will choose a password. Then you can see the forms you sent and follow their progress.'
      }
    >
      {error && <AuthError>{error}</AuthError>}
      {linked ? (
        <Button asChild size="lg" className="w-full">
          <Link to="/auth/signin">Sign in</Link>
        </Button>
      ) : (
        <Button size="lg" className="w-full" onClick={createAccount} disabled={working || !token}>
          {working && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
          Create my account
        </Button>
      )}
      {error && (
        <p className="mt-4 text-[15px] text-muted-foreground">
          Your forms are safe. You can{' '}
          <Link to="/auth/signin" className="font-semibold text-primary hover:underline">sign in</Link> or{' '}
          <Link to="/auth/reset-password" className="font-semibold text-primary hover:underline">reset your password</Link> if you already have an account.
        </p>
      )}
    </AuthLayout>
  );
};

export default AccountConfirm;
