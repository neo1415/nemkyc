import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { auth } from '../../firebase/config';
import { formatDisplayDate, formatDisplayDateTime } from '../../utils/dateFormatter';
import StaffPasswordForm from '../../components/admin/StaffPasswordForm';
import { PageHeader } from '../../components/common/States';
import { SectionCard } from '../../components/common/StaffCards';
import { normalizeRole } from '../../utils/roleNormalization';

const roleLabels: Record<string, string> = {
  'super admin': 'Super admin',
  admin: 'Admin',
  claims: 'Claims officer',
  compliance: 'Compliance',
};

const formatDay = (value?: string) => formatDisplayDate(value, 'Unknown');

const AdminProfile: React.FC = () => {
  const { user } = useAuth();

  // Sign-in dates live on the Firebase Auth user, not on the app's user profile.
  const metadata = auth.currentUser?.metadata;
  const role = normalizeRole(user?.role || '');

  return (
    <div className="space-y-6">
      <PageHeader title="Your profile" description={<>Your staff account and password. Change your name, phone and emails in <Link to="/admin/settings" className="font-medium text-primary hover:underline">Settings</Link>.</>} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SectionCard title="Account" description="Ask a super admin if your email or role is wrong.">
          <dl className="divide-y divide-[#ece3df] text-[15px]">
            {[
              { label: 'Name', value: user?.name || 'Not set' },
              { label: 'Email', value: user?.email || 'Unknown' },
              { label: 'Role', value: roleLabels[role] ?? (user?.role || 'Unknown') },
              { label: 'Account created', value: formatDay(metadata?.creationTime) },
              { label: 'Last sign-in', value: formatDisplayDateTime(metadata?.lastSignInTime, 'Unknown') },
            ].map((row) => (
              <div key={row.label} className="flex flex-col gap-0.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:justify-between sm:gap-4">
                <dt className="text-sm text-[#5b5150]">{row.label}</dt>
                <dd className="break-all font-medium text-[#1f1a1a] sm:text-right">{row.value}</dd>
              </div>
            ))}
          </dl>
        </SectionCard>

        <SectionCard title="Change password" description="At least 12 characters, with an upper-case letter, a lower-case letter, a number and a symbol.">
          <StaffPasswordForm />
        </SectionCard>
      </div>
    </div>
  );
};

export default AdminProfile;
