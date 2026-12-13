import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import MultiStepForm from '../components/common/MultiStepForm';
import { FormRenderer } from '../formEngine/react';
import type { FormSchema } from '../formEngine';
import { ContactList, FormHelpStrip } from '../components/common/ContactHelp';
import HelpContactsPanel from '../components/dashboard/HelpContactsPanel';
import { CONTACTS, CONTACT_LIST } from '../components/layout/siteLinks';

vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));

const digits = (s: string) => s.replace(/\D/g, '');

/** The strip names claims, customer care and the support email, each as a working link. */
function expectHelpStrip() {
  const strip = screen.getByRole('complementary', { name: 'Help with this form' });
  expect(strip).toHaveTextContent('Need help?');
  const claims = within(strip).getByRole('link', { name: CONTACTS.claimsPhone.label });
  expect(claims).toHaveAttribute('href', 'tel:+2348117935563');
  const care = within(strip).getByRole('link', { name: CONTACTS.supportPhone.label });
  expect(care.getAttribute('href')).toMatch(/^tel:\+234/);
  const email = within(strip).getByRole('link', { name: 'nemsupport@nem-insurance.com' });
  expect(email).toHaveAttribute('href', 'mailto:nemsupport@nem-insurance.com');
}

function OldFrameForm() {
  const formMethods = useForm({ defaultValues: { name: '' } });
  return (
    <MultiStepForm
      formMethods={formMethods}
      onSubmit={vi.fn()}
      steps={[{ id: 'one', title: 'About you', component: <input aria-label="Name" {...formMethods.register('name')} /> }]}
    />
  );
}

const schema: FormSchema = {
  id: 'h', title: 'Help test', category: 'claims', audience: 'any', route: '/h', collection: 'h', authRequired: false,
  postSubmit: { emailToCustomer: false, emailToAdmins: false, pdfGenerated: false },
  sections: [{ id: 'you', title: 'About you', fields: [{ key: 'name', label: 'Full name', type: 'text', required: true }] }],
};

describe('contacts on every form', () => {
  it('the multi-step form frame (claims, KYC, CDD, NFIU pages) shows the help strip', () => {
    render(<OldFrameForm />);
    expectHelpStrip();
  });

  it('the Form CMS renderer (CMS forms and smart claims) shows the help strip', () => {
    render(<FormRenderer schema={schema} onSubmit={vi.fn()} />);
    expectHelpStrip();
  });
});

describe('NEM contact details', () => {
  it('every phone link dials the number it shows, and emails open mail', () => {
    for (const key of ['claimsPhone', 'supportPhone', 'frontDeskPhone'] as const) {
      const { label, href } = CONTACTS[key];
      expect(href).toMatch(/^tel:\+234\d+$/);
      // The label may carry the domestic trunk 0; the link drops it after +234.
      expect(digits(href).slice(3)).toBe(digits(label).replace(/^(234)?0?/, ''));
    }
    expect(CONTACTS.email.href).toBe(`mailto:${CONTACTS.email.label}`);
    expect(CONTACTS.claimsEmail.href).toBe(`mailto:${CONTACTS.claimsEmail.label}`);
    expect(CONTACTS.whatsapp.href).toBe(`https://wa.me/${digits(CONTACTS.whatsapp.label)}`);
  });

  it('the help panel lists every contact and the office address', () => {
    render(<MemoryRouter><HelpContactsPanel audience="customer" /></MemoryRouter>);
    const panel = screen.getByTestId('help-contacts');
    for (const c of CONTACT_LIST) {
      expect(within(panel).getByRole('link', { name: c.link.label })).toHaveAttribute('href', c.link.href);
    }
    expect(panel).toHaveTextContent(CONTACTS.address);
    expect(within(panel).getByRole('link', { name: 'Report a problem' })).toHaveAttribute('href', '/support');
  });

  it('opens WhatsApp in a new tab but keeps phone and email links in place', () => {
    render(<ContactList />);
    expect(screen.getByRole('link', { name: CONTACTS.whatsapp.label })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: CONTACTS.claimsPhone.label })).not.toHaveAttribute('target');
  });

  it('the strip renders on its own without a router', () => {
    render(<FormHelpStrip />);
    expect(screen.getByTestId('form-help-strip')).toBeInTheDocument();
  });
});
