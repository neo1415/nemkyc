/**
 * Unfinished forms of signed-in customers, kept in Firestore (`form-drafts/<uid>__<draftKey>`) as
 * well as on the device, so the customer can carry on from another phone or computer.
 *
 * - Only the owner can read, write or delete their drafts (firestore.rules).
 * - Files are never sent: the values are what encodeDraftValues keeps (typed answers and links to
 *   files already uploaded), as JSON.
 * - Writes are spaced out: at most one per form every CLOUD_SAVE_DELAY_MS, plus one when the page
 *   is hidden, so typing does not send a write per key press.
 * - Reading picks the newer of the device copy and the cloud copy, so nothing typed is lost when
 *   one of them is behind.
 *
 * Firestore and Auth are loaded on first use so this file adds nothing to the first page.
 */

export const CLOUD_DRAFTS_COLLECTION = 'form-drafts';
/**
 * Account (cross-device) drafts stay off until they are stored encrypted by the server. While off,
 * drafts live only in the device's encrypted copy, as before. Turn on with VITE_CLOUD_DRAFTS=true.
 */
export const CLOUD_DRAFTS_ENABLED = String(import.meta.env.VITE_CLOUD_DRAFTS ?? '').toLowerCase() === 'true' || import.meta.env.MODE === 'test';
export const CLOUD_SAVE_DELAY_MS = 4000;
/** How long to wait for the cloud copy before using the device copy alone. */
export const CLOUD_READ_TIMEOUT_MS = 4000;
/** Firestore rules allow up to 500 000 characters of values. */
export const CLOUD_VALUES_MAX = 500_000;

const DRAFT_KEY = /^[A-Za-z0-9-]{1,60}$/;
const PATH = /^\/[A-Za-z0-9/_-]{1,100}$/;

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

/** "motorClaim" -> "Motor claim", for drafts saved without a page title. */
export const titleFromDraftKey = (draftKey: string) => {
  const words = draftKey.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Unfinished form';
};

/** The Firestore document for a draft, or null when it cannot be stored in the cloud. */
export function toCloudDocument(uid: string, draftKey: string, stored: StoredDraft): Record<string, unknown> | null {
  if (!uid || !DRAFT_KEY.test(draftKey)) return null;
  const path = stored.meta?.path ?? '';
  if (!PATH.test(path)) return null;
  const values = JSON.stringify(stored.values ?? {});
  if (values.length > CLOUD_VALUES_MAX) return null;
  const title = (stored.meta?.title || titleFromDraftKey(draftKey)).replace(/\s+/g, ' ').trim().slice(0, 120);
  return {
    ownerUid: uid,
    draftKey,
    title,
    path,
    savedAt: Math.round(stored.savedAt),
    step: clampInt(stored.meta?.step),
    steps: clampInt(stored.meta?.steps),
    hadFiles: stored.hadFiles === true,
    version: 2,
    values,
  };
}

/** The reverse of toCloudDocument: a draft in the shape the device copy has. */
export function fromCloudDocument(data: Record<string, unknown> | undefined | null): StoredDraft | null {
  if (!data || data.version !== 2 || typeof data.savedAt !== 'number' || typeof data.values !== 'string') return null;
  let values: unknown;
  try {
    values = JSON.parse(data.values);
  } catch {
    return null;
  }
  if (!values || typeof values !== 'object' || Array.isArray(values)) return null;
  return {
    version: 2,
    savedAt: data.savedAt,
    hadFiles: data.hadFiles === true,
    values: values as Record<string, unknown>,
    meta: {
      title: typeof data.title === 'string' ? data.title : '',
      path: typeof data.path === 'string' ? data.path : '',
      step: clampInt(data.step),
      steps: clampInt(data.steps),
      ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : undefined,
    },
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

/* ---------- Firestore ---------- */

const loadFirestore = () => Promise.all([import('firebase/firestore'), import('../firebase/config')]);

const currentUid = async (): Promise<string | null> => {
  const { auth } = await import('../firebase/app');
  const user = auth.currentUser;
  return user && !user.isAnonymous ? user.uid : null;
};

async function writeCloudDraft(uid: string, draftKey: string, stored: StoredDraft): Promise<boolean> {
  if (!CLOUD_DRAFTS_ENABLED) return false;
  const data = toCloudDocument(uid, draftKey, stored);
  if (!data) return false;
  const [{ doc, setDoc, serverTimestamp }, { db }] = await loadFirestore();
  await setDoc(doc(db, CLOUD_DRAFTS_COLLECTION, cloudDraftId(uid, draftKey)), { ...data, updatedAt: serverTimestamp() });
  return true;
}

export async function readCloudDraft(uid: string, draftKey: string): Promise<StoredDraft | null> {
  if (!CLOUD_DRAFTS_ENABLED || !DRAFT_KEY.test(draftKey)) return null;
  const [{ doc, getDoc }, { db }] = await loadFirestore();
  const snap = await getDoc(doc(db, CLOUD_DRAFTS_COLLECTION, cloudDraftId(uid, draftKey)));
  return snap.exists() ? fromCloudDocument(snap.data()) : null;
}

export async function deleteCloudDraft(uid: string, draftKey: string): Promise<void> {
  if (!CLOUD_DRAFTS_ENABLED || !DRAFT_KEY.test(draftKey)) return;
  const [{ doc, deleteDoc }, { db }] = await loadFirestore();
  await deleteDoc(doc(db, CLOUD_DRAFTS_COLLECTION, cloudDraftId(uid, draftKey)));
}

/** The signed-in customer's drafts, newest first. */
export async function listCloudDrafts(uid: string): Promise<CloudDraftSummary[]> {
  if (!CLOUD_DRAFTS_ENABLED) return [];
  const [{ collection, getDocs, query, where }, { db }] = await loadFirestore();
  const snap = await getDocs(query(collection(db, CLOUD_DRAFTS_COLLECTION), where('ownerUid', '==', uid)));
  const rows: CloudDraftSummary[] = [];
  snap.forEach(item => {
    const data = item.data() as Record<string, unknown>;
    if (typeof data.draftKey !== 'string' || typeof data.savedAt !== 'number') return;
    rows.push({
      draftKey: data.draftKey,
      title: typeof data.title === 'string' && data.title ? data.title : titleFromDraftKey(data.draftKey),
      path: typeof data.path === 'string' && PATH.test(data.path) ? data.path : '/dashboard',
      savedAt: data.savedAt,
      step: clampInt(data.step),
      steps: clampInt(data.steps),
      hadFiles: data.hadFiles === true,
    });
  });
  return rows.sort((a, b) => b.savedAt - a.savedAt);
}

/* ---------- Spaced-out saving ---------- */

interface Queued { uid: string; draftKey: string; stored: StoredDraft; timer: ReturnType<typeof setTimeout> | null }
const queued = new Map<string, Queued>();

const sendQueued = async (key: string) => {
  const item = queued.get(key);
  if (!item) return;
  queued.delete(key);
  if (item.timer) clearTimeout(item.timer);
  try {
    await writeCloudDraft(item.uid, item.draftKey, item.stored);
  } catch (error) {
    // The device copy is still there; the next change tries again.
    console.warn('Could not save the draft to your account', error);
  }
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
    await deleteCloudDraft(uid, draftKey);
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
  const cloud = waiting ? waiting.stored : await withTimeout(readCloudDraft(uid, draftKey), CLOUD_READ_TIMEOUT_MS);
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
