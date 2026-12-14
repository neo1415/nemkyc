import React from 'react';
import { AnswerSection } from '../common/SubmissionView';
import { decisionHistoryOf } from '../../lib/decisionReason';
import { formatDisplayDateTime } from '../../utils/dateFormatter';

const WORD = { processing: 'Processing', approved: 'Approved', rejected: 'Rejected' } as const;
const ROLE: Record<string, string> = { 'super admin': 'super admin', admin: 'admin', compliance: 'compliance', claims: 'claims officer' };

/**
 * Staff view of every decision on a KYC, CDD or NFIU form, newest first: what was decided, by whom,
 * when, and the reason given for a rejection (decisions.cjs stores them). Nothing when there are none.
 */
const DecisionHistory: React.FC<{ record: Record<string, unknown> | null | undefined }> = ({ record }) => {
  const entries = decisionHistoryOf(record);
  if (entries.length === 0) return null;
  return (
    <AnswerSection title="Decisions" description="Who changed the status, when, and why. The customer sees the latest reason.">
      <ol className="flex flex-col gap-3" data-testid="decision-history">
        {entries.map((entry, index) => (
          <li key={`${entry.at}-${index}`} className="rounded-xl border border-border p-3 text-[15px]">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <strong className={entry.status === 'rejected' ? 'text-destructive' : 'text-foreground'}>{WORD[entry.status]}</strong>
              <span className="text-[13px] text-muted-foreground">
                {formatDisplayDateTime(entry.at, 'Unknown time')} · {entry.byName}
                {entry.byRole && ROLE[entry.byRole] ? ` (${ROLE[entry.byRole]})` : ''}
              </span>
            </p>
            {entry.reason && (
              <p className="mt-1.5 whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-foreground">{entry.reason}</p>
            )}
          </li>
        ))}
      </ol>
    </AnswerSection>
  );
};

export default DecisionHistory;
