/**
 * Password Reset Page
 * 
 * Forced password reset page for users with temporary passwords.
 * Requires users to change their password before continuing.
 */

import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { PasswordInput } from '../../components/common/PasswordInput';
import AuthLayout, { AuthError } from '../../components/auth/AuthLayout';
import { Field, fieldProps } from '../../components/auth/AuthFields';
import { toast } from 'sonner';
import { PasswordStrengthIndicator } from '../../components/auth/PasswordStrengthIndicator';
import { changePassword } from '../../services/userManagementService';
import {
  validatePasswordStrength,
  validatePasswordConfirmation,
} from '../../utils/passwordValidation';
import { useAuth } from '../../contexts/AuthContext';

export default function PasswordResetPage() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState({
    currentPassword: false,
    newPassword: false,
    confirmPassword: false,
  });

  // Validate new password
  const passwordValidation = validatePasswordStrength(newPassword);
  const confirmValidation = validatePasswordConfirmation(newPassword, confirmPassword);

  // Check if form is valid
  const isFormValid = (): boolean => {
    return (
      currentPassword.length > 0 &&
      passwordValidation.valid &&
      confirmValidation.valid &&
      newPassword !== currentPassword
    );
  };

  // Handle field blur
  const handleBlur = (field: 'currentPassword' | 'newPassword' | 'confirmPassword') => {
    setTouched((prev) => ({ ...prev, [field]: true }));
  };

  // Handle form submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Mark all fields as touched
    setTouched({
      currentPassword: true,
      newPassword: true,
      confirmPassword: true,
    });

    // Validate form
    if (!isFormValid()) {
      setError('Please fix the errors before submitting');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await changePassword({
        currentPassword,
        newPassword,
      });

      if (response.success) {
        toast.success('Password changed successfully!');
        
        // Redirect to role-based dashboard
        setTimeout(() => {
          if (response.redirectUrl) {
            navigate(response.redirectUrl, { replace: true });
          } else {
            // Fallback redirect based on role
            if (user?.role === 'broker') {
              navigate('/admin/identity', { 
                replace: true, 
                state: { openUploadDialog: true } 
              });
            } else if (user?.role === 'super admin' || user?.role === 'admin') {
              navigate('/admin', { replace: true });
            } else {
              navigate('/dashboard', { replace: true });
            }
          }
        }, 1500);
      } else {
        setError(response.error || 'Failed to change password');
      }
    } catch (err) {
      console.error('Error changing password:', err);
      setError('An unexpected error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Get error message for current password
  const getCurrentPasswordError = (): string | undefined => {
    if (touched.currentPassword && !currentPassword) {
      return 'Current password is required';
    }
    return undefined;
  };

  // Get error message for new password
  const getNewPasswordError = (): string | undefined => {
    if (touched.newPassword) {
      if (!newPassword) {
        return 'New password is required';
      }
      if (newPassword === currentPassword) {
        return 'New password must be different from current password';
      }
      if (!passwordValidation.valid) {
        return passwordValidation.errors[0];
      }
    }
    return undefined;
  };

  // Get error message for confirm password
  const getConfirmPasswordError = (): string | undefined => {
    if (touched.confirmPassword) {
      if (!confirmPassword) {
        return 'Please confirm your password';
      }
      if (!confirmValidation.valid) {
        return confirmValidation.error;
      }
    }
    return undefined;
  };

  const currentError = getCurrentPasswordError();
  const newError = getNewPasswordError();
  const confirmError = getConfirmPasswordError();

  return (
    <AuthLayout
      narrow
      title="Choose a new password"
      description="You signed in with a temporary password. Set your own before you continue. Never share it with anyone."
    >
      {error && <AuthError>{error}</AuthError>}

      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <Field id="currentPassword" label="Temporary password" error={currentError}>
          <PasswordInput
            id="currentPassword"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => {
              setCurrentPassword(e.target.value);
              if (error) setError(null);
            }}
            onBlur={() => handleBlur('currentPassword')}
            required
            disabled={loading}
            autoFocus
            {...fieldProps('currentPassword', currentError)}
          />
        </Field>

        <Field id="newPassword" label="New password" error={newError}>
          <PasswordInput
            id="newPassword"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => {
              setNewPassword(e.target.value);
              if (error) setError(null);
            }}
            onBlur={() => handleBlur('newPassword')}
            required
            disabled={loading}
            {...fieldProps('newPassword', newError)}
          />
          {newPassword && <PasswordStrengthIndicator password={newPassword} />}
        </Field>

        <Field id="confirmPassword" label="Type it again" error={confirmError}>
          <PasswordInput
            id="confirmPassword"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (error) setError(null);
            }}
            onBlur={() => handleBlur('confirmPassword')}
            required
            disabled={loading}
            {...fieldProps('confirmPassword', confirmError)}
          />
        </Field>

        <Button type="submit" size="lg" className="w-full" disabled={loading || !isFormValid()}>
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
              Saving…
            </>
          ) : (
            'Save new password'
          )}
        </Button>
      </form>
    </AuthLayout>
  );
}
