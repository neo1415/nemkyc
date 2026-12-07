import { CONTACTS } from '../layout/siteLinks';

/**
 * Shown when the app cannot start at all, for example when its configuration is missing or wrong.
 * It must not depend on Firebase, the router or any context, and it never shows the error itself:
 * error text can contain configuration values. The error goes to the browser console instead.
 */
export default function StartupError() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#fbf8f6] px-4 py-12 text-[#1f1a1a]">
      <div className="w-full max-w-lg rounded-3xl border border-[#ece3df] bg-white p-6 sm:p-10">
        <p className="text-lg font-semibold text-primary">NEM Forms</p>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight">This page could not load</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-[#5b5150]">
          Something is wrong on our side, not with anything you did. Please try again in a few minutes.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-primary px-6 text-base font-semibold text-white hover:bg-primary/90 sm:w-auto"
        >
          Try again
        </button>
        <div className="mt-8 border-t border-[#ece3df] pt-6 text-[15px] leading-relaxed">
          <p className="text-[#5b5150]">Need to make a claim now? Call or email us.</p>
          <a href={CONTACTS.claimsPhone.href} className="mt-2 flex min-h-[44px] items-center font-semibold hover:text-primary">{CONTACTS.claimsPhone.label}</a>
          <a href={CONTACTS.email.href} className="flex min-h-[44px] items-center font-semibold hover:text-primary">{CONTACTS.email.label}</a>
        </div>
      </div>
    </main>
  );
}
