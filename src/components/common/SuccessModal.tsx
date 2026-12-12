import React from 'react';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { CheckCircle2, Home, Loader2 } from 'lucide-react';
import { useGuestIdentity } from '@/contexts/GuestIdentityContext';
import { GuestAccountOffer } from '@/components/auth/GuestAccountOffer';

interface SuccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  message?: string;
  formType?: string;
  isLoading?: boolean;
  loadingMessage?: string;
}

/** The window that says a form was sent, and what happens next. */
const SuccessModal: React.FC<SuccessModalProps> = ({
  isOpen,
  onClose,
  title = "Your form has been sent",
  message,
  formType = "form",
  isLoading = false,
  loadingMessage = "Sending your form. Please keep this page open."
}) => {
  // Set only when the form was just sent by a guest: they are offered an account, never made to have one.
  const { lastGuest } = useGuestIdentity();
  const defaultMessage = `Your ${formType.toLowerCase()} has been submitted successfully. You will receive a confirmation email shortly.`;

  return (
    <Dialog open={isOpen} onOpenChange={!isLoading ? onClose : undefined}>
      <DialogContent className="max-h-[90vh] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl border-[#ece3df] bg-white sm:max-w-md">
        <DialogHeader className="items-center text-center sm:text-center">
          <div
            className={`mb-2 flex h-12 w-12 items-center justify-center rounded-full ${isLoading ? 'bg-[#f3ece9]' : 'bg-[#ecfdf3]'}`}
            aria-hidden
          >
            {isLoading ? (
              <Loader2 className="h-6 w-6 animate-spin text-primary motion-reduce:animate-none" />
            ) : (
              <CheckCircle2 className="h-6 w-6 text-[#067647]" />
            )}
          </div>
          <DialogTitle className="text-xl font-semibold leading-snug text-[#1f1a1a]">
            {isLoading ? 'Sending your form…' : title}
          </DialogTitle>
          <DialogDescription className="text-[15px] leading-relaxed text-[#5b5150]">
            {isLoading ? loadingMessage : (message || defaultMessage)}
          </DialogDescription>
        </DialogHeader>
        {!isLoading && (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#f3ece9] px-4 py-3 text-sm text-[#5b5150]">
              <p className="font-semibold text-[#1f1a1a]">Questions about this?</p>
              <p className="mt-1">
                Call <a href="tel:+2348117935563" className="font-semibold text-[#1f1a1a] underline-offset-2 hover:text-primary hover:underline">+234 811 793 5563</a>
                {' '}or email{' '}
                <a href="mailto:claims@nem-insurance.com" className="font-semibold text-[#1f1a1a] underline-offset-2 hover:text-primary hover:underline">claims@nem-insurance.com</a>
              </p>
            </div>
            {lastGuest && <GuestAccountOffer guest={lastGuest} />}
          </div>
        )}
        {!isLoading && (
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button onClick={() => window.location.href = '/'} variant="outline" size="lg" className="w-full">
              <Home aria-hidden />
              Back to home
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default SuccessModal;
