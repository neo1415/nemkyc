import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '../../firebase/config';
import { API_BASE_URL } from '../../config/constants';
import { getGuestSessionHeaders } from '../../utils/guestSession';

/**
 * Sends the reset email from NEM's own mailbox (kyc@nem-insurance.com) through the backend:
 * company mail filters quarantine Firebase's noreply@…firebaseapp.com sender.
 *
 * Firebase keeps only the newest reset code per account, so sending Firebase's own email after the
 * backend has issued a link makes the link in the NEM email fail as "expired or already used".
 * Firebase's email is therefore a fallback only when no NEM link can exist: the backend is
 * unreachable, has no endpoint (404), or says it issued or delivered none (503 without linkIssued).
 * A slow backend is not a reason to fall back: it may already have sent the link.
 */
export async function requestPasswordReset(email: string, timeoutMs = 45000): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/public/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await getGuestSessionHeaders()) },
      body: JSON.stringify({ email }),
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('This is taking longer than expected. Check your inbox in a few minutes before asking for another link.');
    }
    // The request never reached the backend, so no NEM link exists.
    await sendPasswordResetEmail(auth, email);
    return;
  } finally {
    clearTimeout(timer);
  }

  if (response.ok) return;
  const result: { error?: string; message?: string; linkIssued?: boolean } = await response.json().catch(() => ({}));
  if (response.status === 400) throw new Error(result.error || 'Please enter a valid email address.');
  // 403 (human check refused), 404 (older backend) and 503 are all answered before any link exists.
  if (!result.linkIssued && [403, 404, 503].includes(response.status)) {
    await sendPasswordResetEmail(auth, email);
    return;
  }
  throw new Error(result.message || result.error || 'We could not send the reset email. Please try again in a minute.');
}

import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Loader2 } from 'lucide-react';
import AuthLayout, { AuthError } from '../../components/auth/AuthLayout';
import { Field, fieldProps } from '../../components/auth/AuthFields';

const ResetPassword: React.FC = () => {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await requestPasswordReset(email.trim().toLowerCase());
      setSuccess(true);
    } catch (err: any) {
      setError(err.message || 'Failed to send reset email');
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <AuthLayout
        narrow
        title="Check your email"
        description={
          <>
            If an account uses <strong className="font-semibold text-foreground">{email || 'that address'}</strong>, we've sent it a link to set a new password.
          </>
        }
      >
        <div role="status" className="space-y-4 text-[15px] text-muted-foreground">
          <p>If it hasn't arrived in a few minutes, check your spam folder.</p>
          <Button
            variant="outline"
            size="lg"
            onClick={() => {
              setSuccess(false);
              setEmail('');
            }}
            className="w-full"
          >
            Use a different email
          </Button>
          <Link to="/auth/signin" className="block text-center font-semibold text-primary hover:underline">
            Back to sign in
          </Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      narrow
      title="Reset your password"
      description="Type the email you signed up with and we'll send you a link to set a new password."
      footer={
        <p>
          Remembered it?{' '}
          <Link to="/auth/signin" className="font-semibold text-primary hover:underline">
            Sign in
          </Link>
        </p>
      }
    >
      {error && <AuthError>{error}</AuthError>}
      <form onSubmit={handleSubmit} className="space-y-5">
        <Field id="email" label="Email">
          <Input
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            {...fieldProps('email', undefined)}
          />
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
              Sending…
            </>
          ) : (
            'Send reset link'
          )}
        </Button>
      </form>
    </AuthLayout>
  );
};

export default ResetPassword;
