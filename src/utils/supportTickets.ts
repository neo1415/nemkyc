/**
 * Support tickets: the words and checks the report form, the customer's ticket page and the staff
 * screens share. Pure, so it is unit-tested. Backend rules: apps/backend/server-utils/supportTickets.cjs.
 */

export type TicketStatus = 'open' | 'in_progress' | 'waiting' | 'resolved';
export type TicketCategory = 'technical' | 'inquiry' | 'submission' | 'account' | 'other';
export type TicketTone = 'waiting' | 'neutral' | 'good' | 'paused';

export interface TicketAttachment {
  id: string;
  name: string;
  contentType: string;
  size: number;
  from: 'customer' | 'staff';
  at: string | null;
  /** Signed link token; open it with attachmentUrl(). */
  token: string | null;
}

export interface TicketMessage {
  kind: 'customer' | 'staff' | 'status';
  author: string;
  text: string;
  status?: TicketStatus;
  at: string | null;
  attachments?: TicketAttachment[];
}

export type HistoryType = 'created' | 'status' | 'assigned' | 'unassigned' | 'staff_reply' | 'customer_reply';

export interface TicketHistoryEntry {
  type: HistoryType;
  at: string | null;
  by: string;
  byRole: 'customer' | 'guest' | 'staff' | 'system';
  from?: TicketStatus;
  to?: TicketStatus;
  assignee?: string | null;
  files?: number;
}

export const TICKET_STATUSES: readonly TicketStatus[] = ['open', 'in_progress', 'waiting', 'resolved'];
/** What staff call each status (the board's columns). */
export const STATUS_LABELS: Record<TicketStatus, string> = { open: 'New', in_progress: 'In progress', waiting: 'Waiting on customer', resolved: 'Resolved' };
/** What the customer sees. */
export const CUSTOMER_STATUS_LABELS: Record<TicketStatus, string> = { open: 'Open', in_progress: 'In progress', waiting: 'Waiting for your answer', resolved: 'Resolved' };
export const STATUS_TONES: Record<TicketStatus, TicketTone> = { open: 'waiting', in_progress: 'neutral', waiting: 'paused', resolved: 'good' };
export const TONE_CLASSES: Record<TicketTone, string> = {
  waiting: 'bg-warning-soft text-warning-strong',
  neutral: 'bg-muted text-muted-foreground',
  paused: 'bg-info-soft text-info',
  good: 'bg-success-soft text-success',
};

export const TICKET_CATEGORIES: readonly TicketCategory[] = ['technical', 'inquiry', 'submission', 'account', 'other'];
export const CATEGORY_LABELS: Record<TicketCategory, string> = {
  technical: 'Technical problem',
  inquiry: 'Inquiry',
  submission: 'Problem with a submission',
  account: 'Account / sign-in',
  other: 'Other',
};
/** One line under each choice on the form, so people pick the right one. */
export const CATEGORY_HINTS: Record<TicketCategory, string> = {
  technical: 'Something on the website does not work, for example a form will not send.',
  inquiry: 'A question for us.',
  submission: 'A claim or form you already sent.',
  account: 'Signing in, your password or your account details.',
  other: 'Anything else.',
};
export const isTicketCategory = (value: unknown): value is TicketCategory => TICKET_CATEGORIES.includes(value as TicketCategory);

// ---------- attachments ----------

export const ATTACHMENT_MAX_FILES = 5;
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'] as const;
export const ATTACHMENT_ACCEPT = '.jpg,.jpeg,.png,.gif,.webp,.pdf,image/jpeg,image/png,image/gif,image/webp,application/pdf';
export const ATTACHMENT_HINT = 'Up to 5 screenshots or PDFs, 10 MB each.';

/**
 * First checks on files picked in the browser (the server checks the bytes again). Returns the
 * files to keep and one message about any that were left out.
 */
export function pickAttachments(current: File[], added: File[]): { files: File[]; error: string } {
  const files = [...current];
  const problems: string[] = [];
  for (const file of added) {
    const typeOk = (ATTACHMENT_TYPES as readonly string[]).includes(file.type) || /\.(jpe?g|png|gif|webp|pdf)$/i.test(file.name);
    if (!typeOk) problems.push(`${file.name} is not a screenshot or PDF.`);
    else if (file.size > ATTACHMENT_MAX_BYTES) problems.push(`${file.name} is larger than 10 MB.`);
    else if (file.size === 0) problems.push(`${file.name} is empty.`);
    else if (files.length >= ATTACHMENT_MAX_FILES) { problems.push(`You can attach up to ${ATTACHMENT_MAX_FILES} files.`); break; }
    else files.push(file);
  }
  return { files, error: problems.join(' ') };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DESCRIPTION_MAX = 4000;
const DESCRIPTION_MIN = 10;
const EMAIL_PATTERN = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

/** The same checks the backend makes, so most mistakes are caught before anything is sent. */
export type ReportErrors = { category?: string; description?: string; email?: string; files?: string };

export function validateReport(input: { description: string; email: string; category?: string }): ReportErrors {
  const errors: ReportErrors = {};
  if (input.category !== undefined && !isTicketCategory(input.category)) errors.category = 'Choose what your message is about.';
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

/** "2 new · 1 in progress · 1 waiting on customer", for the line above the staff list. */
export function ticketsSummary(counts: Partial<Record<TicketStatus, number>>): string {
  const open = counts.open ?? 0;
  const inProgress = counts.in_progress ?? 0;
  const waiting = counts.waiting ?? 0;
  if (open + inProgress + waiting === 0) return (counts.resolved ?? 0) > 0 ? 'Nothing is waiting. Every ticket is resolved.' : '';
  return [open ? `${open} new` : null, inProgress ? `${inProgress} in progress` : null, waiting ? `${waiting} waiting on customer` : null]
    .filter(Boolean).join(' · ');
}

/** The line shown in a conversation when staff change the status. */
export function statusChangeText(status: TicketStatus | undefined): string {
  if (status === 'resolved') return 'Marked as resolved';
  if (status === 'in_progress') return 'Marked as in progress';
  if (status === 'waiting') return 'Waiting for an answer from the customer';
  return 'Reopened';
}

/** One line of a ticket's history, e.g. "Ifeoma Chukwu moved it from New to In progress". */
export function historyText(entry: TicketHistoryEntry): string {
  const who = entry.by || 'Someone';
  const files = entry.files ? ` with ${entry.files} file${entry.files === 1 ? '' : 's'}` : '';
  switch (entry.type) {
    case 'created': return `${who} reported the problem${files}${entry.byRole === 'guest' ? ' (not signed in)' : ''}`;
    case 'customer_reply': return `${who} replied${files}`;
    case 'staff_reply': return `${who} replied to the customer${files}`;
    case 'assigned': return `${who} assigned it to ${entry.assignee || 'a member of staff'}`;
    case 'unassigned': return `${who} removed the assignment`;
    case 'status':
      if (entry.to === 'resolved') return `${who} resolved it`;
      return entry.from
        ? `${who} moved it from ${STATUS_LABELS[entry.from] ?? entry.from} to ${STATUS_LABELS[entry.to ?? 'open'] ?? entry.to}`
        : `${who} moved it to ${STATUS_LABELS[entry.to ?? 'open'] ?? entry.to}`;
    default: return who;
  }
}

// ---------- the staff list and board ----------

export interface TicketFilters {
  category: TicketCategory | 'all';
  status: TicketStatus | 'all' | 'unresolved';
  search: string;
  /** yyyy-mm-dd, inclusive, in the viewer's time zone; '' for no limit. */
  from: string;
  to: string;
}

export const EMPTY_FILTERS: TicketFilters = { category: 'all', status: 'all', search: '', from: '', to: '' };

interface FilterableTicket {
  ref: string;
  status: TicketStatus;
  category: TicketCategory;
  name: string;
  email: string;
  summary: string;
  description?: string;
  createdAt: string | null;
}

const dayStart = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d).getTime() : NaN;
};

/** The tickets that match every filter. Search looks in the reference, name, email and the text. */
export function filterTickets<T extends FilterableTicket>(tickets: readonly T[], filters: TicketFilters, { ignoreStatus = false } = {}): T[] {
  const words = filters.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const from = filters.from ? dayStart(filters.from) : NaN;
  const to = filters.to ? dayStart(filters.to) + 86_400_000 : NaN;
  return tickets.filter((t) => {
    if (filters.category !== 'all' && t.category !== filters.category) return false;
    if (!ignoreStatus) {
      if (filters.status === 'unresolved' && t.status === 'resolved') return false;
      if (filters.status !== 'all' && filters.status !== 'unresolved' && t.status !== filters.status) return false;
    }
    const created = t.createdAt ? new Date(t.createdAt).getTime() : NaN;
    if (!Number.isNaN(from) && !(created >= from)) return false;
    if (!Number.isNaN(to) && !(created < to)) return false;
    if (words.length) {
      const haystack = `${t.ref} ${t.name} ${t.email} ${t.summary} ${t.description ?? ''}`.toLowerCase();
      if (!words.every((w) => haystack.includes(w))) return false;
    }
    return true;
  });
}

export type SupportView = 'list' | 'board';
const viewKey = (uid: string) => `nem.support.view.${uid || 'staff'}`;

/** The view this member of staff chose last time (stored in this browser only). */
export function loadSupportView(uid: string): SupportView {
  try {
    return window.localStorage.getItem(viewKey(uid)) === 'board' ? 'board' : 'list';
  } catch {
    return 'list';
  }
}

export function saveSupportView(uid: string, view: SupportView): void {
  try {
    window.localStorage.setItem(viewKey(uid), view);
  } catch {
    // Private windows can refuse storage; the view then simply is not remembered.
  }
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
