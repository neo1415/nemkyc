import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { GuestIdentityDialog, type GuestIdentity, type GuestIdentityResult } from '@/components/auth/GuestIdentityDialog';

export interface RequestGuestIdentityOptions {
  formLabel?: string;
  initialIdentity?: Partial<GuestIdentity>;
}

interface GuestIdentityContextValue {
  /**
   * Opens the guest identity dialog and resolves with what the person chose:
   * a guest identity, a completed sign-in, or null if they dismissed it.
   * Mounted once in App so form pages and hooks never render the dialog themselves.
   */
  requestGuestIdentity: (options?: RequestGuestIdentityOptions) => Promise<GuestIdentityResult | null>;
  /**
   * The guest whose form was just sent, or null. The "form sent" screen reads it to offer an
   * optional account; the submit hooks set it after every submission.
   */
  lastGuest: GuestIdentity | null;
  setLastGuest: (guest: GuestIdentity | null) => void;
  /**
   * The guest details given for the submission in progress, kept (in memory only) until it has
   * been sent. If the first try fails, for example because a detail does not match the NIN, the
   * person corrects the form and submits again without typing their name and email again.
   */
  rememberedGuest?: GuestIdentity | null;
  /**
   * Who is sending: the remembered guest if there is one, otherwise asks (prefilled with the
   * details of the last form they sent, if any). Use this instead of requestGuestIdentity.
   */
  identifyGuest?: (options?: RequestGuestIdentityOptions) => Promise<GuestIdentityResult | null>;
  /** Opens the dialog prefilled, to change the remembered name or email. */
  changeGuest?: (options?: RequestGuestIdentityOptions) => Promise<GuestIdentityResult | null>;
}

const GuestIdentityContext = createContext<GuestIdentityContextValue>({
  requestGuestIdentity: async () => {
    console.warn('GuestIdentityProvider is not mounted; guest submissions are unavailable.');
    return null;
  },
  lastGuest: null,
  setLastGuest: () => {},
  rememberedGuest: null,
});

export function GuestIdentityProvider({ children }: { children: React.ReactNode }) {
  const { signIn, user } = useAuth();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<RequestGuestIdentityOptions>({});
  const [lastGuest, setLastGuestState] = useState<GuestIdentity | null>(null);
  const [rememberedGuest, setRememberedGuest] = useState<GuestIdentity | null>(null);
  const rememberedRef = useRef<GuestIdentity | null>(null);
  const lastGuestRef = useRef<GuestIdentity | null>(null);
  const remember = useCallback((guest: GuestIdentity | null) => {
    rememberedRef.current = guest;
    setRememberedGuest(guest);
  }, []);
  // A form was sent: the next form asks again (prefilled), as each submission names its sender.
  const setLastGuest = useCallback((guest: GuestIdentity | null) => {
    lastGuestRef.current = guest ?? lastGuestRef.current;
    setLastGuestState(guest);
    remember(null);
  }, [remember]);
  const resolverRef = useRef<((result: GuestIdentityResult | null) => void) | null>(null);

  const requestGuestIdentity = useCallback((next: RequestGuestIdentityOptions = {}) => {
    // A second request while one is open resolves the first as dismissed.
    resolverRef.current?.(null);
    return new Promise<GuestIdentityResult | null>((resolve) => {
      resolverRef.current = resolve;
      setOptions(next);
      setOpen(true);
    });
  }, []);

  const identifyGuest = useCallback(async (next: RequestGuestIdentityOptions = {}) => {
    if (rememberedRef.current) return { kind: 'guest' as const, identity: rememberedRef.current };
    const result = await requestGuestIdentity({
      ...next,
      initialIdentity: next.initialIdentity ?? lastGuestRef.current ?? undefined,
    });
    if (result?.kind === 'guest') remember(result.identity);
    return result;
  }, [requestGuestIdentity, remember]);

  const changeGuest = useCallback(async (next: RequestGuestIdentityOptions = {}) => {
    const result = await requestGuestIdentity({ ...next, initialIdentity: rememberedRef.current ?? undefined });
    if (result?.kind === 'guest') remember(result.identity);
    return result;
  }, [requestGuestIdentity, remember]);

  const handleClose = useCallback((result: GuestIdentityResult | null) => {
    setOpen(false);
    const resolve = resolverRef.current;
    resolverRef.current = null;
    resolve?.(result);
  }, []);

  // Someone who has signed in is no longer a guest, whatever they sent earlier.
  const currentGuest = user ? null : lastGuest;
  const currentRemembered = user ? null : rememberedGuest;
  const value = useMemo(
    () => ({
      requestGuestIdentity,
      lastGuest: currentGuest,
      setLastGuest,
      rememberedGuest: currentRemembered,
      identifyGuest,
      changeGuest,
    }),
    [requestGuestIdentity, currentGuest, setLastGuest, currentRemembered, identifyGuest, changeGuest],
  );

  return (
    <GuestIdentityContext.Provider value={value}>
      {children}
      <GuestIdentityDialog
        open={open}
        onClose={handleClose}
        signIn={signIn}
        initialIdentity={options.initialIdentity}
        formLabel={options.formLabel}
      />
    </GuestIdentityContext.Provider>
  );
}

export function useGuestIdentity() {
  return useContext(GuestIdentityContext);
}
