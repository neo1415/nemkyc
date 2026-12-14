import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Download, FileText, Lock, SearchX } from 'lucide-react';
import { EmptyState, ErrorState, StatusPill } from './States';
import { statusLabel, statusTone } from './StaffTablePage';
import { cn } from '../../lib/utils';
import { toDateSafe } from '../../utils/toDateSafe';
import { lifecycleStatus, type ClaimBlock } from '../../lib/claimLifecycle';
import { formatDisplayDate } from '../../utils/dateFormatter';

/**
 * Pieces for reading one submission: a header (form name, ticket, date, status, actions),
 * sectioned answer cards drawn as definition lists, document rows, and the loading, not found,
 * no permission and error states. Used by the staff viewers and the customer's own view.
 *
 * An empty answer is never hidden: it reads "Not answered" in faint text so nothing looks lost.
 */

/** True when there is nothing to show for an answer. "N/A" is what older helpers return for empty. */
export function isUnanswered(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' || trimmed === 'N/A';
  }
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

export const NotAnswered: React.FC<{ children?: React.ReactNode }> = ({ children = 'Not answered' }) => (
  <span className="text-subtle">{children}</span>
);

/** Set by <AnswerList> so an <Answer> knows whether it already sits inside a <dl>. */
const InAnswerList = React.createContext(false);

/** One label and its answer. Inside an <AnswerList> it is a row of the list; on its own it brings its own <dl>. */
export const Answer: React.FC<{
  label: React.ReactNode;
  value?: React.ReactNode;
  /** Takes the full row on desktop (long text, addresses, lists). */
  wide?: boolean;
  /** Replaces "Not answered" when the empty value means something else (e.g. "Not uploaded"). */
  emptyText?: string;
  children?: React.ReactNode;
  className?: string;
}> = ({ label, value, wide, emptyText, children, className }) => {
  const inList = React.useContext(InAnswerList);
  const content = children ?? value;
  const row = (
    <div className={cn('min-w-0', wide && 'sm:col-span-2', className)}>
      <dt className="text-[13px] font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-wrap break-words text-[15px] text-foreground">
        {isUnanswered(content) ? <NotAnswered>{emptyText}</NotAnswered> : content}
      </dd>
    </div>
  );
  return inList ? row : <dl>{row}</dl>;
};

/** Two columns on desktop, one on a phone. */
export const AnswerList: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <dl className={cn('grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2', className)}>
    <InAnswerList.Provider value>{children}</InAnswerList.Provider>
  </dl>
);

/** A white card with a section title. */
export const AnswerSection: React.FC<{
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
}> = ({ title, description, actions, children, className, id }) => (
  <section id={id} className={cn('rounded-2xl border border-border bg-white', className)}>
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
    <div className="px-5 py-5 sm:px-6">{children}</div>
  </section>
);

/** A sub-heading inside a section, e.g. "Director 2". */
export const AnswerGroupTitle: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <h3 className={cn('mb-3 text-[15px] font-semibold text-foreground', className)}>{children}</h3>
);

export const DocumentList: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <ul className={cn('divide-y divide-border rounded-xl border border-border', className)}>{children}</ul>
);

/** One uploaded document: its name and a download (or open) action, or "Not uploaded". */
export const DocumentRow: React.FC<{
  name: React.ReactNode;
  /** Whether a file is there. When false the row says "Not uploaded". */
  available: boolean;
  onDownload?: () => void;
  href?: string;
  actionLabel?: string;
  busy?: boolean;
  detail?: React.ReactNode;
}> = ({ name, available, onDownload, href, actionLabel = 'Download', busy, detail }) => {
  const actionClass =
    'inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border border-input bg-white px-3 text-sm font-semibold text-foreground hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-wait disabled:opacity-60';
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <FileText className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="break-words text-[15px] font-medium text-foreground">{name}</p>
        {detail && <p className="text-[13px] text-muted-foreground">{detail}</p>}
        {!available && <p className="text-[13px] text-subtle">Not uploaded</p>}
      </div>
      {available && href && (
        <a href={href} target="_blank" rel="noreferrer" className={actionClass}>
          <Download className="h-4 w-4" aria-hidden />
          {actionLabel}
        </a>
      )}
      {available && !href && onDownload && (
        <button type="button" onClick={onDownload} disabled={busy} className={actionClass}>
          <Download className="h-4 w-4" aria-hidden />
          {busy ? 'Downloading…' : actionLabel}
        </button>
      )}
    </li>
  );
};

/** The status of a submission as a pill. Accepts any status word. */
export const SubmissionStatus: React.FC<{ status?: unknown }> = ({ status }) =>
  isUnanswered(status) ? null : <StatusPill tone={statusTone(status)}>{statusLabel(status)}</StatusPill>;

/** Header for one submission: back link, form name, ticket, date and status, actions on the right. */
export const SubmissionHeader: React.FC<{
  title: React.ReactNode;
  ticketId?: string | null;
  submittedAt?: string | null;
  status?: unknown;
  /** A claim's lifecycle block. When it has a step, the header shows "Stage · Step" instead of `status`. */
  claim?: unknown;
  /** Extra pills or notes after the status. */
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  backTo?: string;
  onBack?: () => void;
  backLabel?: string;
  className?: string;
}> = ({ title, ticketId, submittedAt, status, claim, meta, actions, backTo, onBack, backLabel = 'Back', className }) => {
  const lifecycle = lifecycleStatus({ claim: claim as Partial<ClaimBlock> | null | undefined });
  const backClass =
    'inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';
  return (
    <div className={cn('space-y-3', className)}>
      {backTo ? (
        <Link to={backTo} className={backClass}>
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {backLabel}
        </Link>
      ) : onBack ? (
        <button type="button" onClick={onBack} className={backClass}>
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {backLabel}
        </button>
      ) : null}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">{title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
            {ticketId && (
              <span>
                Ticket <span className="font-semibold text-foreground" data-testid="ticket-id-value">{ticketId}</span>
              </span>
            )}
            {submittedAt && <span>Submitted {submittedAt}</span>}
            {lifecycle ? (
              <StatusPill tone={lifecycle.tone}>{lifecycle.label}</StatusPill>
            ) : (
              <SubmissionStatus status={status} />
            )}
            {meta}
          </div>
        </div>
        {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
};

/** Grey blocks shaped like a submission while it loads. */
export const SubmissionSkeleton: React.FC<{ label?: string }> = ({ label = 'Loading submission' }) => (
  <div role="status" aria-live="polite" className="space-y-6">
    <span className="sr-only">{label}</span>
    <div className="space-y-3">
      <div className="h-4 w-16 animate-pulse rounded bg-sunken motion-reduce:animate-none" />
      <div className="h-8 w-2/3 max-w-md animate-pulse rounded bg-sunken motion-reduce:animate-none" />
      <div className="h-4 w-1/2 max-w-sm animate-pulse rounded bg-sunken motion-reduce:animate-none" />
    </div>
    {[0, 1].map((card) => (
      <div key={card} className="rounded-2xl border border-border bg-white p-6">
        <div className="mb-5 h-5 w-40 animate-pulse rounded bg-sunken motion-reduce:animate-none" />
        <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="space-y-2">
              <div className="h-3 w-24 animate-pulse rounded bg-sunken motion-reduce:animate-none" />
              <div className="h-4 w-3/4 animate-pulse rounded bg-sunken motion-reduce:animate-none" />
            </div>
          ))}
        </div>
      </div>
    ))}
  </div>
);

export const SubmissionNotFound: React.FC<{ action?: React.ReactNode; description?: React.ReactNode }> = ({
  action,
  description = 'It may have been deleted, or the link is wrong. Go back to the list and open it again.',
}) => <EmptyState icon={SearchX} title="Submission not found" description={description} action={action} />;

export const SubmissionNoPermission: React.FC<{ action?: React.ReactNode; description?: React.ReactNode }> = ({
  action,
  description = 'Your account can’t open this submission. If you need it, ask an administrator for access.',
}) => <EmptyState icon={Lock} title="You don’t have access to this submission" description={description} action={action} />;

export const SubmissionError: React.FC<{ onRetry?: () => void }> = ({ onRetry }) => (
  <ErrorState
    title="This submission didn’t load"
    description="Check your connection and try again. If it keeps happening, tell the IT team."
    onRetry={onRetry}
  />
);

/** A plain link back to a list, for use as the action of the states above. */
export const BackToListLink: React.FC<{ to: string; label?: string }> = ({ to, label = 'Back to the list' }) => (
  <Link
    to={to}
    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-input bg-white px-4 font-semibold text-foreground hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
  >
    <ArrowLeft className="h-4 w-4" aria-hidden />
    {label}
  </Link>
);

/** Primary and secondary header buttons in the shared look. */
export const HeaderButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    tone?: 'primary' | 'secondary' | 'danger' | 'success' | 'warning';
    icon?: React.ReactNode;
  }
> = ({ tone = 'secondary', icon, className, children, type = 'button', ...props }) => {
  const tones = {
    primary: 'border-primary bg-primary text-white hover:bg-primary-dark',
    secondary: 'border-input bg-white text-foreground hover:border-primary hover:text-primary',
    danger: 'border-destructive-line bg-white text-destructive hover:bg-destructive-soft',
    success: 'border-success-line bg-white text-success hover:bg-success-soft',
    warning: 'border-warning-line bg-white text-warning hover:bg-warning-soft',
  } as const;
  return (
    <button
      type={type}
      className={cn(
        'inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60',
        tones[tone],
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
};

/**
 * A submission date for the header, e.g. "8 Dec 2026". Reads every stored shape through
 * `toDateSafe`: Date, ISO string, Firestore Timestamp, `{ seconds }`, and the day-first strings older
 * submissions stored ("10/12/2026" is 10 December, "25/09/2026" is 25 September). Text that is not a
 * date is shown as it is; null when there is nothing.
 */
export function formatSubmittedDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (toDateSafe(value)) return formatDisplayDate(value);
  return typeof value === 'string' ? value : null;
}
