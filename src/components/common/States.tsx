import React from 'react';
import { AlertTriangle, Inbox, Loader2, RefreshCw, type LucideIcon } from 'lucide-react';
import { cn } from '../../lib/utils';

/**
 * Shared page pieces for every screen: a page header and the loading, empty and error states.
 * Each state says what is happening in plain words and, where it can, what to do next.
 */

export const PageHeader: React.FC<{
  title: string;
  description?: React.ReactNode;
  eyebrow?: string;
  actions?: React.ReactNode;
  className?: string;
}> = ({ title, description, eyebrow, actions, className }) => (
  <div className={cn('flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between', className)}>
    <div className="min-w-0">
      {eyebrow && <p className="text-sm font-medium text-muted-foreground">{eyebrow}</p>}
      <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">{title}</h1>
      {description && <p className="mt-1 max-w-2xl text-[15px] text-muted-foreground">{description}</p>}
    </div>
    {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
  </div>
);

/** Grey placeholder blocks shaped like the content that is on its way. */
export const SkeletonRows: React.FC<{ rows?: number; label?: string; className?: string }> = ({
  rows = 5,
  label = 'Loading',
  className,
}) => (
  <div role="status" aria-live="polite" className={cn('overflow-hidden rounded-2xl border border-border bg-white', className)}>
    <span className="sr-only">{label}</span>
    <div className="h-11 border-b border-border bg-background" />
    {Array.from({ length: rows }, (_, index) => (
      <div key={index} className="flex items-center gap-4 border-b border-border px-5 py-4 last:border-b-0">
        <div className="h-4 w-1/4 animate-pulse rounded bg-sunken motion-reduce:animate-none" />
        <div className="h-4 w-1/3 animate-pulse rounded bg-sunken motion-reduce:animate-none" />
        <div className="ml-auto h-6 w-20 animate-pulse rounded-full bg-sunken motion-reduce:animate-none" />
      </div>
    ))}
  </div>
);

export const SkeletonCards: React.FC<{ count?: number; label?: string; className?: string }> = ({
  count = 4,
  label = 'Loading',
  className,
}) => (
  <div role="status" aria-live="polite" className={cn('grid gap-4 sm:grid-cols-2 lg:grid-cols-4', className)}>
    <span className="sr-only">{label}</span>
    {Array.from({ length: count }, (_, index) => (
      <div key={index} className="h-[112px] animate-pulse rounded-2xl bg-sunken motion-reduce:animate-none" />
    ))}
  </div>
);

/** A spinner with words, for short waits where the shape of the result is unknown. */
export const LoadingState: React.FC<{ label?: string; className?: string }> = ({ label = 'Loading…', className }) => (
  <div role="status" aria-live="polite" className={cn('flex items-center justify-center gap-3 py-16 text-[15px] text-muted-foreground', className)}>
    <Loader2 className="h-5 w-5 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
    {label}
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description?: React.ReactNode;
  icon?: LucideIcon;
  action?: React.ReactNode;
  className?: string;
}> = ({ title, description, icon: Icon = Inbox, action, className }) => (
  <div className={cn('rounded-2xl border border-dashed border-input bg-white px-6 py-12 text-center', className)}>
    <Icon className="mx-auto h-9 w-9 text-line-strong" aria-hidden />
    <h2 className="mt-3 text-lg font-semibold text-foreground">{title}</h2>
    {description && <p className="mx-auto mt-1 max-w-md text-[15px] text-muted-foreground">{description}</p>}
    {action && <div className="mt-5 flex justify-center">{action}</div>}
  </div>
);

export const ErrorState: React.FC<{
  title?: string;
  description?: React.ReactNode;
  onRetry?: () => void;
  className?: string;
}> = ({ title = 'This didn’t load', description = 'Check your connection and try again. If it keeps happening, tell the IT team.', onRetry, className }) => (
  <div role="alert" className={cn('rounded-2xl border border-destructive-line bg-destructive-soft px-6 py-8 text-center', className)}>
    <AlertTriangle className="mx-auto h-8 w-8 text-destructive" aria-hidden />
    <h2 className="mt-3 text-lg font-semibold text-foreground">{title}</h2>
    <p className="mx-auto mt-1 max-w-md text-[15px] text-muted-foreground">{description}</p>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-input bg-white px-4 font-semibold text-foreground hover:border-primary hover:text-primary"
      >
        <RefreshCw className="h-4 w-4" aria-hidden />
        Try again
      </button>
    )}
  </div>
);

/** Small coloured pill for a status word. */
export const StatusPill: React.FC<{ tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info'; children: React.ReactNode }> = ({
  tone = 'neutral',
  children,
}) => {
  const tones = {
    neutral: 'bg-muted text-muted-foreground',
    success: 'bg-success-soft text-success',
    warning: 'bg-warning-soft text-warning',
    danger: 'bg-destructive-soft text-destructive',
    info: 'bg-info-soft text-info',
  } as const;
  return <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', tones[tone])}>{children}</span>;
};
