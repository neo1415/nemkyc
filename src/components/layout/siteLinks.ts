/** The sections of the landing page that the public navbar and the footer link to. */
export const SECTION_LINKS = [
  { label: 'Make a claim', to: '/#claims' },
  { label: 'Compliance forms', to: '/#compliance' },
  { label: 'Help', to: '/#help' },
] as const;

/** The "Report a problem" form (support tickets). */
export const REPORT_PROBLEM_LINK = { label: 'Report a problem', to: '/support' } as const;

/** Where a signed-in person's "My account" link goes. */
export function accountPath(isAdmin: boolean): string {
  return isAdmin ? '/admin' : '/dashboard';
}

/**
 * NEM's contact details: the one place the app keeps them. Every number and address here is
 * published on nem-insurance.com (checked 2026-12-13):
 * - claims hotline, front desk, support email, address and WhatsApp: the footer of every page,
 *   e.g. https://nem-insurance.com/contact and https://nem-insurance.com/make-a-claim
 * - claims email and the "NEM Support Center" line: https://nem-insurance.com/faq
 * NEM does not publish a separate compliance contact, so there is none here.
 * The backend keeps its own copy for emails: apps/backend/server-utils/nemContacts.cjs.
 */
export const CONTACTS = {
  claimsPhone: { label: '+234 811 793 5563', href: 'tel:+2348117935563' },
  claimsEmail: { label: 'claims@nem-insurance.com', href: 'mailto:claims@nem-insurance.com' },
  /** The "NEM Support Center" line (customer care), as printed on the FAQ page: +234 01-4489570. */
  supportPhone: { label: '01 448 9570', href: 'tel:+23414489570' },
  frontDeskPhone: { label: '0201 448 9560', href: 'tel:+2342014489560' },
  /** Customer care email (shown as "Email" in NEM's footer). */
  email: { label: 'nemsupport@nem-insurance.com', href: 'mailto:nemsupport@nem-insurance.com' },
  whatsapp: { label: '+234 807 126 5772', href: 'https://wa.me/2348071265772' },
  address: '199 Ikorodu Road, Obanikoro, Lagos',
} as const;

export type ContactLink = { label: string; href: string };

/** The full list, in the order people need it, for help panels and the footer. */
export const CONTACT_LIST: ReadonlyArray<{ id: string; title: string; link: ContactLink; external?: boolean }> = [
  { id: 'claims-phone', title: 'Claims hotline', link: CONTACTS.claimsPhone },
  { id: 'claims-email', title: 'Claims email', link: CONTACTS.claimsEmail },
  { id: 'support-phone', title: 'Customer care', link: CONTACTS.supportPhone },
  { id: 'email', title: 'Customer care email', link: CONTACTS.email },
  { id: 'front-desk', title: 'Head office', link: CONTACTS.frontDeskPhone },
  { id: 'whatsapp', title: 'WhatsApp', link: CONTACTS.whatsapp, external: true },
];

