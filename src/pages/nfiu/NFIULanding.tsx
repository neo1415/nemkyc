import React from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/common/States';
import { FormListGroup, FormListHelp, FormListPage, type FormListItem } from '@/components/common/FormList';

const NFIU_FORMS: FormListItem[] = [
  {
    id: 'individual',
    title: 'Individual NFIU',
    description: 'For individual customers and personal insurance policies.',
    path: '/nfiu/individual',
    needs: [
      'Your NIN',
      'Your BVN',
      'Your tax identification number',
      'Details of your source of income',
      'An identity document to upload',
    ],
  },
  {
    id: 'corporate',
    title: 'Corporate NFIU',
    description: 'For companies and business insurance policies.',
    path: '/nfiu/corporate',
    needs: [
      'Company registration (CAC) details',
      'Director and signatory details, with BVN',
      'Company tax identification number',
      'Bank account details (naira and domiciliary)',
      'A CAC document to upload',
    ],
  },
];

const NFIULanding: React.FC = () => (
  <FormListPage>
    <PageHeader
      title="NFIU forms"
      description="Regulatory reports to the Nigerian Financial Intelligence Unit. They ask for more than a KYC form, including your BVN, tax ID and account details."
    />

    <FormListGroup items={NFIU_FORMS} />

    <FormListHelp title="NFIU or KYC?">
      <p>
        <span className="font-semibold text-foreground">NFIU forms</span> are required for regulatory reporting to the
        Nigerian Financial Intelligence Unit. The tax ID is required, and they ask for your BVN and detailed account information.
      </p>
      <p>
        <span className="font-semibold text-foreground">KYC forms</span> confirm who you are when you become a customer.{' '}
        <Link to="/kyc" className="font-semibold text-primary underline underline-offset-2">Go to KYC forms</Link>
      </p>
      <p>If you are not sure which to fill in, ask your insurance agent or our customer service team.</p>
    </FormListHelp>
  </FormListPage>
);

export default NFIULanding;
