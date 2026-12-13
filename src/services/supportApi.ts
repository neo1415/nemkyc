import { API_BASE_URL } from '@/config/constants';
import { auth } from '@/firebase/app';
import { getGuestSessionHeaders } from '@/utils/guestSession';
import type {
  ReportErrors, TicketCategory, TicketHistoryEntry, TicketMessage, TicketStatus,
} from '@/utils/supportTickets';

/** Backend contract: apps/backend/src/routes/support.cjs */

export interface Ticket {
  ref: string;
  status: TicketStatus;
  category: TicketCategory;
  /** First line of the problem. */
  summary: string;
  page: string;
  createdAt: string | null;
  updatedAt: string | null;
  /** The report first, then replies and status changes. The staff list leaves this out. */
  messages?: TicketMessage[];
}

export interface StaffMember { uid: string; name: string }

export interface StaffTicket extends Ticket {
  email: string;
  name: string;
  hasAccount: boolean;
  waitingOn: 'staff' | 'customer' | null;
  assignee: StaffMember | null;
  attachmentCount: number;
  /** The full text, on the list only (for searching). */
  description?: string;
  /** Who did what and when, on the ticket page only. */
  history?: TicketHistoryEntry[];
}

export class SupportApiError extends Error {
  constructor(message: string, readonly status: number, readonly fields: ReportErrors = {}) {
    super(message);
    this.name = 'SupportApiError';
  }
}

type Body = Record<string, unknown> & { files?: File[] };

async function call<T>(method: 'GET' | 'POST', path: string, body?: Body, { guestAllowed = false } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const user = auth.currentUser;
  // A Bearer token, not the session cookie: the public report route ignores cookies on purpose.
  if (user) headers.Authorization = `Bearer ${await user.getIdToken()}`;
  else if (guestAllowed) Object.assign(headers, await getGuestSessionHeaders());
  else throw new SupportApiError('Please sign in again.', 401);

  let payload: BodyInit | undefined;
  const files = body?.files ?? [];
  if (body && files.length > 0) {
    // With files the browser sets the multipart Content-Type (and its boundary) itself.
    const form = new FormData();
    for (const [key, value] of Object.entries(body)) {
      if (key !== 'files' && value !== undefined && value !== null) form.append(key, String(value));
    }
    for (const file of files) form.append('files', file, file.name);
    payload = form;
  } else if (body) {
    const { files: _ignored, ...rest } = body;
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(rest);
  } else {
    headers['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { method, headers, body: payload });
  } catch {
    throw new SupportApiError('We could not reach NEM Forms. Check your connection and try again.', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new SupportApiError(data.message || data.error || 'Something went wrong. Please try again.', res.status, data.fields ?? {});
  }
  return data as T;
}

const id = encodeURIComponent;

/** Opens an attached file (a signed link; it works without signing in for a short while). */
export const attachmentUrl = (token: string) => `${API_BASE_URL}/api/public/support-attachments/${id(token)}`;

export interface ReportInput {
  category: TicketCategory;
  description: string;
  email: string;
  name?: string;
  page?: string;
  files?: File[];
}

export const supportApi = {
  /** Anyone, signed in or not. A signed-in person's email comes from their account. */
  report: (input: ReportInput) => call<{ ref: string }>('POST', '/api/public/support-tickets', { ...input }, { guestAllowed: true }),

  mine: () => call<{ tickets: Ticket[] }>('GET', '/api/support-tickets/mine'),
  myTicket: (ref: string) => call<{ ticket: Ticket }>('GET', `/api/support-tickets/mine/${id(ref)}`),
  answer: (ref: string, text: string, files: File[] = []) =>
    call<{ ticket: Ticket }>('POST', `/api/support-tickets/mine/${id(ref)}/messages`, { text, files }),

  /** Staff (admin and super admin). */
  list: (status?: TicketStatus) =>
    call<{ tickets: StaffTicket[]; counts: Record<TicketStatus, number> }>('GET', `/api/support-tickets${status ? `?status=${status}` : ''}`),
  summary: () => call<{ counts: Record<TicketStatus, number>; unresolved: number }>('GET', '/api/support-tickets/summary'),
  staffMembers: () => call<{ members: StaffMember[] }>('GET', '/api/support-tickets/staff-members'),
  get: (ref: string) => call<{ ticket: StaffTicket }>('GET', `/api/support-tickets/${id(ref)}`),
  reply: (ref: string, text: string, files: File[] = []) =>
    call<{ ticket: StaffTicket }>('POST', `/api/support-tickets/${id(ref)}/messages`, { text, files }),
  setStatus: (ref: string, status: TicketStatus) => call<{ ticket: StaffTicket }>('POST', `/api/support-tickets/${id(ref)}/status`, { status }),
  assign: (ref: string, uid: string | null) => call<{ ticket: StaffTicket }>('POST', `/api/support-tickets/${id(ref)}/assign`, { uid }),
};
