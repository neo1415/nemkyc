import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { PageHeader } from '../../components/common/States';
import { FormListGroup, FormListHelp, FormListPage, type FormListItem } from '../../components/common/FormList';
import { CONTACTS } from '@/components/layout/siteLinks';

// Corporate and Partners have a separate form for NAICOM-approved businesses; the row asks first.
const NAICOM_VARIANTS = {
  corporate: { naicom: '/cdd/naicom-corporate', standard: '/cdd/corporate' },
  partners: { naicom: '/cdd/naicom-partners', standard: '/cdd/partners' },
} as const;
type NaicomFormId = keyof typeof NAICOM_VARIANTS;

const CDD_FORMS: (Omit<FormListItem, 'onOpen'> & { asksNaicom?: NaicomFormId })[] = [
  {
    id: 'corporate',
    title: 'Corporate CDD',
    description: 'Customer due diligence for a company.',
    path: '/cdd/corporate',
    asksNaicom: 'corporate',
    needs: [
      'Your CAC certificate',
      "Each director's details and means of ID",
      'Tax ID and bank account details',
    ],
  },
  {
    id: 'partners',
    title: 'Partners CDD',
    description: 'Customer due diligence for a partnership.',
    path: '/cdd/partners',
    asksNaicom: 'partners',
    needs: [
      'Certificate of incorporation and CAC status report',
      "Each director's details and means of ID",
      'Bank account details',
      'Tax clearance and VAT certificates, if you have them',
    ],
  },
  {
    id: 'individual',
    title: 'Individual CDD',
    description: 'Customer due diligence for an individual client.',
    path: '/cdd/individual',
    needs: [
      'A valid means of identification',
      'Your BVN and tax ID',
      'Your employer details',
    ],
  },
  {
    id: 'agents',
    title: 'Agents CDD',
    description: 'Customer due diligence for an insurance agent.',
    path: '/cdd/agents',
    needs: [
      'Your agent ID and NAICOM certificate',
      'Your BVN and tax ID',
      'Bank account details',
    ],
  },
  {
    id: 'brokers',
    title: 'Brokers CDD',
    description: 'Customer due diligence for an insurance broker.',
    path: '/cdd/brokers',
    needs: [
      'Certificate of incorporation',
      "Directors' details and means of ID",
      'Bank account details',
      'NAICOM licence certificate, if you have it',
    ],
  },
];

const CDDForms: React.FC = () => {
  const navigate = useNavigate();
  const [askingFor, setAskingFor] = useState<NaicomFormId | null>(null);

  const items: FormListItem[] = CDD_FORMS.map(({ asksNaicom, ...form }) => ({
    ...form,
    onOpen: asksNaicom ? () => setAskingFor(asksNaicom) : undefined,
  }));

  const choose = (isNaicom: boolean) => {
    if (!askingFor) return;
    const variants = NAICOM_VARIANTS[askingFor];
    setAskingFor(null);
    navigate(isNaicom ? variants.naicom : variants.standard);
  };

  const askingTitle = askingFor === 'partners' ? 'Partners CDD' : 'Corporate CDD';

  return (
    <FormListPage>
      <PageHeader
        title="CDD forms"
        description="Customer due diligence, required by regulation. Answer accurately and upload the documents asked for; false or incomplete answers can mean your application is declined."
      />

      <FormListGroup items={items} />

      <FormListHelp title="Need help?">
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="font-semibold text-foreground">Contact the compliance team</dt>
            <dd className="mt-1">
              <a href="mailto:compliance@nem-insurance.com" className="font-medium text-foreground underline-offset-2 hover:text-primary hover:underline">compliance@nem-insurance.com</a>
            </dd>
            <dd>
              <a href={CONTACTS.frontDeskPhone.href} className="font-medium text-foreground underline-offset-2 hover:text-primary hover:underline">{CONTACTS.frontDeskPhone.label}</a>
            </dd>
            <dd>Monday to Friday, 8:00 am to 5:00 pm</dd>
          </div>
          <div>
            <dt className="font-semibold text-foreground">Documents</dt>
            <dd className="mt-1">Clear and readable, current and valid.</dd>
            <dd>PDF, JPG or PNG, up to 10 MB each.</dd>
          </div>
        </dl>
      </FormListHelp>

      <Dialog open={askingFor !== null} onOpenChange={open => { if (!open) setAskingFor(null); }}>
        <DialogContent className="w-[calc(100%-2rem)] rounded-2xl border-border bg-white sm:max-w-md">
          <DialogHeader className="text-left">
            <DialogTitle className="text-xl font-semibold leading-snug text-foreground">
              Is your business approved by NAICOM?
            </DialogTitle>
            <DialogDescription className="text-[15px] text-muted-foreground">
              {askingTitle} has a separate form for businesses approved by NAICOM for this type of business.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2 pt-2">
            <button
              type="button"
              onClick={() => choose(true)}
              className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-primary px-4 font-semibold text-white hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2"
            >
              Yes, we are NAICOM approved
            </button>
            <button
              type="button"
              onClick={() => choose(false)}
              className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-input bg-white px-4 font-semibold text-foreground hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              No, we are not NAICOM approved
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </FormListPage>
  );
};

export default CDDForms;
