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
      onDone({ ok: false, message: error instanceof Error ? error.message : 'Failed to turn off two-step sign-in' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={busy}>
          <ShieldOff className="h-4 w-4 mr-1" />
          Turn off two-step
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Turn off two-step sign-in for {userName}?</AlertDialogTitle>
          <AlertDialogDescription>
            Do this only if they lost or changed their phone, and you have confirmed it is really them
            (for example, by calling them). If their role needs two-step sign-in, they will set it up
            again the next time they sign in.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={turnOff}>Turn off two-step sign-in</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
