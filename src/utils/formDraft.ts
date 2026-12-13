/**
 * Saved drafts for the customer forms: what goes into a draft and how it comes back.
 *
 * A draft is kept in encrypted browser storage (see secureStorage.ts) as
 * `{ version: 2, savedAt, hadFiles, values }`. Dates are tagged so they come back as Date
 * objects; files cannot be kept, so they are left out and `hadFiles` says one was chosen.
 * Drafts written before version 2 were the plain form values; they still open.
 */

import { FORM_CONFIG } from '../config/constants';

/** Where a form's draft is kept in browser storage. */
export const formDraftStorageKey = (formType: string) => `formDraft_${formType}`;

/** Drafts are deleted this long after the last change. */
export const DRAFT_MAX_AGE_DAYS: number = FORM_CONFIG.DRAFT_EXPIRY_DAYS;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface FormDraft {
  /** When the draft was last saved (ms since 1970), or null for a draft saved before version 2. */
  savedAt: number | null;
  /** True when the customer had chosen at least one file; files are never saved. */
  hadFiles: boolean;
  /** The form values, ready to put back into the form. */
  values: Record<string, unknown>;
  /** The step (1 = first) the customer was on when it was saved, when known. */
  step?: number | null;
}

interface StoredDraftV2 {
  version: 2;
  savedAt: number;
  hadFiles: boolean;
  values: Record<string, unknown>;
}

const DATE_TAG = '__draftDate';

const isFile = (value: unknown) =>
  (typeof Blob !== 'undefined' && value instanceof Blob) ||
  (typeof FileList !== 'undefined' && value instanceof FileList);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/** Turns form values into JSON-safe values. Files are dropped and reported. */
export function encodeDraftValues(values: Record<string, unknown>): { values: Record<string, unknown>; hasFiles: boolean } {
  let hasFiles = false;

  const encode = (value: unknown): unknown => {
    if (value instanceof Date) {
      return { [DATE_TAG]: Number.isNaN(value.getTime()) ? null : value.toISOString() };
    }
    if (isFile(value)) {
      hasFiles = true;
      return undefined;
    }
    if (Array.isArray(value)) {
      return value.map(encode).filter((item, index) => item !== undefined || !isFile(value[index]));
    }
    if (isPlainObject(value)) {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        const encoded = encode(item);
        if (encoded !== undefined) out[key] = encoded;
      }
      return out;
    }
    if (typeof value === 'function' || typeof value === 'symbol') return undefined;
    return value;
  };

  return { values: (encode(values) as Record<string, unknown>) ?? {}, hasFiles };
}

/** The reverse of encodeDraftValues. */
export function decodeDraftValues(values: Record<string, unknown>): Record<string, unknown> {
  const decode = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(decode);
    if (isPlainObject(value)) {
      const keys = Object.keys(value);
      if (keys.length === 1 && keys[0] === DATE_TAG) {
        const iso = value[DATE_TAG];
        return typeof iso === 'string' ? new Date(iso) : new Date(Number.NaN);
      }
      return Object.fromEntries(keys.map(key => [key, decode(value[key])]));
    }
    return value;
  };
  return decode(values) as Record<string, unknown>;
}

export function buildStoredDraft(values: Record<string, unknown>, hadFiles: boolean, now = Date.now()): StoredDraftV2 {
  const encoded = encodeDraftValues(values);
  return { version: 2, savedAt: now, hadFiles: hadFiles || encoded.hasFiles, values: encoded.values };
}

/** Reads what storage returned. Null when there is nothing usable or the draft is too old. */
export function readStoredDraft(stored: unknown, now = Date.now()): FormDraft | null {
  if (!isPlainObject(stored)) return null;

  if (stored.version === 2 && isPlainObject(stored.values) && typeof stored.savedAt === 'number') {
    if (now - stored.savedAt > DRAFT_MAX_AGE_DAYS * DAY_MS) return null;
    const meta = isPlainObject(stored.meta) ? stored.meta : {};
    const step = typeof meta.step === 'number' && Number.isInteger(meta.step) && meta.step >= 1 ? meta.step : null;
    return { savedAt: stored.savedAt, hadFiles: stored.hadFiles === true, values: decodeDraftValues(stored.values), step };
  }

  // A draft from before version 2: the plain form values, dates already as strings.
  return { savedAt: null, hadFiles: false, values: stored };
}

/** True when two sets of form values are the same once saved (files ignored). */
export function sameDraftValues(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return JSON.stringify(encodeDraftValues(a).values) === JSON.stringify(encodeDraftValues(b).values);
}

/** "just now", "5 min ago", "at 14:05", or a date, for the quiet saved status. */
export function describeSavedAt(savedAt: number, now = Date.now()): string {
  const minutes = Math.floor((now - savedAt) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const saved = new Date(savedAt);
  const time = saved.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (saved.toDateString() === new Date(now).toDateString()) return `at ${time}`;
  return `on ${formatDraftDate(savedAt)}`;
}

/** "3 December 2026 at 14:05" for the banner. */
export function formatDraftDate(savedAt: number): string {
  const saved = new Date(savedAt);
  const day = saved.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const time = saved.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${day} at ${time}`;
}

/* Clearing a draft from outside the form page (a submission resumed after sign-in). */
type ClearedListener = (formType: string) => void;
const clearedListeners = new Set<ClearedListener>();

export function onFormDraftCleared(listener: ClearedListener): () => void {
  clearedListeners.add(listener);
  return () => { clearedListeners.delete(listener); };
}

export function notifyFormDraftCleared(formType: string): void {
  clearedListeners.forEach(listener => listener(formType));
}
