import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { changePassword } from '../../services/userManagementService';
import { validatePasswordStrength } from '../../utils/passwordValidation';

type PasswordField = 'currentPassword' | 'newPassword' | 'confirmPassword';

/**
 * Change password for a staff member: the current one, then the new one twice. The backend checks
 * the current password, applies the change and signs out the user's other devices
 * (POST /api/users/change-password). Used on the profile and settings pages.
 */
const StaffPasswordForm: React.FC = () => {
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [passwordData, setPasswordData] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [showPasswords, setShowPasswords] = useState({ current: false, new: false, confirm: false });

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!passwordData.currentPassword) {
      setFormError('Enter your current password.');
      return;
    }
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      setFormError('The new passwords don’t match. Type the same password in both boxes.');
      return;
    }
    const strength = validatePasswordStrength(passwordData.newPassword);
    if (!strength.valid) {
      setFormError(`The new password needs: ${strength.errors.join('; ').toLowerCase()}.`);
      return;
    }
    if (passwordData.newPassword === passwordData.currentPassword) {
      setFormError('Choose a new password that is different from your current one.');
      return;
    }

    try {
      setIsChangingPassword(true);
      const response = await changePassword({
        currentPassword: passwordData.currentPassword,
        newPassword: passwordData.newPassword,
      });
      if (response?.success) {
        toast.success('Password changed. Other devices have been signed out.');
        setPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' });
      } else {
        setFormError(response?.error || 'Your password wasn’t changed. Try again.');
      }
    } catch {
      setFormError('Your password wasn’t changed. Check your connection and try again.');
    } finally {
      setIsChangingPassword(false);
    }
  };

  const togglePasswordVisibility = (field: keyof typeof showPasswords) => {
    setShowPasswords(prev => ({ ...prev, [field]: !prev[field] }));
  };

  const passwordField = (id: PasswordField, label: string, visibility: keyof typeof showPasswords, autoComplete: string, minLength?: number) => (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-sm font-medium text-foreground">{label}</Label>
      <div className="relative">
        <Input
          id={id}
          type={showPasswords[visibility] ? 'text' : 'password'}
          value={passwordData[id]}
          onChange={(e) => setPasswordData(prev => ({ ...prev, [id]: e.target.value }))}
          autoComplete={autoComplete}
          required
          minLength={minLength}
          aria-invalid={Boolean(formError) && id !== 'currentPassword'}
          className="h-11 rounded-lg border-input pr-11 text-[15px]"
        />
        <button
          type="button"
          onClick={() => togglePasswordVisibility(visibility)}
          aria-label={showPasswords[visibility] ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          className="absolute right-1 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          {showPasswords[visibility] ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
        </button>
      </div>
    </div>
  );

  return (
    <form onSubmit={handlePasswordChange} className="space-y-4">
      {passwordField('currentPassword', 'Current password', 'current', 'current-password')}
      {passwordField('newPassword', 'New password', 'new', 'new-password', 12)}
      {passwordField('confirmPassword', 'Confirm new password', 'confirm', 'new-password', 12)}

      {formError && (
        <p role="alert" className="rounded-lg bg-destructive-soft p-3 text-sm text-destructive">
          {formError}
        </p>
      )}

      <div className="flex justify-end pt-1">
        <Button type="submit" disabled={isChangingPassword} className="h-11">
          {isChangingPassword ? 'Changing…' : 'Change password'}
        </Button>
      </div>
    </form>
  );
};

export default StaffPasswordForm;
