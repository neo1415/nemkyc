import React, { Suspense, lazy, useState } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { LifeBuoy } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { pageFromParam, type TicketCategory } from '@/utils/supportTickets';

// The form loads only when someone opens Help, so every page that shows the button stays light.
const HelpDialogBody = lazy(() => import('./HelpDialogBody'));

type Variant = 'nav' | 'staff' | 'inline' | 'floating';

interface HelpButtonProps {
  /**
   * 'nav': the site navbar (icon and "Support"); 'staff': the staff panel's top bar ("Help");
   * 'inline': a quiet line inside a form frame ("Problem with this form? Get help");
   * 'floating': the round Help button fixed to the bottom-right corner of every page.
   */
  variant?: Variant;
  /** Preselected category; a form frame passes 'technical'. */
  category?: TicketCategory;
  className?: string;
}

const focusRing = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

const TRIGGER: Record<Variant, string> = {
  nav: `inline-flex min-h-[48px] items-center gap-2 rounded-xl px-3 text-[15px] font-medium text-muted-foreground hover:text-primary ${focusRing}`,
  staff: 'inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground',
  // Sits above the sticky Back/Next bar that forms show on phones; lower on wider screens.
  floating: `fixed right-4 z-40 inline-flex h-12 items-center gap-2 rounded-full bg-primary px-4 sm:h-14 sm:px-5 text-[15px] font-semibold text-white shadow-lg shadow-black/15 hover:bg-primary/90 print:hidden bottom-[calc(5.5rem+env(safe-area-inset-bottom))] sm:bottom-6 sm:right-6 ${focusRing}`,
  inline: `inline-flex min-h-[44px] items-center gap-1.5 rounded-lg text-[15px] font-semibold text-primary underline-offset-2 hover:underline ${focusRing}`,
};

/**
 * The Help entry point shown on every page: the navbar (landing page, forms, customer dashboard),
 * the shared form frames and the staff panel. It opens the support form in a dialog, with the page
 * the person is on already filled in. Staff who can open the support desk also get a link to it.
 */
/** The current path, also when a form frame is rendered outside a router (unit tests, previews). */
const RoutedPath: React.FC<{ children: (path: string) => React.ReactElement }> = ({ children }) => children(useLocation().pathname);
const CurrentPath: React.FC<{ children: (path: string) => React.ReactElement }> = ({ children }) =>
  useInRouterContext() ? <RoutedPath>{children}</RoutedPath> : children(typeof window === 'undefined' ? '' : window.location.pathname);

const HelpButton: React.FC<HelpButtonProps> = (props) => (
  <CurrentPath>{(path) => <HelpButtonAt {...props} page={pageFromParam(path)} />}</CurrentPath>
);

const HelpButtonAt: React.FC<HelpButtonProps & { page: string }> = ({ variant = 'nav', category, className = '', page }) => {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {variant === 'inline' ? (
        <p className={`flex flex-wrap items-center gap-x-1 text-[15px] text-muted-foreground ${className}`}>
          Problem with this form?{' '}
          <button type="button" onClick={() => setOpen(true)} className={TRIGGER.inline} data-testid="help-button">
            <LifeBuoy className="h-4 w-4" aria-hidden /> Get help
          </button>
        </p>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className={`${TRIGGER[variant]} ${className}`} data-testid="help-button" aria-haspopup="dialog">
          <LifeBuoy className={variant === 'floating' ? 'h-5 w-5' : 'h-[18px] w-[18px]'} aria-hidden />
          {/* The site navbar already has a "Help" section link, so the button there says Support. */}
          {variant === 'nav' ? 'Support' : 'Help'}
        </button>
      )}
      <DialogContent
        className="max-h-[92vh] w-[calc(100vw-24px)] max-w-2xl overflow-y-auto rounded-2xl border-border bg-background p-5 text-foreground sm:p-7"
        data-testid="help-dialog"
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle className="text-2xl font-semibold tracking-tight">Get help</DialogTitle>
          <DialogDescription className="text-[15px] text-muted-foreground">
            Tell us what is wrong or what you need. Our support team replies by email.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-sunken" aria-busy="true" aria-label="Loading" />}>
            <HelpDialogBody page={page} category={category} onClose={() => setOpen(false)} />
          </Suspense>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default HelpButton;
