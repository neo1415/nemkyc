import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { CONTACTS } from '@/components/layout/siteLinks';
import SupportForm from '@/components/support/SupportForm';
import { pageFromParam } from '@/utils/supportTickets';

/**
 * "Report a problem": anyone, signed in or not, tells NEM what went wrong. The report becomes a
 * support ticket, the super admins are emailed, and staff reply by email. Opened with
 * ?from=/some/page, the page field starts filled in. The Help button opens the same form in a dialog.
 */
const ReportProblem: React.FC = () => {
  const [params] = useSearchParams();
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-2xl px-4 pb-16 pt-8 sm:px-6">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Report a problem</h1>
        <p className="mt-3 text-muted-foreground">
          Tell us what went wrong or what you need, and we will look into it. For an urgent question about a claim,
          call <a href={CONTACTS.claimsPhone.href} className="font-semibold text-foreground underline">{CONTACTS.claimsPhone.label}</a>.
        </p>
        <div className="mt-8 rounded-3xl border border-border bg-white p-6 sm:p-8">
          <SupportForm page={pageFromParam(params.get('from'))} />
        </div>
      </div>
    </div>
  );
};

export default ReportProblem;
