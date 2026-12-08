import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '../../firebase/config';
import { API_BASE_URL } from '../../config/constants';
import { getGuestSessionHeaders } from '../../utils/guestSession';

/**
 * Sends the reset email from NEM's own mailbox (kyc@nem-insurance.com) through the backend:
 * company mail filters quarantine Firebase's noreply@…firebaseapp.com sender. Falls back to
 * Firebase's email only when the backend cannot send. A 400 (bad address) is shown as is.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  try {
    const response = await fetch(`${API_BASE_URL}/api/public/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await getGuestSessionHeaders()) },
      body: JSON.stringify({ email }),
    });
    if (response.ok) return;
    if (response.status === 400) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || 'Please enter a valid email address.');
    }
  } catch (error) {
    if (error instanceof Error && /valid email/i.test(error.message)) throw error;
  }
  await sendPasswordResetEmail(auth, email);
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
            If an account uses <strong className="font-semibold text-[#1f1a1a]">{email || 'that address'}</strong>, we've sent it a link to set a new password.
          </>
        }
      >
        <div role="status" className="space-y-4 text-[15px] text-[#5b5150]">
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
