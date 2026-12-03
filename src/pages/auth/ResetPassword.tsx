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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { Label } from '../../components/ui/label';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { Mail, Loader2, CheckCircle2 } from 'lucide-react';
import logoImage from '../../assets/NEMs-Logo.jpg';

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

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <div className="flex items-center justify-center mb-4">
            <img 
              src={logoImage} 
              alt="NEM Insurance" 
              className="w-12 h-12 object-contain rounded"
            />
          </div>
          <CardTitle className="text-2xl font-bold text-center">Reset Password</CardTitle>
          <CardDescription className="text-center">
            Enter your email address and we'll send you a link to reset your password
          </CardDescription>
        </CardHeader>
        <CardContent>
          {success ? (
            <div className="space-y-4">
              <Alert className="border-green-500 bg-green-50">
                <CheckCircle2 className="h-4 w-4 text-green-600" />
                <AlertDescription className="text-green-800">
                  Password reset email sent! Check your inbox for instructions.
                </AlertDescription>
              </Alert>
              <div className="text-center space-y-4">
                <p className="text-sm text-muted-foreground">
                  Didn't receive the email? Check your spam folder or try again.
                </p>
                <Button
                  variant="outline"
                  onClick={() => {
                    setSuccess(false);
                    setEmail('');
                  }}
                  className="w-full"
                >
                  Send another email
                </Button>
                <Link to="/auth/signin" className="block text-sm text-red-900 hover:underline">
                  Back to sign in
                </Link>
              </div>
            </div>
          ) : (
            <>
              {error && (
                <Alert variant="destructive" className="mb-4">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="Enter your email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>

                <Button type="submit" className="w-full" disabled={loading}>
                  {loading ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Sending...
                    </>
                  ) : (
                    <>
                      <Mail className="mr-2 h-4 w-4" />
                      Send Reset Link
                    </>
                  )}
                </Button>
              </form>

              <div className="mt-4 text-center text-sm">
                Remember your password?{' '}
                <Link to="/auth/signin" className="text-red-900 hover:underline font-medium">
                  Sign in
                </Link>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default ResetPassword;
