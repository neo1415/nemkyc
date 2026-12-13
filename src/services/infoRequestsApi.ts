import { API_BASE_URL } from '@/config/constants';
import { getCSRFToken } from '@/utils/csrfToken';
import { auth } from '@/firebase/config';
import type { Field } from '@/formEngine';

/**
 * "Request more information" (backend: apps/backend/src/routes/infoRequests.cjs).
 * Staff ask the person who sent a submission to correct or complete some answers; the person
 * answers by the emailed link (no sign-in) or from their dashboard.
 */

export type InfoRequestState = 'waiting' | 'expired' | 'answered' | 'cancelled';
export type CustomType = 'text' | 'longtext' | 'date' | 'number' | 'file';

export interface RequestableField { key: string; label: string; type: string; section: string; answered: boolean }
export interface CustomRequest { label: string; type: CustomType; required: boolean }

export interface InfoRequestPerson { uid: string | null; name: string | null; email?: string | null; role?: string | null }
export interface InfoRequestFile { fileId: string; name: string; size: number; type: string }
export interface InfoRequestAnswer {
  key: string;
  label: string;
  kind: 'field' | 'custom';
  type: string;
  /** The value before the person answered (file questions: the old file names). */
  before: unknown;
  after: unknown;
  changed: boolean;
  files: InfoRequestFile[];
  beforeIsFile?: boolean;
}
export interface InfoRequest {
  id: string;
  state: InfoRequestState;
  formTitle: string;
  reference: string | null;
  recipientEmail: string;
  message: string;
  items: { key: string; label: string; kind: 'field' | 'custom'; type: string; required: boolean; section: string; customType?: CustomType }[];
  createdAt: number;
  createdBy: InfoRequestPerson | null;
  expiresAt: number;
  emailSent: boolean | null;
  reminders: { at: number; byName: string; emailSent?: boolean }[];
  answeredAt: number | null;
  answers: InfoRequestAnswer[];
  cancelledAt: number | null;
  cancelledBy: InfoRequestPerson | null;
  cancelReason: string | null;
}

export interface FieldsResponse {
  formTitle: string;
  fields: RequestableField[];
  customTypes: { value: CustomType; label: string }[];
  recipientEmail: string | null;
  expiryDays: number;
  requests: InfoRequest[];
}

/** What the response page gets: only the message and the asked-for questions. */
export interface PublicInfoRequest {
  formTitle: string;
  reference: string | null;
  message: string;
  expiresAt: number;
  state: InfoRequestState;
  items: { key: string; label: string; kind: 'field' | 'custom'; type: string; required: boolean; field: Field; current: unknown }[];
}

export class InfoRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason?: string,
    readonly errors: { key: string | null; message: string }[] = [],
  ) {
    super(message);
    this.name = 'InfoRequestError';
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, signedIn = true): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (signedIn) {
    const user = auth.currentUser;
    if (!user) throw new InfoRequestError('Please sign in again.', 401);
    headers.Authorization = `Bearer ${await user.getIdToken()}`;
  }
  if (method !== 'GET' && signedIn) headers['CSRF-Token'] = await getCSRFToken().catch(() => '');
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    credentials: signedIn ? 'include' : 'omit',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new InfoRequestError(data.error || data.message || 'The request failed. Please try again.', res.status, data.reason, data.errors ?? []);
  return data as T;
}

async function sendFile<T>(path: string, item: string, file: File, signedIn: boolean): Promise<T> {
  const body = new FormData();
  body.append('item', item);
  body.append('file', file, file.name);
  const headers: Record<string, string> = {};
  if (signedIn) {
    const user = auth.currentUser;
    if (!user) throw new InfoRequestError('Please sign in again.', 401);
    headers.Authorization = `Bearer ${await user.getIdToken()}`;
  }
  const res = await fetch(`${API_BASE_URL}${path}`, { method: 'POST', credentials: signedIn ? 'include' : 'omit', headers, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new InfoRequestError(data.error || data.message || 'The file was not uploaded.', res.status, data.reason);
  return data as T;
}

const enc = encodeURIComponent;

async function download(path: string, fallbackName: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new InfoRequestError('Please sign in again.', 401);
  const res = await fetch(`${API_BASE_URL}${path}`, { headers: { Authorization: `Bearer ${await user.getIdToken()}` }, credentials: 'include' });
  if (!res.ok) throw new InfoRequestError('The file did not download.', res.status);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Where the person answers: by token (public) or by request id (signed-in owner). */
export type ResponseTarget = { token: string } | { requestId: string };
const targetPath = (t: ResponseTarget) => ('token' in t ? `/api/public/info-requests/${enc(t.token)}` : `/api/my-info-requests/${enc(t.requestId)}`);
const signedInFor = (t: ResponseTarget) => !('token' in t);

export const infoRequestsApi = {
  fields: (collection: string, id: string) => call<FieldsResponse>('GET', `/api/info-requests/${enc(collection)}/${enc(id)}/fields`),
  create: (collection: string, id: string, body: { fields: string[]; custom: CustomRequest[]; message: string }) =>
    call<{ success: true; emailSent: boolean; request: InfoRequest; requests: InfoRequest[] }>('POST', `/api/info-requests/${enc(collection)}/${enc(id)}`, body),
  markSeen: (collection: string, id: string) => call<{ success: true }>('POST', `/api/info-requests/${enc(collection)}/${enc(id)}/seen`, {}),
  cancel: (requestId: string, reason?: string) =>
    call<{ success: true; requests: InfoRequest[] }>('POST', `/api/info-requests/item/${enc(requestId)}/cancel`, reason ? { reason } : {}),
  remind: (requestId: string) => call<{ success: true; emailSent: boolean; requests: InfoRequest[] }>('POST', `/api/info-requests/item/${enc(requestId)}/remind`, {}),
  downloadFile: (requestId: string, file: InfoRequestFile) => download(`/api/info-requests/item/${enc(requestId)}/files/${enc(file.fileId)}`, file.name),
  downloadPrevious: (requestId: string, key: string, index: number, name: string) =>
    download(`/api/info-requests/item/${enc(requestId)}/previous/${enc(key)}?index=${index}`, name),

  mine: () => call<{ requests: { id: string; formTitle: string; reference: string | null; createdAt: number; expiresAt: number; itemCount: number }[] }>('GET', '/api/my-info-requests'),
  open: (t: ResponseTarget) => call<PublicInfoRequest>('GET', targetPath(t), undefined, signedInFor(t)),
  upload: (t: ResponseTarget, item: string, file: File) => sendFile<InfoRequestFile>(`${targetPath(t)}/files`, item, file, signedInFor(t)),
  answer: (t: ResponseTarget, answers: Record<string, unknown>) =>
    call<{ success: true }>('POST', targetPath(t), { answers }, signedInFor(t)),
};
