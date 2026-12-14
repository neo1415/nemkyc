import React, { useState } from 'react';
import { MailCheck, MailX } from 'lucide-react';
import { Button } from '../ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../ui/alert-dialog';
import { setEmailTwoStep } from '../../services/userService';

interface Props {
  userId: string;
  userName: string;
  /** True when the emailed sign-in code is currently off for this user. */
  off: boolean;
  onDone: (result: { ok: true; off: boolean } | { ok: false; message: string }) => void;
}

/**
 * Super admin action on another staff user: turn the emailed sign-in code off (e.g. their mailbox
 * is broken) or back on. Turning it off also forgets their remembered devices. The server refuses
 * it for your own account.
 */
export const EmailTwoStepButton: React.FC<Props> = ({ userId, userName, off, onDone }) => {
  const [busy, setBusy] = useState(false);

  const change = async (enabled: boolean) => {
    setBusy(true);
    try {
      await setEmailTwoStep(userId, enabled);
      onDone({ ok: true, off: !enabled });
    } catch (error) {
      onDone({ ok: false, message: error instanceof Error ? error.message : 'Two-step sign-in was not changed. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  if (off) {
    return (
      <Button variant="outline" size="sm" disabled={busy} onClick={() => change(true)} aria-label={`Turn on the sign-in code for ${userName}`}>
        <MailCheck aria-hidden />
        {busy ? 'Turning on…' : 'Turn on sign-in code'}
      </Button>
    );
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={busy} aria-label={`Turn off the sign-in code for ${userName}`}>
          <MailX aria-hidden />
          {busy ? 'Turning off…' : 'Turn off sign-in code'}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Turn off the sign-in code for {userName}?</AlertDialogTitle>
          <AlertDialogDescription>
            They will sign in with their password only, and any remembered devices are forgotten. Only do
            this if they cannot get the email, and you have checked it is really them. Turn it back on as
            soon as their email works. This is recorded in the audit log.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => change(false)} className="bg-destructive text-white hover:bg-destructive-strong">
            Turn off sign-in code
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
