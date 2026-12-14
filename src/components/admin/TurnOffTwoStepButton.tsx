import React, { useState } from 'react';
import { ShieldOff } from 'lucide-react';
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
import { turnOffTwoStepSignIn } from '../../services/userService';

interface Props {
  userId: string;
  userName: string;
  onDone: (result: { ok: true } | { ok: false; message: string }) => void;
}

/** Super admin action for a user who lost their phone: removes their authenticator app. */
export const TurnOffTwoStepButton: React.FC<Props> = ({ userId, userName, onDone }) => {
  const [busy, setBusy] = useState(false);

  const turnOff = async () => {
    setBusy(true);
    try {
      await turnOffTwoStepSignIn(userId);
      onDone({ ok: true });
    } catch (error) {
      onDone({ ok: false, message: error instanceof Error ? error.message : 'Two-step sign-in wasn’t turned off. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={busy} aria-label={`Turn off two-step sign-in for ${userName}`}>
          <ShieldOff aria-hidden />
          {busy ? 'Turning off…' : 'Turn off two-step'}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Turn off two-step sign-in for {userName}?</AlertDialogTitle>
          <AlertDialogDescription>
            Only do this if they lost or changed their phone and you have checked it is really them, for
            example by calling them. If their role needs two-step sign-in, they set it up again the next
            time they sign in.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={turnOff} className="bg-destructive text-white hover:bg-destructive-strong">
            Turn off two-step sign-in
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
