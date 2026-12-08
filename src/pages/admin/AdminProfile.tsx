import React, { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { updatePassword, User as FirebaseUser } from 'firebase/auth';
import { toast } from 'sonner';
import { PageHeader } from '../../components/common/States';
import { SectionCard } from '../../components/common/StaffCards';
import { normalizeRole } from '../../utils/roleNormalization';

const roleLabels: Record<string, string> = {
  'super admin': 'Super admin',
  admin: 'Admin',
  claims: 'Claims officer',
  compliance: 'Compliance',
};

const formatDay = (value?: string) => {
  if (!value) return 'Unknown';
  const date = new Date(value);
  return isNaN(date.getTime()) ? 'Unknown' : date.toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' });
};

type PasswordField = 'currentPassword' | 'newPassword' | 'confirmPassword';

const AdminProfile: React.FC = () => {
  const { user } = useAuth();
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [passwordData, setPasswordData] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [showPasswords, setShowPasswords] = useState({
    current: false,
    new: false,
    confirm: false
  });

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (passwordData.newPassword !== passwordData.confirmPassword) {
      setFormError('The new passwords don’t match. Type the same password in both boxes.');
      return;
    }

    if (passwordData.newPassword.length < 6) {
      setFormError('Use at least 6 characters for the new password.');
      return;
    }

    try {
      setIsChangingPassword(true);
      if (user) {
        await updatePassword(user as unknown as FirebaseUser, passwordData.newPassword);
        toast.success('Password changed');
        setPasswordData({
          currentPassword: '',
          newPassword: '',
          confirmPassword: ''
        });
      }
    } catch (error: any) {
      console.error('Password update error:', error);
      setFormError(error?.message || 'Your password wasn’t changed. Try again.');
    } finally {
      setIsChangingPassword(false);
    }
  };

  const togglePasswordVisibility = (field: keyof typeof showPasswords) => {
    setShowPasswords(prev => ({ ...prev, [field]: !prev[field] }));
  };

  const firebaseUser = user as unknown as FirebaseUser | null;
  const role = normalizeRole(user?.role || '');

  const passwordField = (id: PasswordField, label: string, visibility: keyof typeof showPasswords, autoComplete: string, minLength?: number) => (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-sm font-medium text-[#1f1a1a]">{label}</Label>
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
          className="h-11 rounded-lg border-[#d9cfcb] pr-11 text-[15px]"
        />
        <button
          type="button"
          onClick={() => togglePasswordVisibility(visibility)}
          aria-label={showPasswords[visibility] ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          className="absolute right-1 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-[#5b5150] hover:text-[#1f1a1a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          {showPasswords[visibility] ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Your profile" description="Your staff account and password." />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SectionCard title="Account" description="Ask a super admin if any of this is wrong.">
          <dl className="divide-y divide-[#ece3df] text-[15px]">
            {[
              { label: 'Name', value: user?.name || 'Not set' },
              { label: 'Email', value: user?.email || 'Unknown' },
              { label: 'Role', value: roleLabels[role] ?? (user?.role || 'Unknown') },
              { label: 'Account created', value: formatDay(firebaseUser?.metadata?.creationTime) },
              { label: 'Last sign-in', value: formatDay(firebaseUser?.metadata?.lastSignInTime) },
            ].map((row) => (
              <div key={row.label} className="flex flex-col gap-0.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:justify-between sm:gap-4">
                <dt className="text-sm text-[#5b5150]">{row.label}</dt>
                <dd className="break-all font-medium text-[#1f1a1a] sm:text-right">{row.value}</dd>
              </div>
            ))}
          </dl>
        </SectionCard>

        <SectionCard title="Change password" description="Use at least 6 characters.">
          <form onSubmit={handlePasswordChange} className="space-y-4">
            {passwordField('currentPassword', 'Current password', 'current', 'current-password')}
            {passwordField('newPassword', 'New password', 'new', 'new-password', 6)}
            {passwordField('confirmPassword', 'Confirm new password', 'confirm', 'new-password', 6)}

            {formError && (
              <p role="alert" className="rounded-lg bg-[#fef3f2] p-3 text-sm text-[#b42318]">
                {formError}
              </p>
            )}

            <div className="flex justify-end pt-1">
              <Button type="submit" disabled={isChangingPassword} className="h-11">
                {isChangingPassword ? 'Changing…' : 'Change password'}
              </Button>
            </div>
          </form>
        </SectionCard>
      </div>
    </div>
  );
};

export default AdminProfile;
