import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { canOpen } from '@/config/staffAccess';
import { CONTACTS } from '@/components/layout/siteLinks';
import SupportForm from './SupportForm';
import type { TicketCategory } from '@/utils/supportTickets';

/** Inside the Help dialog: a way to the support desk for staff, the phone line, and the form. */
const HelpDialogBody: React.FC<{ page: string; category?: TicketCategory; onClose: () => void }> = ({ page, category, onClose }) => {
  const { user } = useAuth();
  const staffDesk = canOpen(user?.role, 'support');
  return (
    <div className="flex flex-col gap-5">
      {staffDesk && (
        <Link
          to="/admin/support" onClick={onClose} data-testid="open-support-desk"
          className="flex min-h-[52px] items-center justify-between gap-3 rounded-xl border border-border bg-white px-4 text-[15px] font-semibold hover:border-primary hover:text-primary"
        >
          Open the support desk
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      )}
      <p className="text-sm text-muted-foreground">
        Urgent claim question? Call <a href={CONTACTS.claimsPhone.href} className="font-semibold text-foreground underline">{CONTACTS.claimsPhone.label}</a>.
      </p>
      <div className="rounded-2xl border border-border bg-white p-4 sm:p-6">
        <SupportForm variant="dialog" page={page} category={category} onClose={onClose} />
      </div>
    </div>
  );
};

export default HelpDialogBody;
