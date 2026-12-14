import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { applyActionCode, confirmPasswordReset, signInWithEmailAndPassword, verifyPasswordResetCode } from 'firebase/auth';
import { exchangeToken } from '../../services/authService';
import { doc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../../firebase/config';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PasswordInput } from '../../components/common/PasswordInput';
import { Loader2, CheckCircle2 } from 'lucide-react';
import AuthLayout, { AuthError } from '../../components/auth/AuthLayout';
import { Field, fieldProps } from '../../components/auth/AuthFields';
import { LoadingState } from '../../components/common/States';
import { toast } from 'sonner';
import { MIN_LENGTH, validatePasswordStrength } from '../../utils/passwordValidation';
import { reportAuthEvent } from '../../services/authService';

/** Returns an error message, or null for a valid date of someone aged 18 or over. */
export const validateDateOfBirth = (value: string): string | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return 'Enter your date of birth';
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const today = new Date();
  let age = today.getFullYear() - year;
  if (today.getMonth() + 1 < month || (today.getMonth() + 1 === month && today.getDate() < day)) age--;
  if (year < 1900 || age > 120) return 'Enter a valid date of birth';
  if (age < 18) return 'You must be at least 18 years old';
  return null;
};

const ResetPasswordConfirm: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(true);
  const [email, setEmail] = useState('');
  const [success, setSuccess] = useState(false);
  const [codeValid, setCodeValid] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  // A reset code works once: a second submit (double click, Enter then click) would fail with
  // "already used" even though the first one set the password.
  const submitting = useRef(false);

  const oobCode = searchParams.get('oobCode');
  // Firebase sends every account email (reset, verify email) to the same action URL. Without
  // checking the mode, a verify-email link landed here and failed as an "expired" reset link.
  const mode = searchParams.get('mode') || 'resetPassword';
  // Accounts a guest created from the emailed link arrive with accountSetup=1 in the continue URL: they
  // also give their date of birth here (ordinary forgot-password resets do not).
  const isAccountSetup = (searchParams.get('continueUrl') || '').includes('accountSetup=1');
  const [dateOfBirth, setDateOfBirth] = useState('');

  useEffect(() => {
    const verifyCode = async () => {
      if (!oobCode) {
        setError('Invalid or missing reset code');
        setVerifying(false);
        return;
      }

      if (mode === 'verifyEmail') {
        try {
          await applyActionCode(auth, oobCode);
          setEmailVerified(true);
        } catch (err: any) {
          console.error('Email verification error:', err?.code, err);
          setError('This verification link has expired or has already been used. Sign in to get a new one.');
        } finally {
          setVerifying(false);
        }
        return;
      }
      if (mode !== 'resetPassword') {
        setError('This link cannot be used here. Please sign in, or request a new password reset link.');
        setVerifying(false);
        return;
      }

      try {
        const userEmail = await verifyPasswordResetCode(auth, oobCode);
        setEmail(userEmail);
        setCodeValid(true);
      } catch (err: any) {
        console.error('Code verification error:', err?.code, err);
        if (err.code === 'auth/invalid-action-code' || err.code === 'auth/expired-action-code') {
          setError('This password reset link has expired or has already been used. Only the newest reset email works: if you asked more than once, use the latest one.');
        } else if (err.code === 'auth/network-request-failed') {
          setError('We could not check this link. Check your connection and reload the page.');
        } else {
          setError('Invalid or expired reset link');
        }
      } finally {
        setVerifying(false);
      }
    };

    verifyCode();
  }, [oobCode, mode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current || success) return;
    setError('');

    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      setError(strength.errors[0] || 'Choose a stronger password');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (isAccountSetup) {
      const ageError = validateDateOfBirth(dateOfBirth);
      if (ageError) {
        setError(ageError);
        return;
      }
    }

    if (!oobCode) {
      setError('Invalid reset code');
      return;
    }

    submitting.current = true;
    setLoading(true);

    try {
      await confirmPasswordReset(auth, oobCode, newPassword);
      void reportAuthEvent({ type: 'password-reset-completed', email });

      if (isAccountSetup) {
        // Sign in with the new password and store the date of birth on the profile. The password is
        // already set at this point, so a failure here must not look like the reset failed.
        try {
          const { user } = await signInWithEmailAndPassword(auth, email, newPassword);
          // Open the server session too, as the sign-in page does; without it the dashboard's
          // first calls could fail and look like being signed out.
          await exchangeToken(await user.getIdToken()).catch(() => undefined);
          await Promise.all([
            updateDoc(doc(db, 'userroles', user.uid), { dateOfBirth }),
            updateDoc(doc(db, 'users', user.uid), { dateOfBirth }),
          ]);
        } catch (profileError) {
          console.error('Saving date of birth after account setup failed:', profileError);
          toast.warning('Your password is set. Please add your date of birth from your profile.');
        }
        setSuccess(true);
        toast.success('Your account is ready');
        setTimeout(() => navigate('/dashboard'), 1500);
        return;
      }

      setSuccess(true);
      toast.success('Password reset successful!');
      setTimeout(() => {
        navigate('/auth/signin');
      }, 2000);
    } catch (err: any) {
      // Only a failed attempt may be retried; after success the code is spent.
      submitting.current = false;
      console.error('Password reset error:', err);
      if (err.code === 'auth/weak-password') {
        setError('Password is too weak. Please use a stronger password');
      } else if (err.code === 'auth/invalid-action-code') {
        setError('This reset link has expired or has already been used');
      } else {
        setError(err.message || 'Failed to reset password');
      }
    } finally {
      setLoading(false);
    }
  };

  if (verifying) {
    return (
      <AuthLayout narrow title="Checking your link">
        <LoadingState label="Checking your reset link…" className="justify-start py-4" />
      </AuthLayout>
    );
  }

  if (emailVerified) {
    return (
      <AuthLayout narrow title="Email verified" description="Your email address is confirmed. You can sign in now.">
        <Button asChild size="lg" className="w-full">
          <Link to="/auth/signin">Sign in</Link>
        </Button>
      </AuthLayout>
    );
  }

  if (!codeValid) {
    return (
      <AuthLayout narrow title="This link no longer works" description="Reset links can be used once and expire after a while. Ask for a new one below.">
        {error && <AuthError>{error}</AuthError>}
        <div className="space-y-4">
          <Button asChild size="lg" className="w-full">
            <Link to="/auth/reset-password">Send me a new link</Link>
          </Button>
          <Link to="/auth/signin" className="block text-center font-semibold text-primary hover:underline">
            Back to sign in
          </Link>
        </div>
      </AuthLayout>
    );
  }

  if (success) {
    return (
      <AuthLayout narrow title={isAccountSetup ? 'Your account is ready' : 'Password changed'}>
        <p role="status" className="flex items-start gap-2 text-[15px] text-[#3a3a3a]">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#067647]" aria-hidden />
          {isAccountSetup
            ? 'Your account is ready! Taking you to your dashboard…'
            : 'Password reset successful! Taking you to sign in…'}
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      narrow
      title={isAccountSetup ? 'Set up your account' : 'Set new password'}
      description={
        isAccountSetup ? (
          <>Choose a password and confirm your date of birth for <strong className="font-semibold text-[#1a1a1a]">{email}</strong>.</>
        ) : (
          <>Choose a new password for <strong className="font-semibold text-[#1a1a1a]">{email}</strong>.</>
        )
      }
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
        {isAccountSetup && (
          <Field id="dateOfBirth" label="Date of birth" hint="You must be 18 or older.">
            {/* A native date input yields 'YYYY-MM-DD' with no time zone involved. */}
            <Input
              id="dateOfBirth"
              type="date"
              autoComplete="bday"
              value={dateOfBirth}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setDateOfBirth(e.target.value)}
              required
              {...fieldProps('dateOfBirth', undefined, true)}
            />
          </Field>
        )}

        <Field id="newPassword" label="New password" hint="At least 8 characters, with a letter and a number.">
          <PasswordInput
            id="newPassword"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
            minLength={MIN_LENGTH}
            {...fieldProps('newPassword', undefined, true)}
          />
        </Field>

        <Field id="confirmPassword" label="Type it again">
          <PasswordInput
            id="confirmPassword"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            minLength={MIN_LENGTH}
            {...fieldProps('confirmPassword', undefined)}
          />
        </Field>

        <Button type="submit" size="lg" className="w-full" disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
              Saving…
            </>
          ) : isAccountSetup ? (
            'Save and continue'
          ) : (
            'Save new password'
          )}
        </Button>
      </form>
    </AuthLayout>
  );
};

export default ResetPasswordConfirm;
