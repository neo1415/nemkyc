import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AlertCircle } from 'lucide-react';
import { reportProblemPath } from '@/utils/supportTickets';

interface ErrorModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  message?: string;
  error?: Error | string;
}

/** Says a form could not be sent, in plain words, and that what was typed is still on the page. */
export const ErrorModal: React.FC<ErrorModalProps> = ({
  isOpen,
  onClose,
  title = 'Your form was not sent',
  message,
  error,
}) => {
  const errorMessage = message || (error instanceof Error ? error.message : error) || 'Something went wrong on our side. Your answers are still on the page, so you can try again.';

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="w-[calc(100%-2rem)] rounded-2xl border-border bg-white sm:max-w-md">
        <DialogHeader className="items-start gap-3 space-y-0 text-left">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-destructive-soft" aria-hidden>
            <AlertCircle className="h-5 w-5 text-destructive" />
          </div>
          <DialogTitle className="text-xl font-semibold leading-snug text-foreground">{title}</DialogTitle>
          <DialogDescription className="text-[15px] leading-relaxed text-muted-foreground">
            {errorMessage}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-3 sm:flex-col sm:space-x-0">
          <Button onClick={onClose} size="lg" className="w-full">
            Back to the form
          </Button>
          {/* Opens in a new tab so the form behind this message keeps what was typed. */}
          <p className="text-center text-sm text-muted-foreground">
            Keeps happening?{' '}
            <a href={reportProblemPath(window.location.pathname)} target="_blank" rel="noopener" className="font-semibold text-primary underline underline-offset-2">
              Report a problem
            </a>
          </p>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
