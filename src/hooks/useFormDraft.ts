import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { CLOUD_DRAFTS_ENABLED } from '../services/cloudDrafts';
import {
  buildStoredDraft,
  encodeDraftValues,
  formDraftStorageKey,
  onFormDraftCleared,
  readStoredDraft,
  type FormDraft,
} from '../utils/formDraft';
import { registerActiveForm } from '../utils/activeForms';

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
  /** The form calls this when the step changes, so the dashboard can say how far the customer got. */
  noteStep: (step: number, steps: number) => void;
  /** True when the customer is signed in, so the draft is also kept in their account. */
  savedToAccount: boolean;
  /** After an automatic Continue (dashboard or sign-in again): the step (1 = first) to open, once. MultiStepForm moves there and clears it. */
  resumeStep: number | null;
  clearResumeStep: () => void;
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

/** The form's name as the page shows it, for the dashboard list. */
const pageTitle = () => {
  if (typeof document === 'undefined') return '';
  return (document.querySelector('main h1, h1')?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
};
const pagePath = () => (typeof window === 'undefined' ? '' : window.location.pathname);

/**
 * True when the dashboard's "Continue" opened this page for this draft (router state). The note is
 * removed once read, so reloading the page later asks again.
 */
const takeResumeRequest = (formType: string) => {
  try {
    const state = window.history.state as { usr?: { resumeDraft?: unknown } } | null;
    if (state?.usr?.resumeDraft !== formType) return false;
    const { resumeDraft: _used, ...usr } = state.usr;
    window.history.replaceState({ ...state, usr }, '');
    return true;
  } catch {
    return false;
  }
};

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
  const { saveFormDraft, getFormDraft, clearFormDraft, firebaseUser, loading: authLoading } = useAuth();
  // Signed-in customers may have this form saved in their account from another device, so the
  // form waits for that check too (and for sign-in to finish restoring after a reload).
  const savedToAccount = CLOUD_DRAFTS_ENABLED && Boolean(firebaseUser && !firebaseUser.isAnonymous);

  const [phase, setPhaseState] = useState<DraftPhase>(() => (
    hasStoredDraft(formType) || authLoading || savedToAccount ? 'checking' : 'ready'
  ));
  const [found, setFound] = useState<FormDraft | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [resumeStep, setResumeStep] = useState<number | null>(null);
  const clearResumeStep = useCallback(() => setResumeStep(null), []);
  const savedAtRef = useRef<number | null>(null);
  savedAtRef.current = savedAt;

  const phaseRef = useRef(phase);
  const foundRef = useRef<FormDraft | null>(null);
  const initialJson = useRef<string | null>(null);
  const pending = useRef<Values | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hadFiles = useRef(false);
  const restoring = useRef(false);
  const progress = useRef<{ step: number; steps: number }>({ step: 0, steps: 0 });
  const looked = useRef(false);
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

    const stored = {
      ...buildStoredDraft(data, hadFiles.current),
      meta: { title: pageTitle(), path: pagePath(), ...progress.current },
    };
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

  const continueRef = useRef<(options?: { atSavedStep?: boolean }) => void>(() => {});

  // Look for a draft once (after sign-in has been restored). Nothing is restored until the
  // customer presses Continue, here or on the dashboard.
  useEffect(() => {
    if (authLoading || looked.current) return;
    let cancelled = false;

    void (async () => {
      const stored = await getFormDraft(formType);
      if (cancelled) return;
      looked.current = true;
      const draft = readStoredDraft(stored);
      if (draft && encodedJson(draft.values) !== initialJson.current) {
        showFound(draft);
        setPhase('found');
        if (takeResumeRequest(formType)) continueRef.current({ atSavedStep: true });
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
  }, [authLoading, clearFormDraft, formType, getFormDraft, schedule, setPhase, showFound]);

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

  // Lets a sign-out for being away save this form first (hooks/useInactivityTimeout.ts).
  useEffect(() => registerActiveForm(formType, () => flushRef.current()), [formType]);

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

  // atSavedStep: opened from "Continue" on the dashboard or after signing in again, so open the
  // step they were on. The banner's own Continue keeps starting at step 1 so they can check it.
  const continueDraft = useCallback((options?: { atSavedStep?: boolean }) => {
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
    setResumeStep(options?.atSavedStep && draft.step && draft.step > 1 ? draft.step : null);
    setPhase('ready');
  }, [formMethods, setPhase, showFound]);
  continueRef.current = continueDraft;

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

  const noteStep = useCallback((step: number, steps: number) => {
    const next = { step: Math.max(0, Math.round(step)), steps: Math.max(0, Math.round(steps)) };
    if (next.step === progress.current.step && next.steps === progress.current.steps) return;
    progress.current = next;
    // Save the new step with the answers, but only once something has been saved.
    if (savedAtRef.current !== null && !pending.current) {
      pending.current = formMethods?.getValues?.() ?? null;
      schedule();
    }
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
      noteStep,
      savedToAccount,
      resumeStep,
      clearResumeStep,
    });
  }, [clearResumeStep, continueDraft, formMethods, found, noteFileChosen, noteStep, phase, resumeStep, saveFailed, savedAt, savedToAccount, startAgain]);

  useEffect(() => {
    const key = viewKey(formMethods);
    return () => { if (key) publishView(key, null); };
  }, [formMethods]);

  return { saveDraft, loadDraft, clearDraft, phase, savedAt, saveFailed, continueDraft, startAgain, noteStep };
};
