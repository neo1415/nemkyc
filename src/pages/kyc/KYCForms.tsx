import React from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/common/States';
import { FormListGroup, FormListHelp, FormListPage, type FormListItem } from '../../components/common/FormList';

const KYC_FORMS: FormListItem[] = [
  {
    id: 'individual',
    title: 'Individual KYC',
    description: 'Know your customer form for a person taking out a policy.',
    path: '/kyc/individual',
    needs: [
      'Your NIN',
      'Your NIN slip or ID card, to upload',
      'Your occupation, employer and income details',
    ],
  },
  {
    id: 'corporate',
    title: 'Corporate KYC',
    description: 'Know your customer form for a company or other organisation.',
    path: '/kyc/corporate',
    needs: [
      'Your CAC (RC) number',
      'Your CAC certificate, to upload',
      "Your directors' details",
    ],
  },
];

const KYCForms: React.FC = () => (
  <FormListPage>
    <PageHeader
      title="KYC forms"
      description="We need to confirm who you are before we can insure you. Answer accurately and upload the documents asked for; false or incomplete answers can mean your application is declined."
    />

    <FormListGroup items={KYC_FORMS} />

    <FormListHelp title="Looking for an NFIU form?">
      <p>
        KYC forms confirm who you are when you become a customer. NFIU forms are a separate report
        to the Nigerian Financial Intelligence Unit.{' '}
        <Link to="/nfiu" className="font-semibold text-primary underline underline-offset-2">Go to NFIU forms</Link>
      </p>
    </FormListHelp>
  </FormListPage>
);

export default KYCForms;
