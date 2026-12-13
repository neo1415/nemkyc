import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { saveActiveForms } from '../utils/activeForms';
import {
  IDLE_WARNING_MS,
  idleLimitFor,
  idleState,
  LAST_ACTIVITY_KEY,
  readSharedActivity,
  saveReturnAfterSignIn,
  writeSharedActivity,
} from '../utils/sessionPolicy';

/** Events that count as someone being there. `input` and `change` cover phone keyboards and pickers. */
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'input', 'change', 'scroll', 'touchstart', 'wheel', 'focusin', 'mousemove'] as const;
/** How often the shared time is written (every event would thrash storage). */
const SHARE_EVERY_MS = 15 * 1000;
const TICK_MS = 5 * 1000;

export interface InactivityState {
  /** The warning is showing: this many milliseconds until sign-out. */
  warningRemainingMs: number | null;
  staySignedIn: () => void;
  signOutNow: () => void;
}

/**
 * Signs a person out after a period away (sessionPolicy.ts has the rules), with a two-minute
 * warning first. Activity in any tab counts. Before signing out, open forms are saved and the
 * page is noted, so signing back in returns to the same form and step.
 */
export const useInactivityTimeout = (): InactivityState => {
  const { user, logout } = useAuth();
  const role = user?.role;
  const signedIn = Boolean(user);
  const lastActivity = useRef<number>(Date.now());
  const lastShared = useRef<number>(0);
  const warningShown = useRef(false);
  const signingOut = useRef(false);
  const [warningRemainingMs, setWarningRemainingMs] = useState<number | null>(null);

  const recordActivity = useCallback((force = false) => {
    const now = Date.now();
    lastActivity.current = now;
    if (force || now - lastShared.current >= SHARE_EVERY_MS) {
      lastShared.current = now;
      writeSharedActivity(now);
    }
  }, []);

  const signOutForInactivity = useCallback(async () => {
    if (signingOut.current) return;
    signingOut.current = true;
    setWarningRemainingMs(null);
    let formType: string | undefined;
    try {
      formType = await saveActiveForms();
    } catch {
      formType = undefined;
    }
    const path = `${window.location.pathname}${window.location.search}`;
    try {
      await logout({ reason: 'idle' });
    } catch (error) {
      console.error('Error during inactivity sign-out:', error);
    }
    // Written after sign-out, which clears session storage.
    if (!path.startsWith('/auth') && !path.startsWith('/signin')) saveReturnAfterSignIn({ path, formType });
    window.location.assign('/auth/signin?reason=idle');
  }, [logout]);

  const evaluate = useCallback(() => {
    if (!signedIn || signingOut.current) return;
    const last = Math.max(lastActivity.current, readSharedActivity());
    lastActivity.current = last;
    const now = Date.now();
    const limit = idleLimitFor(role);
    const state = idleState(last, now, limit);
    if (state === 'expired') {
      void signOutForInactivity();
    } else if (state === 'warning') {
      warningShown.current = true;
      setWarningRemainingMs(limit - (now - last));
    } else if (warningShown.current) {
      // Someone came back, here or in another tab.
      warningShown.current = false;
      setWarningRemainingMs(null);
    }
  }, [role, signedIn, signOutForInactivity]);

  useEffect(() => {
    if (!signedIn) {
      warningShown.current = false;
      signingOut.current = false;
      setWarningRemainingMs(null);
      return;
    }
    recordActivity(true);

    const onActivity = () => {
      // While the warning shows, only its button keeps the person signed in: a mouse brushed by
      // accident must not hide it without them seeing it.
      if (warningShown.current) return;
      recordActivity();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === LAST_ACTIVITY_KEY) evaluate();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') evaluate();
    };

    ACTIVITY_EVENTS.forEach((name) => document.addEventListener(name, onActivity, { passive: true, capture: true }));
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    // A clock check rather than one long timer: background tabs and sleeping phones delay timers.
    const tick = window.setInterval(evaluate, TICK_MS);

    return () => {
      ACTIVITY_EVENTS.forEach((name) => document.removeEventListener(name, onActivity, { capture: true }));
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.clearInterval(tick);
    };
  }, [signedIn, evaluate, recordActivity]);

  // The countdown updates every second while it shows.
  useEffect(() => {
    if (warningRemainingMs === null) return;
    const timer = window.setInterval(evaluate, 1000);
    return () => window.clearInterval(timer);
  }, [warningRemainingMs === null, evaluate]); // eslint-disable-line react-hooks/exhaustive-deps

  const staySignedIn = useCallback(() => {
    warningShown.current = false;
    setWarningRemainingMs(null);
    recordActivity(true);
  }, [recordActivity]);

  const signOutNow = useCallback(() => { void signOutForInactivity(); }, [signOutForInactivity]);

  return { warningRemainingMs, staySignedIn, signOutNow };
};

export { IDLE_WARNING_MS };
export default useInactivityTimeout;
