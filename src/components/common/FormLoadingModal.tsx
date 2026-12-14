import React from 'react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Loader2 } from 'lucide-react';

interface FormLoadingModalProps {
  isOpen: boolean;
  message: string;
  submessage?: string;
  showProgress?: boolean;
  progress?: number;
}

/**
 * The window shown while a form is being sent. It cannot be closed: closing it would not stop
 * the sending, and the customer would not know whether it went through.
 *
 * ```tsx
 * <FormLoadingModal isOpen={isSubmitting} message="Sending your form…" />
 * ```
 */
const FormLoadingModal: React.FC<FormLoadingModalProps> = ({
  isOpen,
  message,
  submessage,
  showProgress = false,
  progress = 0
}) => {
  const percent = Math.max(0, Math.min(100, Math.round(progress)));
  return (
    <Dialog open={isOpen} onOpenChange={() => {}}>
      <DialogContent
        className="w-[calc(100%-2rem)] rounded-2xl border-border bg-white sm:max-w-md [&>button]:hidden"
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <div role="status" aria-live="polite" className="flex flex-col items-center gap-4 py-4 text-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
          <div className="space-y-1.5">
            <DialogTitle className="text-lg font-semibold leading-snug text-foreground">
              {message}
            </DialogTitle>
            <DialogDescription className="text-[15px] text-muted-foreground">
              {submessage || 'Please keep this page open. This can take a minute.'}
            </DialogDescription>
          </div>

          {showProgress && (
            <div className="w-full space-y-2">
              <div
                role="progressbar"
                aria-label="Upload progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="h-1.5 w-full overflow-hidden rounded-full bg-border"
              >
                <div className="h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none" style={{ width: `${percent}%` }} />
              </div>
              <p className="text-sm text-muted-foreground">{percent}% done</p>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default FormLoadingModal;
