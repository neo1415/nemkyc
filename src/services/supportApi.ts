import { API_BASE_URL } from '@/config/constants';
import { auth } from '@/firebase/app';
import { getGuestSessionHeaders } from '@/utils/guestSession';
import type { TicketMessage, TicketStatus } from '@/utils/supportTickets';

/** Backend contract: apps/backend/src/routes/support.cjs */

export interface Ticket {
  ref: string;
  status: TicketStatus;
  /** First line of the problem. */
  summary: string;
  page: string;
  createdAt: string | null;
  updatedAt: string | null;
  /** The report first, then replies and status changes. The staff list leaves this out. */
  messages?: TicketMessage[];
}

export interface StaffTicket extends Ticket {
  email: string;
  name: string;
  hasAccount: boolean;
  waitingOn: 'staff' | 'customer' | null;
}

export class SupportApiError extends Error {
  constructor(message: string, readonly status: number, readonly fields: { description?: string; email?: string } = {}) {
    super(message);
    this.name = 'SupportApiError';
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, { guestAllowed = false } = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const user = auth.currentUser;
  // A Bearer token, not the session cookie: the public report route ignores cookies on purpose.
  if (user) headers.Authorization = `Bearer ${await user.getIdToken()}`;
  else if (guestAllowed) Object.assign(headers, await getGuestSessionHeaders());
  else throw new SupportApiError('Please sign in again.', 401);

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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

export const supportApi = {
  /** Anyone, signed in or not. A signed-in person's email comes from their account. */
  report: (input: { description: string; email: string; name?: string; page?: string }) =>
    call<{ ref: string }>('POST', '/api/public/support-tickets', input, { guestAllowed: true }),

  mine: () => call<{ tickets: Ticket[] }>('GET', '/api/support-tickets/mine'),
  myTicket: (ref: string) => call<{ ticket: Ticket }>('GET', `/api/support-tickets/mine/${id(ref)}`),
  answer: (ref: string, text: string) => call<{ ticket: Ticket }>('POST', `/api/support-tickets/mine/${id(ref)}/messages`, { text }),

  /** Staff (admin and super admin). */
  list: (status?: TicketStatus) =>
    call<{ tickets: StaffTicket[]; counts: Record<TicketStatus, number> }>('GET', `/api/support-tickets${status ? `?status=${status}` : ''}`),
  get: (ref: string) => call<{ ticket: StaffTicket }>('GET', `/api/support-tickets/${id(ref)}`),
  reply: (ref: string, text: string) => call<{ ticket: StaffTicket }>('POST', `/api/support-tickets/${id(ref)}/messages`, { text }),
  setStatus: (ref: string, status: TicketStatus) => call<{ ticket: StaffTicket }>('POST', `/api/support-tickets/${id(ref)}/status`, { status }),
};
