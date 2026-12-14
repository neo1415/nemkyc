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

interface VerificationMismatchModalProps {
  open: boolean;
  onClose: () => void;
  mismatches: string[];
  warnings: string[];
  identityType: 'NIN' | 'CAC';
}

/**
 * Modal to display verification data mismatches
 * 
 * Shows field-level mismatches without revealing actual verified data
 * to prevent information leakage while still being helpful to users
 */
export const VerificationMismatchModal: React.FC<VerificationMismatchModalProps> = ({
  open,
  onClose,
  mismatches,
  warnings,
  identityType
}) => {
  const identityLabel = identityType === 'CAC' ? 'CAC' : 'NIN';
  
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent
        className="max-h-[90vh] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl border-[#e8e8e8] bg-white sm:max-w-[500px]"
        // Closing takes the customer to the first detail to correct; that field keeps focus.
        onCloseAutoFocus={event => event.preventDefault()}
      >
        <DialogHeader className="items-start gap-3 space-y-0 text-left">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#fef3f2]" aria-hidden>
            <AlertCircle className="h-5 w-5 text-[#b42318]" />
          </div>
          <DialogTitle className="text-xl font-semibold leading-snug text-[#1a1a1a]">
            Some details do not match your {identityLabel}
          </DialogTitle>
          <DialogDescription className="text-[15px] text-[#595959]">
            What you entered is different from the {identityLabel} records. Check the details below and correct them on the form.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {mismatches.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-sm font-semibold text-[#1a1a1a]">
                Does not match
              </h4>
              <ul className="space-y-2">
                {mismatches.map((mismatch, index) => (
                  <li key={index} className="rounded-xl border border-[#f2c4c0] bg-[#fef3f2] px-3 py-2.5 text-sm text-[#b42318]">
                    {mismatch}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-sm font-semibold text-[#1a1a1a]">
                Worth checking
              </h4>
              <ul className="space-y-2">
                {warnings.map((warning, index) => (
                  <li key={index} className="rounded-xl border border-[#fedf89] bg-[#fffaeb] px-3 py-2.5 text-sm text-[#b54708]">
                    {warning}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="rounded-xl bg-[#f2f2f2] px-4 py-3 text-sm text-[#595959]">
            Names, dates and numbers must be exactly as they are on your {identityLabel} document.
            If you are sure they are right, contact support.
          </p>
        </div>

        <DialogFooter className="sm:space-x-0">
          <Button onClick={onClose} size="lg" className="w-full sm:w-auto">
            Correct my details
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
