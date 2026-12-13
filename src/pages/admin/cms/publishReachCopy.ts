import type { PublishReach } from '@/config/formEngineForms';

/** What publishing does for customers, in the editor's words. */
export const REACH_COPY: Record<PublishReach, { short: string; banner: string; firstPublish: string; published: (v: number) => string; publishLabel: string; logic: string }> = {
  live: {
    short: 'customer page uses the published version',
    banner: 'The customer page shows the published version of this form. Publishing changes it for new visitors straight away.',
    firstPublish: 'Until now customers have seen the version built into the app. Publishing replaces it: new visitors get this version.',
    published: v => `Published as v${v}. New visitors see it now; anyone who already has the form open keeps the version they loaded until they reload the page.`,
    publishLabel: 'Publish now',
    logic: 'Customers see the published version, and the server refuses a submission that leaves a required question unanswered. Staff records, PDFs and emails still have their own layouts, so wording, order, required/optional and choices can change here, but questions can’t be added, removed or renamed.',
  },
  'switched-off': {
    short: 'form engine switched off in this build',
    banner: 'The form engine is switched off for this form in this build (VITE_FORM_ENGINE_FORMS), so publishing won’t change the customer page until it is switched on.',
    firstPublish: 'A published version is kept here, ready for when the form engine is switched on for this form.',
    published: v => `Published as v${v}. Customers won’t see it until the form engine is switched on for this form.`,
    publishLabel: 'Publish version (customers won’t see it yet)',
    logic: 'The customer page in this build is the old hand-written page; its checks, staff record and PDF come from their own code.',
  },
  standalone: {
    short: 'own page at /forms/…',
    banner: 'This form was made in the CMS and has its own customer page, drawn from the published version. Publishing makes that page live for new visitors.',
    firstPublish: 'Nobody can open this form yet. Publishing puts it live on its own page; staff find the answers under Forms made in the CMS, like any other submission.',
    published: v => `Published as v${v}. The form's page is live now.`,
    publishLabel: 'Publish now',
    logic: 'Customers see the published version and the server checks every answer against it. Staff see the answers, with status changes and a PDF, under Forms made in the CMS.',
  },
  'not-on-engine': {
    short: 'not on the form engine yet',
    banner: 'This form isn’t on the form engine yet, so publishing won’t change the customer page.',
    firstPublish: 'A published version is kept here, ready for when the form moves to the form engine.',
    published: v => `Published as v${v}. This form isn’t on the form engine yet, so the customer page hasn’t changed.`,
    publishLabel: 'Publish version (customers won’t see it)',
    logic: 'This form isn’t on the form engine yet: its customer page, server checks, staff record and PDF still come from their own code, not from this schema.',
  },
};
