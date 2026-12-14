import React from 'react';
import { Clock } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { Button } from '../ui/button';
import { formatCountdown } from '../../utils/sessionPolicy';

/**
 * Shown two minutes before a sign-out for being away (hooks/useInactivityTimeout.ts). Says what
 * happens to the person's answers, and keeps them signed in with one button.
 */
const SessionExpiryWarning: React.FC<{
  remainingMs: number | null;
  awayMinutes: number;
  onStay: () => void;
  onSignOut: () => void;
}> = ({ remainingMs, awayMinutes, onStay, onSignOut }) => (
  <AlertDialog open={remainingMs !== null}>
    <AlertDialogContent
      className="w-[calc(100%-2rem)] rounded-2xl border-border bg-white p-5 sm:max-w-md sm:p-6"
      onEscapeKeyDown={(e) => { e.preventDefault(); onStay(); }}
    >
      <AlertDialogHeader className="text-left">
        <Clock className="mb-1 h-7 w-7 text-primary" aria-hidden />
        <AlertDialogTitle className="text-xl text-foreground">Are you still there?</AlertDialogTitle>
        <AlertDialogDescription asChild>
          <div className="space-y-2 text-[15px] text-muted-foreground">
            <p>
              You’ll be signed out in{' '}
              <strong className="font-semibold tabular-nums text-foreground" aria-live="off">
                {formatCountdown(remainingMs ?? 0)}
              </strong>{' '}
              because nothing has happened for about {awayMinutes} minutes.
            </p>
            <p>Anything you typed in a form is saved on this device. If you are signed out, sign in again and you’ll be taken back to it.</p>
          </div>
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={onSignOut}>
          Sign out now
        </Button>
        <Button onClick={onStay} autoFocus>
          Stay signed in
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

export default SessionExpiryWarning;
