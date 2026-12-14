import React from 'react';
import { ArrowRightCircle } from 'lucide-react';
import { StatusPill } from '@/components/common/States';
import { AnswerSection, HeaderButton } from '@/components/common/SubmissionView';
import {
  CUSTOMER_STAGES,
  STAGE_LABELS,
  STEPS,
  TRANSITIONS,
  daysSinceNotification,
  historyEntryLabel,
  stageIndex,
  type ClaimBlock,
  type ClaimStep,
} from '@/lib/claimLifecycle';
import { formatDisplayDate, formatDisplayDateTime } from '@/utils/dateFormatter';

/**
 * The status of a claim for staff, the same on every claim (hand-written, form-engine and Form CMS
 * claims): where it is now, who it waits on, the steps it can move to next (each opens the
 * confirmation dialog), and every change so far with who made it, when, and the note or reason.
 */

const WAITING: Record<string, string> = { customer: 'Waiting on the customer', nem: 'With NEM', none: 'Finished' };

/** The steps staff can move this claim to now, in the lifecycle's order. */
export function nextStaffSteps(step: ClaimStep): ClaimStep[] {
  return (TRANSITIONS[step] || []).filter((s) => STEPS[s].actor === 'staff');
}

/** What the customer can do next, when the claim waits on them. */
function customerNext(step: ClaimStep): string | null {
  const theirs = (TRANSITIONS[step] || []).filter((s) => STEPS[s].actor === 'customer');
  if (!theirs.length) return null;
  if (theirs.includes('offer_accepted')) return 'The customer can accept or query the offer from their dashboard.';
  return null;
}

export interface ClaimStatusPanelProps {
  claim: ClaimBlock;
  /** Opens the status dialog, with the step chosen here (or none, to choose in the dialog). */
  onChangeStatus: (step?: ClaimStep) => void;
  /** Whether this person may move the claim (claims staff for this unit, admins). */
  canChange?: boolean;
}

const ClaimStatusPanel: React.FC<ClaimStatusPanelProps> = ({ claim, onChangeStatus, canChange = true }) => {
  const current = STEPS[claim.step];
  const terminal = claim.stage === 'closed' || claim.stage === 'declined';
  const options = nextStaffSteps(claim.step);
  const days = daysSinceNotification(claim);
  const history = (claim.history || []).slice().sort((a, b) => (b.at || 0) - (a.at || 0));
  const theirMove = customerNext(claim.step);
  const currentIndex = stageIndex(claim.stage);

  return (
    <AnswerSection
      id="claim-status"
      title="Claim status"
      actions={canChange && !terminal ? (
        <HeaderButton tone="primary" onClick={() => onChangeStatus()} icon={<ArrowRightCircle className="h-4 w-4" aria-hidden />}>
          Change status
        </HeaderButton>
      ) : undefined}
    >
      <div className="grid gap-8 lg:grid-cols-2" data-testid="claim-status-panel">
        <div className="space-y-5">
          <div>
            <p className="text-[13px] font-medium text-muted-foreground">Now</p>
            <p className="mt-0.5 text-xl font-semibold text-foreground" data-testid="claim-current-step">{current.label}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <StatusPill tone={claim.stage === 'declined' ? 'danger' : claim.stage === 'closed' ? 'success' : 'info'}>
                {terminal ? STAGE_LABELS[claim.stage] : `Stage ${currentIndex + 1} of ${CUSTOMER_STAGES.length}: ${STAGE_LABELS[claim.stage]}`}
              </StatusPill>
              <StatusPill tone={claim.waitingOn === 'customer' ? 'warning' : 'neutral'}>{WAITING[claim.waitingOn] || WAITING.nem}</StatusPill>
            </div>
          </div>

          <ol className="flex flex-wrap gap-1.5" aria-label="Claim stages">
            {CUSTOMER_STAGES.map((stage, index) => {
              const active = claim.stage === stage;
              const done = currentIndex > index || claim.stage === 'closed';
              return (
                <li key={stage} aria-current={active ? 'step' : undefined}
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${active ? 'border-primary bg-primary text-white' : done ? 'border-success-line bg-success-soft text-success' : 'border-border bg-white text-muted-foreground'}`}>
                  {index + 1}. {STAGE_LABELS[stage]}
                </li>
              );
            })}
          </ol>

          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-[13px] font-medium text-muted-foreground">Days since notification</dt>
              <dd className={`mt-0.5 text-[15px] ${days !== null && days > 45 ? 'font-semibold text-destructive' : 'text-foreground'}`}>{days ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-[13px] font-medium text-muted-foreground">Target date</dt>
              <dd className="mt-0.5 text-[15px] text-foreground">{formatDisplayDate(claim.targetDate)}</dd>
            </div>
          </dl>

          <div>
            <p className="mb-2 text-[13px] font-medium text-muted-foreground">{terminal ? 'Next steps' : 'Can move to'}</p>
            {terminal ? (
              <p className="text-sm text-muted-foreground">This claim is {claim.stage === 'closed' ? 'closed' : 'declined'}. It cannot move any further.</p>
            ) : (
              <>
                {options.length > 0 && canChange && (
                  <div className="flex flex-wrap gap-2" data-testid="claim-next-steps">
                    {options.map((step) => (
                      <HeaderButton key={step} tone={step === 'declined' ? 'danger' : 'secondary'} onClick={() => onChangeStatus(step)}>
                        {STEPS[step].label}
                      </HeaderButton>
                    ))}
                  </div>
                )}
                {options.length > 0 && !canChange && <p className="text-sm text-muted-foreground">{options.map((s) => STEPS[s].label).join(', ')}</p>}
                {theirMove && <p className="mt-2 text-sm text-muted-foreground">{theirMove}</p>}
              </>
            )}
          </div>
        </div>

        <div>
          <p className="mb-3 text-[13px] font-medium text-muted-foreground">History</p>
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes recorded yet.</p>
          ) : (
            <ol className="relative ml-1.5 space-y-4 border-l-2 border-border" data-testid="claim-status-history">
              {history.map((entry, index) => {
                const reason = entry.step === 'declined' && !entry.label && claim.decision?.outcome === 'decline' ? claim.decision.reason : '';
                return (
                  <li key={`${entry.step}-${entry.at}-${index}`} className="relative ml-4">
                    <span aria-hidden className={`absolute -left-[23px] top-1.5 h-3 w-3 rounded-full border-2 ${index === 0 ? 'border-primary bg-primary' : 'border-input bg-white'}`} />
                    <p className="text-sm font-semibold text-foreground">{historyEntryLabel(entry)}</p>
                    <p className="text-[13px] text-muted-foreground">
                      {formatDisplayDateTime(entry.at)}{entry.byName ? ` · ${entry.byName}` : ''}
                    </p>
                    {reason && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground"><span className="font-medium">Reason: </span>{reason}</p>}
                    {entry.note && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">{entry.note}</p>}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>
    </AnswerSection>
  );
};

export default ClaimStatusPanel;
