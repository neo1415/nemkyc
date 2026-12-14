/**
 * Choose your own password
 *
 * Staff added by an admin sign in once with a temporary password and land here before anything
 * else (ForcedPasswordGate sends them; the backend refuses every other call until it is done).
 * The temporary password they just typed is carried over in memory, so normally they only type
 * the new one twice.
 */

import React, { useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { PasswordInput } from '../../components/common/PasswordInput';
import AuthLayout, { AuthError } from '../../components/auth/AuthLayout';
import { Field, fieldProps, PasswordRules, PasswordsMatch } from '../../components/auth/AuthFields';
import { changePassword } from '../../services/userManagementService';
import { validatePasswordStrength } from '../../utils/passwordValidation';
import { takeTemporaryPassword } from '../../utils/temporaryPasswordHandoff';
import { useAuth } from '../../contexts/AuthContext';

type Touched = { current: boolean; next: boolean; confirm: boolean };

export default function PasswordResetPage() {
  const navigate = useNavigate();
  const { user, loading: authLoading, logout, markPasswordChanged } = useAuth();

  // The temporary password typed on the sign-in page a moment ago, if this is the same person.
  const [heldPassword] = useState(() => takeTemporaryPassword(user?.email));
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [touched, setTouched] = useState<Touched>({ current: false, next: false, confirm: false });

  const temporary = heldPassword ?? currentPassword;
  const strength = validatePasswordStrength(newPassword);
  const rules = useMemo(() => [
    { key: 'length', label: 'At least 8 characters', valid: newPassword.length >= 8 },
    { key: 'letter', label: 'At least one letter', valid: /[A-Za-z]/.test(newPassword) },
    { key: 'number', label: 'At least one number', valid: /[0-9]/.test(newPassword) },
  ], [newPassword]);

  if (authLoading) return null;
  if (!user) return <Navigate to="/auth/signin" replace />;

  const currentError = !heldPassword && touched.current && !currentPassword ? 'Enter the temporary password from your email' : undefined;
  const newError = !touched.next ? undefined
    : !newPassword ? 'Choose a new password'
    : !strength.valid ? strength.errors[0]
    : newPassword === temporary ? 'Choose a password that is different from the temporary one'
    : undefined;
  const confirmError = !touched.confirm ? undefined
    : !confirmPassword ? 'Type the new password again'
    : confirmPassword !== newPassword ? 'The two passwords are different'
    : undefined;

  const valid = temporary.length > 0 && strength.valid && newPassword !== temporary && confirmPassword === newPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({ current: true, next: true, confirm: true });
    if (!valid) return;

    setLoading(true);
    setError(null);
    try {
      const response = await changePassword({ currentPassword: temporary, newPassword });
      if (!response.success) {
        if (response.code === 'TEMPORARY_PASSWORD_EXPIRED') {
          setExpired(true);
        } else if (response.code === 'CURRENT_PASSWORD_WRONG' && heldPassword) {
          setError('That temporary password did not work. Ask an admin to send you a new one.');
        } else {
          setError(response.error || 'Your password was not changed. Try again.');
        }
        return;
      }

      // changePassword has already signed in again with the new password (the old sign-in ends).
      markPasswordChanged?.();
      const fallback = ['customer', 'default', 'user'].includes(String(user.role)) ? '/dashboard' : '/admin';
      navigate(response.redirectUrl || fallback, { replace: true });
    } catch (err) {
      console.error('Error changing password:', err);
      setError('Something went wrong on our side. Try again in a moment.');
    } finally {
      setLoading(false);
    }
  };

  const signOutLink = (
    <p className="mt-5 text-center text-sm text-muted-foreground">
      Not you?{' '}
      <button type="button" className="font-medium text-primary underline-offset-4 hover:underline" onClick={() => void logout()}>
        Sign out
      </button>
    </p>
  );

  if (expired) {
    return (
      <AuthLayout narrow title="Your temporary password has expired" description="Temporary passwords last 72 hours. Ask an admin to send you a new one, then sign in with it.">
        <Button size="lg" className="w-full" onClick={() => void logout()}>Back to sign in</Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      narrow
      title="Choose your own password"
      description="You signed in with a temporary password. Set your own before you continue."
    >
      {error && <AuthError>{error}</AuthError>}

      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        {user.email && (
          <p className="text-sm text-muted-foreground">
            Signed in as <span className="font-medium text-foreground break-all">{user.email}</span>
          </p>
        )}

        {!heldPassword && (
          <Field id="currentPassword" label="Temporary password" error={currentError}>
            <PasswordInput
              id="currentPassword"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => { setCurrentPassword(e.target.value); if (error) setError(null); }}
              onBlur={() => setTouched((t) => ({ ...t, current: true }))}
              disabled={loading}
              autoFocus
              {...fieldProps('currentPassword', currentError)}
            />
          </Field>
        )}

        <Field id="newPassword" label="New password" error={newError}>
          <PasswordInput
            id="newPassword"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => { setNewPassword(e.target.value); if (error) setError(null); }}
            onBlur={() => setTouched((t) => ({ ...t, next: true }))}
            disabled={loading}
            autoFocus={Boolean(heldPassword)}
            {...fieldProps('newPassword', newError)}
            aria-describedby={[newError ? 'newPassword-error' : '', 'password-rules'].filter(Boolean).join(' ')}
          />
          <PasswordRules rules={rules} />
        </Field>

        <Field id="confirmPassword" label="Type it again" error={confirmError}>
          <PasswordInput
            id="confirmPassword"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => { setConfirmPassword(e.target.value); if (error) setError(null); }}
            onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
            disabled={loading}
            {...fieldProps('confirmPassword', confirmError)}
          />
          {!confirmError && confirmPassword && confirmPassword === newPassword && <PasswordsMatch />}
        </Field>

        <Button type="submit" size="lg" className="w-full" disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
              Saving…
            </>
          ) : (
            'Save password and continue'
          )}
        </Button>
      </form>
      {signOutLink}
    </AuthLayout>
  );
}
