import { CUSTOMER_STAGES, STEPS, daysSinceNotification, openOffer, resolveClaimBlock, type ClaimBlock } from '@/lib/claimLifecycle';
import { formatNaira } from '@/formEngine';
import type { SubmissionCard } from '@/services/userSubmissionsService';

/** What the customer dashboard says about one claim. Pure, so it is unit-tested on its own. */
export interface ClaimSummary {
  claim: ClaimBlock;
  /** The claim is waiting on the customer. */
  needsYou: boolean;
  finished: boolean;
  declined: boolean;
  /** Short status line, e.g. "Offer of ₦1,250,000 ready" or "Documents requested". */
  headline: string;
  /** One sentence in plain words from the claims process table. */
  detail: string;
  /** Button text for the row's main link. */
  action: string;
  /** 0-based position in Report → Submit → Review → Accept → Pay; 5 when closed. */
  progress: number;
  /** Days since we last told the customer something, or null. */
  daysSince: number | null;
  /** Documents still to send, when some were requested. */
  missingDocuments: string[];
}

export function summariseClaim(submission: Pick<SubmissionCard, 'claim' | 'status' | 'submittedAt'>, now = Date.now()): ClaimSummary {
  const claim = resolveClaimBlock({ claim: submission.claim, status: submission.status, submittedAt: submission.submittedAt });
  const step = STEPS[claim.step];
  const needsYou = claim.waitingOn === 'customer';
  const offer = openOffer(claim);
  const missingDocuments = claim.outstandingDocuments.filter(d => d.required && !d.receivedAt).map(d => d.label);

  let headline: string = step.label;
  let action = 'View claim';
  if (claim.step === 'docs_requested') {
    headline = missingDocuments.length
      ? `${missingDocuments.length} document${missingDocuments.length === 1 ? '' : 's'} needed`
      : 'Documents requested';
    action = 'Send documents';
  } else if (claim.step === 'offer_issued' || claim.step === 'offer_revised') {
    const revised = claim.step === 'offer_revised' ? 'Revised offer' : 'Offer';
    headline = offer && offer.amount > 0 ? `${revised} of ${formatNaira(offer.amount)} ready` : `${revised} ready`;
    action = 'Review offer';
  } else if (!needsYou && claim.stage !== 'closed' && claim.stage !== 'declined') {
    headline = `With NEM: ${step.label.toLowerCase()}`;
  }

  const index = CUSTOMER_STAGES.indexOf(claim.stage);
  return {
    claim,
    needsYou,
    finished: claim.stage === 'closed' || claim.stage === 'declined',
    declined: claim.stage === 'declined',
    headline,
    detail: step.customer,
    action,
    progress: claim.stage === 'closed' ? CUSTOMER_STAGES.length : Math.max(0, index),
    daysSince: daysSinceNotification(claim, now),
    missingDocuments,
  };
}

/** "today", "yesterday", "3 days ago". */
export function daysAgo(days: number | null): string {
  if (days === null || days < 0) return '';
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

/** Customer-facing wording for a KYC / CDD / NFIU submission's status. */
export function formStatus(status: SubmissionCard['status']): { label: string; tone: 'neutral' | 'good' | 'bad' } {
  switch (status) {
    case 'approved': return { label: 'Accepted', tone: 'good' };
    case 'rejected': return { label: 'Not accepted: please contact us', tone: 'bad' };
    case 'processing': return { label: 'Being checked', tone: 'neutral' };
    default: return { label: 'Received', tone: 'neutral' };
  }
}

/** "NEM Home Protection Policy Claim" → "NEM Home Protection Policy claim"; keeps acronyms. */
export function formTitle(formType: string): string {
  const t = formType.trim().replace(/\s+/g, ' ');
  if (!t) return 'Form';
  return t.replace(/\b(Claim|Form)\b/g, w => w.toLowerCase()).replace(/^./, c => c.toUpperCase());
}
