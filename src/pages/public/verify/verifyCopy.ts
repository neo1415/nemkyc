/** Pure helpers and wording for the customer identity link page (/verify/:token). Unit-tested. */

export type CheckType = 'NIN' | 'CAC';

export const CAC_DOCUMENTS = [
  { key: 'certificate_of_incorporation', label: 'Certificate of incorporation' },
  { key: 'particulars_of_directors', label: 'Particulars of directors' },
  { key: 'share_allotment', label: 'Share allotment (status update)' },
] as const;

export type CacDocumentKey = (typeof CAC_DOCUMENTS)[number]['key'];

/** Keeps what a customer may type: 11 digits for a NIN; letters and digits for an RC number. */
export function cleanNumber(type: CheckType, value: string): string {
  return type === 'NIN'
    ? value.replace(/\D/g, '').slice(0, 11)
    : value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 15);
}

/** Error to show for the number box, or null when it is fine to send. */
export function numberProblem(type: CheckType, value: string): string | null {
  if (type === 'NIN') {
    if (!value) return 'Enter your 11-digit NIN.';
    if (value.length !== 11) return `Your NIN has 11 digits. You have entered ${value.length}.`;
    return null;
  }
  if (!value) return "Enter your company's RC number.";
  if (!/\d/.test(value)) return 'An RC number contains digits, for example RC1234567.';
  return null;
}

export function triesLeftText(n: number): string {
  if (n <= 0) return 'You have no tries left.';
  return `You have ${n} ${n === 1 ? 'try' : 'tries'} left.`;
}

export function pageTitle(type: CheckType): string {
  return type === 'NIN' ? 'Confirm your NIN' : "Confirm your company's details";
}

export function greeting(type: CheckType, name: string | null | undefined): string {
  if (type === 'CAC') return name ? `This is for ${name}.` : 'This is for your company.';
  return name ? `Hello ${name}.` : 'Hello.';
}

export function policyLine(policyEnding: string | null | undefined): string {
  return policyEnding
    ? `NEM Insurance needs to confirm this for your policy ending ${policyEnding}.`
    : 'NEM Insurance needs to confirm this for your policy.';
}
