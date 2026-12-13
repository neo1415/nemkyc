/**
 * Support tickets: the words and checks the report form, the customer's ticket page and the staff
 * screens share. Pure, so it is unit-tested. Backend rules: apps/backend/server-utils/supportTickets.cjs.
 */

export type TicketStatus = 'open' | 'in_progress' | 'resolved';
export type TicketTone = 'waiting' | 'neutral' | 'good';

export interface TicketMessage {
  kind: 'customer' | 'staff' | 'status';
  author: string;
  text: string;
  status?: TicketStatus;
  at: string | null;
}

export const TICKET_STATUSES: readonly TicketStatus[] = ['open', 'in_progress', 'resolved'];
export const STATUS_LABELS: Record<TicketStatus, string> = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
export const STATUS_TONES: Record<TicketStatus, TicketTone> = { open: 'waiting', in_progress: 'neutral', resolved: 'good' };
export const TONE_CLASSES: Record<TicketTone, string> = {
  waiting: 'bg-amber-50 text-amber-800',
  neutral: 'bg-[#f3efed] text-[#5b5150]',
  good: 'bg-emerald-50 text-emerald-800',
};

export const DESCRIPTION_MAX = 4000;
const DESCRIPTION_MIN = 10;
const EMAIL_PATTERN = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

/** The same checks the backend makes, so most mistakes are caught before anything is sent. */
export function validateReport(input: { description: string; email: string }): { description?: string; email?: string } {
  const errors: { description?: string; email?: string } = {};
  const description = input.description.trim();
  if (description.length < DESCRIPTION_MIN) errors.description = 'Tell us what went wrong, in a sentence or two.';
  else if (description.length > DESCRIPTION_MAX) errors.description = `Please keep this under ${DESCRIPTION_MAX.toLocaleString()} characters.`;
  if (!EMAIL_PATTERN.test(input.email.trim())) errors.email = 'Enter an email address we can reply to.';
  return errors;
}

/** Link to the report form that remembers which page the person was on. */
export function reportProblemPath(from?: string): string {
  const page = pageFromParam(from);
  return page ? `/support?from=${encodeURIComponent(page)}` : '/support';
}

/** The `from` query value, kept only when it is a path on this site (never a full address). */
export function pageFromParam(value: string | null | undefined): string {
  const page = (value ?? '').trim();
  if (!page.startsWith('/') || page.startsWith('//') || page.startsWith('/support')) return '';
  return page.slice(0, 200);
}

/** "2 open · 1 in progress", for the line above the staff list. */
export function ticketsSummary(counts: Partial<Record<TicketStatus, number>>): string {
  const open = counts.open ?? 0;
  const inProgress = counts.in_progress ?? 0;
  if (open + inProgress === 0) return (counts.resolved ?? 0) > 0 ? 'Nothing is waiting. Every ticket is resolved.' : '';
  return [open ? `${open} open` : null, inProgress ? `${inProgress} in progress` : null].filter(Boolean).join(' · ');
}

/** The line shown in a conversation when staff change the status. */
export function statusChangeText(status: TicketStatus | undefined): string {
  if (status === 'resolved') return 'Marked as resolved';
  if (status === 'in_progress') return 'Marked as in progress';
  return 'Reopened';
}

/** whenText for the middle of a sentence: "sent today 14:05". */
export const whenInSentence = (iso: string | null | undefined, now: Date = new Date()) => whenText(iso, now, true);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');

/**
 * "Today 14:05", "Yesterday 09:30", "3 Dec 14:05", or "3 Dec 2025" for another year.
 * `midSentence` gives "today 14:05", for use after a word such as "sent".
 */
export function whenText(iso: string | null | undefined, now: Date = new Date(), midSentence = false): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  const time = `${two(date.getHours())}:${two(date.getMinutes())}`;
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(date)) / 86_400_000);
  if (days === 0) return `${midSentence ? 'today' : 'Today'} ${time}`;
  if (days === 1) return `${midSentence ? 'yesterday' : 'Yesterday'} ${time}`;
  const dayMonth = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === now.getFullYear() ? `${dayMonth} ${time}` : `${dayMonth} ${date.getFullYear()}`;
}
