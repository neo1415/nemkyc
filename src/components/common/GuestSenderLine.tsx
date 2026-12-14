import React from 'react';
import { useGuestIdentity } from '@/contexts/GuestIdentityContext';

/**
 * On "Check your answers", for someone not signed in who already gave their name and email for
 * this submission: who it will be sent as, with a way to change it. They are not asked again.
 */
export function GuestSenderLine({ disabled = false, formLabel }: { disabled?: boolean; formLabel?: string }) {
  const { rememberedGuest, changeGuest } = useGuestIdentity();
  if (!rememberedGuest || !changeGuest) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border bg-background px-5 py-3 text-sm text-muted-foreground sm:px-6" data-testid="guest-sender">
      <span>
        Sending as <span className="font-medium text-foreground">{rememberedGuest.name}</span>
        {' '}({rememberedGuest.email})
      </span>
      <button
        type="button"
        disabled={disabled}
        onClick={() => { void changeGuest({ formLabel }); }}
        aria-label="Change your name or email"
        className="min-h-[32px] rounded px-1 font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        Change
      </button>
    </div>
  );
}

export default GuestSenderLine;
