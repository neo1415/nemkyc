import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { requestGuestAccountLink } from '@/services/guestAccountService';
import type { GuestIdentity } from '@/components/auth/GuestIdentityDialog';

interface GuestAccountOfferProps {
  guest: GuestIdentity;
  /** Injected in tests; defaults to POST /api/public/guest-account. */
  sendLink?: (guest: GuestIdentity) => Promise<void>;
}

/**
 * Shown to a guest after their form is sent. An account is an optional extra: nothing is created
 * unless they ask for the link here and then open it from their email.
 */
export function GuestAccountOffer({ guest, sendLink = requestGuestAccountLink }: GuestAccountOfferProps) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');

  const send = async () => {
    setState('sending');
    try {
      await sendLink(guest);
      setState('sent');
    } catch {
      setState('failed');
    }
  };

  if (state === 'sent') {
    return (
      <div className="rounded-lg border p-4 text-left" role="status">
        <p className="text-sm font-medium">Check your email</p>
        <p className="mt-1 text-sm text-muted-foreground">
          We sent a link to {guest.email}. Open it within 24 hours to create your account.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border p-4 text-left">
      <p className="text-sm font-medium">Want to follow this form online?</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Your form is sent. You do not need an account. If you would like one, we will email a link to {guest.email}.
      </p>
      {state === 'failed' && (
        <p className="mt-2 text-sm text-destructive" role="alert">We could not send the link. Please try again.</p>
      )}
      <Button type="button" variant="outline" className="mt-3 w-full" onClick={send} disabled={state === 'sending'}>
        {state === 'sending' && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
        Email me a link to create an account
      </Button>
    </div>
  );
}

export default GuestAccountOffer;
