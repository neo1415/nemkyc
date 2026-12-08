import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  buildStoredDraft,
  encodeDraftValues,
  formDraftStorageKey,
  onFormDraftCleared,
  readStoredDraft,
  type FormDraft,
} from '../utils/formDraft';

/** At most one write to storage per second while the customer types. */
export const DRAFT_SAVE_INTERVAL_MS = 1000;

/**
 * - `checking`: a draft may exist and is being read; the form waits.
 * - `found`: a draft exists; the customer chooses Continue or Start again before anything is restored.
 * - `ready`: the form is in use and saves as the customer types.
 */
export type DraftPhase = 'checking' | 'found' | 'ready';

export interface FormDraftView {
  phase: DraftPhase;
  /** The draft waiting for a choice (phase `found`). */
  found: Pick<FormDraft, 'savedAt' | 'hadFiles'> | null;
  /** When this form was last saved on this device. */
  savedAt: number | null;
  saveFailed: boolean;
  continueDraft: () => void;
  startAgain: () => void;
  /** MultiStepForm calls this when a file is chosen, so the banner can say files must be added again. */
  noteFileChosen: () => void;
}

type Values = Record<string, unknown>;

const hasStoredDraft = (formType: string) => {
  try {
    return localStorage.getItem(formDraftStorageKey(formType)) !== null;
  } catch {
    return false;
  }
};

const encodedJson = (values: Values) => JSON.stringify(encodeDraftValues(values).values);

/* The page calls useFormDraft and renders MultiStepForm with the same formMethods; MultiStepForm
 * reads the draft state from here, so no form page has to pass it on. */
const views = new WeakMap<object, FormDraftView>();
const viewListeners = new Set<() => void>();
const viewKey = (formMethods: any): object | null => formMethods?.control ?? formMethods ?? null;
const publishView = (key: object, view: FormDraftView | null) => {
  if (view) views.set(key, view);
  else views.delete(key);
  viewListeners.forEach(listener => listener());
};
const subscribeViews = (listener: () => void) => {
  viewListeners.add(listener);
  return () => { viewListeners.delete(listener); };
};

/** The draft state of the form whose methods are given, or null when it has no saved draft support. */
export const useFormDraftView = (formMethods: any): FormDraftView | null => {
  const key = viewKey(formMethods);
  return useSyncExternalStore(subscribeViews, () => (key ? views.get(key) ?? null : null));
};

export const useFormDraft = (formType: string, formMethods: any) => {
  const { saveFormDraft, getFormDraft, clearFormDraft } = useAuth();

  const [phase, setPhaseState] = useState<DraftPhase>(() => (hasStoredDraft(formType) ? 'checking' : 'ready'));
  const [found, setFound] = useState<FormDraft | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  const phaseRef = useRef(phase);
  const foundRef = useRef<FormDraft | null>(null);
  const initialJson = useRef<string | null>(null);
  const pending = useRef<Values | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hadFiles = useRef(false);
  const restoring = useRef(false);
  // Bumped whenever the draft is cleared, so a save still being encrypted cannot bring it back.
  const generation = useRef(0);

  const setPhase = useCallback((next: DraftPhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const showFound = useCallback((draft: FormDraft | null) => {
    foundRef.current = draft;
    setFound(draft);
  }, []);

  if (initialJson.current === null) {
    initialJson.current = encodedJson(formMethods?.getValues?.() ?? {});
  }

  const cancelTimer = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };

  const flush = useCallback(async () => {
    cancelTimer();
    const data = pending.current;
    pending.current = null;
    if (!data || phaseRef.current !== 'ready') return;

    const stored = buildStoredDraft(data, hadFiles.current);
    if (!stored.hadFiles && JSON.stringify(stored.values) === initialJson.current) {
      // Nothing typed (or everything cleared): keep no draft.
      clearFormDraft(formType);
      setSavedAt(null);
      return;
    }

    const started = generation.current;
    const ok = await saveFormDraft(formType, stored);
    if (generation.current !== started) {
      clearFormDraft(formType);
      return;
    }
    setSaveFailed(ok === false);
    if (ok !== false) setSavedAt(stored.savedAt);
  }, [clearFormDraft, formType, saveFormDraft]);

  const flushRef = useRef(flush);
  flushRef.current = flush;

  const schedule = useCallback(() => {
    if (timer.current === null && phaseRef.current === 'ready') {
      timer.current = setTimeout(() => { void flushRef.current(); }, DRAFT_SAVE_INTERVAL_MS);
    }
  }, []);

  const resetAfterClear = useCallback(() => {
    generation.current += 1;
    cancelTimer();
    pending.current = null;
    hadFiles.current = false;
    showFound(null);
    setSavedAt(null);
    setSaveFailed(false);
    setPhase('ready');
  }, [setPhase, showFound]);

  // Look for a draft once. Nothing is restored until the customer presses Continue.
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const stored = await getFormDraft(formType);
      if (cancelled) return;
      const draft = readStoredDraft(stored);
      if (draft && encodedJson(draft.values) !== initialJson.current) {
        showFound(draft);
        setPhase('found');
        return;
      }
      // Expired, empty or unreadable: remove it and let the form save normally.
      if (stored) clearFormDraft(formType);
      setPhase('ready');
      if (pending.current) schedule();
    })();

    return () => {
      cancelled = true;
    };
  }, [clearFormDraft, formType, getFormDraft, schedule, setPhase, showFound]);

  // Write what is waiting before the page goes away (phones often switch apps mid-form).
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushRef.current();
    };
    const onPageHide = () => { void flushRef.current(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      void flushRef.current();
    };
  }, []);

  // A submission resumed elsewhere (after sign-in) clears the draft directly.
  useEffect(() => onFormDraftCleared(type => {
    if (type === formType) resetAfterClear();
  }), [formType, resetAfterClear]);

  const saveDraft = useCallback((data: any) => {
    if (restoring.current) return;
    pending.current = data;
    schedule();
  }, [schedule]);

  const loadDraft = useCallback(async () => readStoredDraft(await getFormDraft(formType))?.values ?? null, [formType, getFormDraft]);

  const clearDraft = useCallback(() => {
    clearFormDraft(formType);
    resetAfterClear();
  }, [clearFormDraft, formType, resetAfterClear]);

  const continueDraft = useCallback(() => {
    const draft = foundRef.current;
    if (!draft) return;
    hadFiles.current = draft.hadFiles;
    restoring.current = true;
    try {
      Object.entries(draft.values).forEach(([key, value]) => {
        formMethods.setValue(key, value, { shouldDirty: false });
      });
    } finally {
      restoring.current = false;
    }
    showFound(null);
    setSavedAt(draft.savedAt);
    setPhase('ready');
  }, [formMethods, setPhase, showFound]);

  const startAgain = useCallback(() => {
    clearFormDraft(formType);
    resetAfterClear();
  }, [clearFormDraft, formType, resetAfterClear]);

  const noteFileChosen = useCallback(() => {
    if (hadFiles.current) return;
    hadFiles.current = true;
    if (!pending.current) pending.current = formMethods?.getValues?.() ?? null;
    schedule();
  }, [formMethods, schedule]);

  // Share the state with MultiStepForm.
  useEffect(() => {
    const key = viewKey(formMethods);
    if (!key) return;
    publishView(key, {
      phase,
      found: found ? { savedAt: found.savedAt, hadFiles: found.hadFiles } : null,
      savedAt,
      saveFailed,
      continueDraft,
      startAgain,
      noteFileChosen,
    });
  }, [continueDraft, formMethods, found, noteFileChosen, phase, saveFailed, savedAt, startAgain]);

  useEffect(() => {
    const key = viewKey(formMethods);
    return () => { if (key) publishView(key, null); };
  }, [formMethods]);

  return { saveDraft, loadDraft, clearDraft, phase, savedAt, saveFailed, continueDraft, startAgain };
};
