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

/** Real NEM contact details, as published on nem-insurance.com (checked 2026-12-12). */
export const CONTACTS = {
  claimsPhone: { label: '+234 811 793 5563', href: 'tel:+2348117935563' },
  frontDeskPhone: { label: '0201 448 9560', href: 'tel:+2342014489560' },
  email: { label: 'nemsupport@nem-insurance.com', href: 'mailto:nemsupport@nem-insurance.com' },
  address: '199 Ikorodu Road, Obanikoro, Lagos',
} as const;
