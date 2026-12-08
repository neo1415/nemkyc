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

export const ErrorModal: React.FC<ErrorModalProps> = ({
  isOpen,
  onClose,
  title = 'Submission Failed',
  message,
  error,
}) => {
  const errorMessage = message || (error instanceof Error ? error.message : error) || 'An unexpected error occurred. Please try again.';

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-100">
              <AlertCircle className="h-6 w-6 text-red-600" />
            </div>
            <DialogTitle className="text-xl">{title}</DialogTitle>
          </div>
        </DialogHeader>
        <DialogDescription className="text-base text-gray-700 pt-4">
          {errorMessage}
        </DialogDescription>
        <DialogFooter className="sm:justify-center pt-4">
          <Button
            onClick={onClose}
            className="w-full sm:w-auto"
            variant="default"
          >
            Close
          </Button>
        </DialogFooter>
        {/* Opens in a new tab so the form behind this message keeps what was typed. */}
        <p className="text-center text-sm text-gray-600">
          Keeps happening?{' '}
          <a href={reportProblemPath(window.location.pathname)} target="_blank" rel="noopener" className="font-semibold text-primary underline">
            Report a problem
          </a>
        </p>
      </DialogContent>
    </Dialog>
  );
};
