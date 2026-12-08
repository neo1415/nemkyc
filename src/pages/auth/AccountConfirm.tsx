import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { confirmGuestAccountLink, type AccountLinkOutcome } from '../../services/guestAccountService';
import logoImage from '../../assets/NEMs-Logo.jpg';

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
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <div className="flex items-center justify-center mb-4">
            <img src={logoImage} alt="NEM Insurance" className="w-12 h-12 object-contain rounded" />
          </div>
          <CardTitle className="text-2xl font-bold text-center">
            {linked ? 'You already have an account' : 'Create your account'}
          </CardTitle>
          <CardDescription className="text-center">
            {linked
              ? 'We added the forms you sent to it. Sign in to see them.'
              : 'Next you will choose a password. Then you can see the forms you sent and follow their progress.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {linked ? (
            <Button asChild className="w-full">
              <Link to="/auth/signin">Sign in</Link>
            </Button>
          ) : (
            <Button className="w-full" onClick={createAccount} disabled={working || !token}>
              {working && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Create my account
            </Button>
          )}
          {error && (
            <p className="text-center text-sm text-muted-foreground">
              Your forms are safe. You can{' '}
              <Link to="/auth/signin" className="underline">sign in</Link> or{' '}
              <Link to="/auth/reset-password" className="underline">reset your password</Link> if you already have an account.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default AccountConfirm;
