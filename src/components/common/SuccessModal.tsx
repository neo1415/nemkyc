import React from 'react';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { CheckCircle2, Home, LayoutDashboard, Loader2 } from 'lucide-react';
import { useGuestIdentity } from '@/contexts/GuestIdentityContext';
import { useAuth } from '@/contexts/AuthContext';
import { GuestAccountOffer } from '@/components/auth/GuestAccountOffer';
import { CONTACTS } from '../layout/siteLinks';

interface SuccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  message?: string;
  formType?: string;
  isLoading?: boolean;
  loadingMessage?: string;
  /** The reference the server gave the submission, e.g. "MOT-12345678". */
  ticketId?: string | null;
  /** Replaces the line under the reference (e.g. when no confirmation email is sent). */
  referenceNote?: string;
}

/** The signed-in account, or null; the window is also drawn outside the sign-in provider (tests, previews). */
function useSignedInUser() {
  try {
    return useAuth().user;
  } catch {
    return null;
  }
}

/** The window that says a form was sent, and what happens next. */
const SuccessModal: React.FC<SuccessModalProps> = ({
  isOpen,
  onClose,
  title = "Your form has been sent",
  message,
  formType = "form",
  isLoading = false,
  loadingMessage = "Sending your form. Please keep this page open.",
  ticketId,
  referenceNote
}) => {
  // Set only when the form was just sent by a guest: they are offered an account, never made to have one.
  const { lastGuest } = useGuestIdentity();
  const user = useSignedInUser();
  // Customers follow their forms on /dashboard; staff accounts have their own pages.
  const isSignedIn = Boolean(user) && !lastGuest && (user?.role === 'default' || user?.role === 'broker');
  const defaultMessage = `Your ${formType.toLowerCase()} has been submitted successfully. You will receive a confirmation email shortly.`;

  return (
    <Dialog open={isOpen} onOpenChange={!isLoading ? onClose : undefined}>
      <DialogContent className="max-h-[90vh] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl border-border bg-white sm:max-w-md">
        <DialogHeader className="items-center text-center sm:text-center">
          <div
            className={`mb-2 flex h-12 w-12 items-center justify-center rounded-full ${isLoading ? 'bg-muted' : 'bg-success-soft'}`}
            aria-hidden
          >
            {isLoading ? (
              <Loader2 className="h-6 w-6 animate-spin text-primary motion-reduce:animate-none" />
            ) : (
              <CheckCircle2 className="h-6 w-6 text-success" />
            )}
          </div>
          <DialogTitle className="text-xl font-semibold leading-snug text-foreground">
            {isLoading ? 'Sending your form…' : title}
          </DialogTitle>
          <DialogDescription className="text-[15px] leading-relaxed text-muted-foreground">
            {isLoading ? loadingMessage : (message || defaultMessage)}
          </DialogDescription>
        </DialogHeader>
        {!isLoading && (
          <div className="space-y-4">
            {ticketId && (
              <div className="rounded-xl border border-border px-4 py-3 text-center" data-testid="submission-reference">
                <p className="text-sm text-muted-foreground">Your reference</p>
                <p className="mt-0.5 select-all font-mono text-xl font-semibold tracking-wide text-foreground">{ticketId}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {referenceNote ?? (isSignedIn
                    ? 'Keep it for your records. You can follow this form in your account.'
                    : `We've emailed this reference to ${lastGuest?.email ?? 'you'}. Please keep it for your records.`)}
                </p>
              </div>
            )}
            <div className="rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">
              <p className="font-semibold text-foreground">Questions about this?</p>
              <p className="mt-1">
                Call <a href={CONTACTS.claimsPhone.href} className="font-semibold text-foreground underline-offset-2 hover:text-primary hover:underline">{CONTACTS.claimsPhone.label}</a>
                {' '}or email{' '}
                <a href={CONTACTS.claimsEmail.href} className="font-semibold text-foreground underline-offset-2 hover:text-primary hover:underline">{CONTACTS.claimsEmail.label}</a>
              </p>
            </div>
            {lastGuest && <GuestAccountOffer guest={lastGuest} />}
          </div>
        )}
        {!isLoading && (
          <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
            {isSignedIn && (
              <Button onClick={() => window.location.href = '/dashboard'} size="lg" className="w-full">
                <LayoutDashboard aria-hidden />
                Track it in your account
              </Button>
            )}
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
