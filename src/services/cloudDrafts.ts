/**
 * Unfinished forms of signed-in customers, kept in their account as well as on the device, so the
 * customer can carry on from another phone or computer.
 *
 * - The account copy is saved and read only through the backend (/api/drafts,
 *   apps/backend/src/routes/drafts.cjs), which encrypts the answers with a server key the browser
 *   never holds and checks the owner from the verified sign-in. Firestore rules deny the browser.
 * - Files are never sent: the values are what encodeDraftValues keeps (typed answers and links to
 *   files already uploaded).
 * - Writes are spaced out: at most one per form every CLOUD_SAVE_DELAY_MS, plus one when the page
 *   is hidden, so typing does not send a write per key press.
 * - Reading picks the newer of the device copy and the account copy, so nothing typed is lost when
 *   one of them is behind.
 * - The account copy is deleted 30 days after the last save (the backend's RETENTION_DRAFT_DAYS).
 *
 * Auth is loaded on first use so this file adds nothing to the first page.
 */

export const CLOUD_SAVE_DELAY_MS = 4000;
/** How long to wait for the cloud copy before using the device copy alone. */
export const CLOUD_READ_TIMEOUT_MS = 4000;
/** The backend keeps up to 500 000 characters of answers. */
export const CLOUD_VALUES_MAX = 500_000;
/** How long the account copy is kept after the last save, unless the backend says otherwise. */
export const CLOUD_DRAFT_KEEP_DAYS = 30;
/** Browsers send a request while the page closes only when it is under 64 kB. */
const KEEPALIVE_MAX = 60_000;

const DRAFT_KEY = /^[A-Za-z0-9-]{1,60}$/;
// One path on this site: no "//host" (a link to another site).
const PATH = /^\/[A-Za-z0-9_-][A-Za-z0-9/_-]{0,99}$/;

/** What the form page knows about the draft besides its values. */
export interface DraftMeta {
  title: string;
  path: string;
  /** 1-based step the customer was on, and how many there are (0 when unknown). */
  step: number;
  steps: number;
  /** The signed-in user the device copy was saved for (never for a guest). */
  ownerUid?: string;
}

/** The draft as useFormDraft stores it on the device (see utils/formDraft.ts). */
export interface StoredDraft {
  version: 2;
  savedAt: number;
  hadFiles: boolean;
  values: Record<string, unknown>;
  meta?: DraftMeta;
}

/** One row of the dashboard list. */
export interface CloudDraftSummary {
  draftKey: string;
  title: string;
  path: string;
  savedAt: number;
  step: number;
  steps: number;
  hadFiles: boolean;
}

export const cloudDraftId = (uid: string, draftKey: string) => `${uid}__${draftKey}`;

const clampInt = (value: unknown, max = 100) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(max, Math.round(value))) : 0;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** "motorClaim" -> "Motor claim", for drafts saved without a page title. */
export const titleFromDraftKey = (draftKey: string) => {
  const words = draftKey.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Unfinished form';
};

/** What PUT /api/drafts/:draftKey is sent, or null when the draft cannot be kept in the account. */
export function toDraftRequest(draftKey: string, stored: StoredDraft): Record<string, unknown> | null {
  if (!DRAFT_KEY.test(draftKey) || !stored || stored.version !== 2) return null;
  const path = stored.meta?.path ?? '';
  if (!PATH.test(path)) return null;
  const values = stored.values ?? {};
  if (JSON.stringify(values).length > CLOUD_VALUES_MAX) return null;
  const title = (stored.meta?.title || titleFromDraftKey(draftKey)).replace(/\s+/g, ' ').trim().slice(0, 120);
  return {
    version: 2,
    savedAt: Math.round(stored.savedAt),
    hadFiles: stored.hadFiles === true,
    values,
    meta: { title, path, step: clampInt(stored.meta?.step), steps: clampInt(stored.meta?.steps) },
  };
}

/** The draft GET /api/drafts/:draftKey returned, in the shape the device copy has, or null. */
export function fromDraftResponse(data: unknown): StoredDraft | null {
  if (!isRecord(data) || data.version !== 2 || typeof data.savedAt !== 'number' || !isRecord(data.values)) return null;
  const meta = isRecord(data.meta) ? data.meta : {};
  return {
    version: 2,
    savedAt: data.savedAt,
    hadFiles: data.hadFiles === true,
    values: data.values,
    meta: {
      title: typeof meta.title === 'string' ? meta.title : '',
      path: typeof meta.path === 'string' ? meta.path : '',
      step: clampInt(meta.step),
      steps: clampInt(meta.steps),
      ownerUid: typeof meta.ownerUid === 'string' ? meta.ownerUid : undefined,
    },
  };
}

/** One dashboard row from GET /api/drafts, or null when malformed. */
export function toDraftSummary(row: unknown): CloudDraftSummary | null {
  if (!isRecord(row) || typeof row.draftKey !== 'string' || !DRAFT_KEY.test(row.draftKey) || typeof row.savedAt !== 'number') return null;
  return {
    draftKey: row.draftKey,
    title: typeof row.title === 'string' && row.title ? row.title : titleFromDraftKey(row.draftKey),
    path: typeof row.path === 'string' && PATH.test(row.path) ? row.path : '/dashboard',
    savedAt: row.savedAt,
    step: clampInt(row.step),
    steps: clampInt(row.steps),
    hadFiles: row.hadFiles === true,
  };
}

const savedAtOf = (draft: unknown): number => {
  const savedAt = (draft as { savedAt?: unknown } | null)?.savedAt;
  return typeof savedAt === 'number' ? savedAt : 0;
};

/**
 * Which copy to open: the newer one. A device copy saved for another signed-in user is never
 * used for this one (two people sharing a computer).
 */
export function pickNewerDraft(local: unknown, cloud: StoredDraft | null, uid: string): { draft: unknown; source: 'local' | 'cloud' | null } {
  const localOwner = (local as StoredDraft | null)?.meta?.ownerUid;
  const usableLocal = local && (!localOwner || localOwner === uid) ? local : null;
  if (!usableLocal && !cloud) return { draft: null, source: null };
  if (!cloud) return { draft: usableLocal, source: 'local' };
  if (!usableLocal) return { draft: cloud, source: 'cloud' };
  return savedAtOf(usableLocal) > cloud.savedAt ? { draft: usableLocal, source: 'local' } : { draft: cloud, source: 'cloud' };
}

/* ---------- The backend ---------- */

const currentUser = async () => {
  const { auth } = await import('../firebase/app');
  const user = auth.currentUser;
  return user && !user.isAnonymous ? user : null;
};

const currentUid = async (): Promise<string | null> => (await currentUser())?.uid ?? null;

/** Thrown for a refused or failed call; the device copy is always kept. */
export class CloudDraftError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'CloudDraftError';
    this.status = status;
  }
}

/** One call to /api/drafts as the signed-in user (ID token, plus the CSRF token for changes). */
async function draftsApi<T>(method: 'GET' | 'PUT' | 'DELETE', path: string, options: { body?: unknown; uid?: string } = {}): Promise<T> {
  const user = await currentUser();
  // A save waiting for one account is never sent as another (two people sharing a computer).
  if (!user || (options.uid && user.uid !== options.uid)) throw new CloudDraftError('Not signed in to this account.', 401);
  const [{ API_BASE_URL }, { getCSRFToken }] = await Promise.all([import('../config/constants'), import('../utils/csrfToken')]);
  const token = await user.getIdToken();
  const csrfToken = method === 'GET' ? '' : await getCSRFToken().catch(() => '');
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  const response = await fetch(`${API_BASE_URL}/api/drafts${path}`, {
    method,
    credentials: 'include',
    // Lets a save finish while the page closes (only allowed for small bodies).
    keepalive: method !== 'GET' && (body?.length ?? 0) < KEEPALIVE_MAX,
    headers: {
      Authorization: `Bearer ${token}`,
      // The backend wants a JSON content type on every change, a DELETE included.
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
      ...(csrfToken ? { 'CSRF-Token': csrfToken } : {}),
    },
    body,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new CloudDraftError((isRecord(data) && typeof data.error === 'string' && data.error) || 'The account copy could not be reached.', response.status);
  return data as T;
}

async function writeCloudDraft(uid: string, draftKey: string, stored: StoredDraft): Promise<boolean> {
  const body = toDraftRequest(draftKey, stored);
  if (!body) return false;
  await draftsApi('PUT', `/${draftKey}`, { body, uid });
  return true;
}

/** The account copy of a draft (answers decrypted by the backend for its owner), or null. */
export async function readCloudDraft(draftKey: string): Promise<StoredDraft | null> {
  if (!DRAFT_KEY.test(draftKey)) return null;
  const data = await draftsApi<{ draft?: unknown }>('GET', `/${draftKey}`);
  return fromDraftResponse(data?.draft);
}

export async function deleteCloudDraft(draftKey: string, uid?: string): Promise<void> {
  if (!DRAFT_KEY.test(draftKey)) return;
  await draftsApi('DELETE', `/${draftKey}`, { uid });
}

/** The signed-in customer's drafts, newest first, and how many days they are kept. Never answers. */
export async function listCloudDrafts(): Promise<{ drafts: CloudDraftSummary[]; keptForDays: number }> {
  const data = await draftsApi<{ drafts?: unknown; keptForDays?: unknown }>('GET', '');
  const rows = Array.isArray(data?.drafts) ? data.drafts : [];
  const drafts = rows.map(toDraftSummary).filter((row): row is CloudDraftSummary => row !== null)
    .sort((a, b) => b.savedAt - a.savedAt);
  const days = typeof data?.keptForDays === 'number' && data.keptForDays >= 1 ? Math.round(data.keptForDays) : CLOUD_DRAFT_KEEP_DAYS;
  return { drafts, keptForDays: days };
}

/* ---------- Spaced-out saving ---------- */

interface Queued { uid: string; draftKey: string; stored: StoredDraft; timer: ReturnType<typeof setTimeout> | null }
const queued = new Map<string, Queued>();
/** Saves on their way to the backend, so a delete is sent only after them (it must arrive last). */
const sending = new Map<string, Promise<void>>();

const sendQueued = async (key: string) => {
  const item = queued.get(key);
  if (!item) return;
  queued.delete(key);
  if (item.timer) clearTimeout(item.timer);
  const write = (async () => {
    try {
      await sending.get(key);
      await writeCloudDraft(item.uid, item.draftKey, item.stored);
    } catch (error) {
      // The device copy is still there; the next change tries again.
      console.warn('Could not save the draft to your account', error);
    }
  })();
  sending.set(key, write);
  await write;
  if (sending.get(key) === write) sending.delete(key);
};

/** Saves the draft to the signed-in user's account soon. Does nothing for guests. */
export async function queueCloudDraftSave(draftKey: string, stored: StoredDraft): Promise<void> {
  const uid = await currentUid();
  if (!uid) return;
  const key = cloudDraftId(uid, draftKey);
  const existing = queued.get(key);
  if (existing) {
    existing.stored = stored;
    return;
  }
  const item: Queued = { uid, draftKey, stored, timer: null };
  item.timer = setTimeout(() => { void sendQueued(key); }, CLOUD_SAVE_DELAY_MS);
  queued.set(key, item);
}

/** Sends every waiting save now (the page is being hidden or closed). */
export function flushCloudDraftSaves(): Promise<void> {
  return Promise.all([...queued.keys()].map(sendQueued)).then(() => undefined);
}

/** Removes the draft from the signed-in user's account, and any save still waiting. */
export async function removeCloudDraft(draftKey: string): Promise<void> {
  const uid = await currentUid();
  if (!uid) return;
  const key = cloudDraftId(uid, draftKey);
  const item = queued.get(key);
  if (item?.timer) clearTimeout(item.timer);
  queued.delete(key);
  try {
    await sending.get(key);
    await deleteCloudDraft(draftKey, uid);
  } catch (error) {
    console.warn('Could not remove the draft from your account', error);
  }
}

const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T | null> =>
  new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(value => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(null); });
  });

/**
 * The draft to offer: for a signed-in user the newer of the device copy and the account copy
 * (a newer device copy is sent to the account), for a guest the device copy.
 */
export async function resolveDraft(draftKey: string, local: unknown): Promise<unknown> {
  const uid = await currentUid();
  if (!uid) return local;
  // A save still waiting is newer than what the account has.
  const waiting = queued.get(cloudDraftId(uid, draftKey));
  const cloud = waiting ? waiting.stored : await withTimeout(readCloudDraft(draftKey), CLOUD_READ_TIMEOUT_MS);
  const { draft, source } = pickNewerDraft(local, cloud, uid);
  const localDraft = local as StoredDraft | null;
  if (source === 'local' && localDraft?.version === 2 && localDraft.meta?.ownerUid === uid && savedAtOf(localDraft) > savedAtOf(cloud)) {
    void queueCloudDraftSave(draftKey, localDraft);
  }
  return draft;
}

/** True when this browser has a signed-in, non-guest user (drafts are then kept in the account). */
export async function hasCloudAccount(): Promise<boolean> {
  return (await currentUid()) !== null;
}

if (typeof window !== 'undefined') {
  const flush = () => { void flushCloudDraftSaves(); };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
}
