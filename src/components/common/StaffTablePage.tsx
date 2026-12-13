import React from 'react';
import { Download } from 'lucide-react';
import { EmptyState, ErrorState, PageHeader, SkeletonRows, StatusPill } from './States';
import { cn } from '../../lib/utils';
import { lifecycleStatus } from '../../lib/claimLifecycle';

/**
 * The frame every staff submissions table shares: a page header with the record count and the
 * Export CSV action, then exactly one of loading, error, empty or the table itself.
 * The grid keeps its own columns, queries, masking and row actions; this only draws around it.
 */

export type StatusTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const SUCCESS = ['approved', 'completed', 'complete', 'verified', 'settled', 'paid', 'closed', 'resolved', 'success', 'accepted'];
const DANGER = ['rejected', 'declined', 'failed', 'denied', 'cancelled', 'canceled', 'expired', 'mismatch'];
const WARNING = ['pending', 'processing', 'in review', 'in_review', 'under review', 'under_review', 'awaiting', 'queued', 'submitted', 'on hold', 'on_hold', 'needs review', 'review'];
const INFO = ['in progress', 'in_progress', 'offer made', 'offer_made', 'link sent', 'link_sent', 'sent', 'open'];

/** Which colour a status word gets. Unknown words stay neutral rather than guess. */
export function statusTone(status: unknown): StatusTone {
  const value = String(status ?? '').trim().toLowerCase();
  if (!value) return 'neutral';
  if (SUCCESS.includes(value)) return 'success';
  if (DANGER.includes(value)) return 'danger';
  if (WARNING.includes(value)) return 'warning';
  if (INFO.includes(value)) return 'info';
  return 'neutral';
}

/** The pill colours as plain values, for Material UI `sx` (e.g. a status Select drawn as a pill). */
export const STATUS_TONE_COLORS: Record<StatusTone, { bg: string; fg: string }> = {
  neutral: { bg: '#f3ece9', fg: '#5b5150' },
  success: { bg: '#ecfdf3', fg: '#067647' },
  warning: { bg: '#fffaeb', fg: '#b54708' },
  danger: { bg: '#fef3f2', fg: '#b42318' },
  info: { bg: '#eff4ff', fg: '#3538cd' },
};

/** `sx` for a small status Select that should look like a StatusPill. */
export function statusSelectSx(status: unknown) {
  const { bg, fg } = STATUS_TONE_COLORS[statusTone(status)];
  return {
    backgroundColor: bg,
    color: fg,
    borderRadius: '999px',
    fontSize: '0.8125rem',
    fontWeight: 600,
    '& .MuiSelect-select': { paddingBlock: '4px' },
    '& .MuiSvgIcon-root': { color: fg },
    '& .MuiOutlinedInput-notchedOutline': { border: 'none' },
  } as const;
}

/** "in_review" -> "In review". */
export function statusLabel(status: unknown): string {
  const value = String(status ?? '').trim().replace(/[_-]+/g, ' ');
  if (!value) return 'Unknown';
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

/** A status word as a pill in the palette. */
export const SubmissionStatusPill: React.FC<{ status: unknown; label?: string }> = ({ status, label }) => (
  <StatusPill tone={statusTone(status)}>{label ?? statusLabel(status)}</StatusPill>
);

/**
 * The status of one record in a staff table or header: a claim with a lifecycle block shows its
 * stage and step ("Accept · Offer queried"); anything else shows its `status` word.
 */
export function recordStatus(record: { claim?: unknown; status?: unknown } | null | undefined, fallback = 'pending'): { label: string; tone: StatusTone } {
  const lifecycle = lifecycleStatus(record as Parameters<typeof lifecycleStatus>[0]);
  if (lifecycle) return lifecycle;
  const status = record?.status || fallback;
  return { label: statusLabel(status), tone: statusTone(status) };
}

/** `recordStatus` as a pill. */
type InfoRequestSummary = { status?: unknown; seenAt?: unknown } | null | undefined;

/** The "asked the customer for more information" badge: waiting, or answered and not yet seen by staff. */
export function infoRequestBadge(summary: InfoRequestSummary): { label: string; tone: 'warning' | 'info' } | null {
  if (!summary || typeof summary !== 'object') return null;
  if (summary.status === 'waiting') return { label: 'Waiting for customer', tone: 'warning' };
  if (summary.status === 'answered' && !summary.seenAt) return { label: 'Information received', tone: 'info' };
  return null;
}

export const RecordStatusPill: React.FC<{ record: { claim?: unknown; status?: unknown; infoRequest?: InfoRequestSummary } | null | undefined; fallback?: string }> = ({ record, fallback }) => {
  const { label, tone } = recordStatus(record, fallback);
  const badge = infoRequestBadge(record?.infoRequest);
  if (!badge) return <StatusPill tone={tone}>{label}</StatusPill>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <StatusPill tone={tone}>{label}</StatusPill>
      <StatusPill tone={badge.tone}>{badge.label}</StatusPill>
    </span>
  );
};

/** "1 submission", "1,204 submissions". */
export function countLabel(count: number, singular = 'submission', plural = `${singular}s`): string {
  return `${count.toLocaleString('en-NG')} ${count === 1 ? singular : plural}`;
}

/** The standard Export CSV button for a table page header. */
export const ExportCsvButton: React.FC<{ onClick: () => void; disabled?: boolean; label?: string }> = ({
  onClick,
  disabled,
  label = 'Export CSV',
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#d9cfcb] bg-white px-4 text-sm font-semibold text-[#1f1a1a] hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
  >
    <Download className="h-4 w-4" aria-hidden />
    {label}
  </button>
);

export interface StaffTablePageProps {
  title: string;
  /** Total records loaded (before any search or filter). */
  count: number;
  /** Rows left after search or filters, when the page has them. */
  shownCount?: number;
  loading: boolean;
  error?: boolean;
  onRetry?: () => void;
  /** Header actions, usually <ExportCsvButton />. */
  actions?: React.ReactNode;
  /** Search and filter controls shown above the table. */
  filters?: React.ReactNode;
  emptyTitle?: string;
  emptyDescription?: React.ReactNode;
  /** Word used in the count line, e.g. "claim". */
  noun?: string;
  className?: string;
  /** The table (usually a DataGrid). */
  children: React.ReactNode;
}

export const StaffTablePage: React.FC<StaffTablePageProps> = ({
  title,
  count,
  shownCount,
  loading,
  error = false,
  onRetry,
  actions,
  filters,
  emptyTitle = 'No submissions yet',
  emptyDescription = 'New submissions appear here as soon as customers send this form.',
  noun = 'submission',
  className,
  children,
}) => {
  const firstLoad = loading && count === 0;
  let description: string;
  if (firstLoad) description = 'Loading submissions…';
  else if (error && count === 0) description = 'Submissions could not be loaded.';
  else if (shownCount !== undefined && shownCount !== count) description = `Showing ${shownCount.toLocaleString('en-NG')} of ${countLabel(count, noun)}`;
  else description = countLabel(count, noun);

  let body: React.ReactNode;
  if (error && count === 0 && !loading) {
    body = (
      <ErrorState
        title="Submissions didn’t load"
        description="Check your connection and try again. If it keeps happening, tell the IT team."
        onRetry={onRetry}
      />
    );
  } else if (firstLoad) {
    body = <SkeletonRows rows={6} label="Loading submissions" />;
  } else if (count === 0) {
    body = <EmptyState title={emptyTitle} description={emptyDescription} />;
  } else {
    body = <div className="w-full overflow-x-auto">{children}</div>;
  }

  return (
    <div className={cn('space-y-6', className)}>
      <PageHeader title={title} description={description} actions={actions} />
      {filters && count > 0 && <div className="flex flex-wrap items-center gap-3">{filters}</div>}
      {body}
    </div>
  );
};
