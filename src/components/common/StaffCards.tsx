import React from 'react';
import { cn } from '../../lib/utils';

/**
 * Small building blocks for staff overview pages (dashboard, analytics): a plain number tile and
 * a titled card section. Colours follow the shared palette; no icons, no trend arrows.
 */

export const StatTile: React.FC<{
  label: string;
  value: React.ReactNode;
  /** One line of context under the number. */
  hint?: React.ReactNode;
  className?: string;
}> = ({ label, value, hint, className }) => (
  <div className={cn('min-w-0 rounded-2xl border border-border bg-white p-5', className)}>
    <p className="truncate text-sm font-medium text-muted-foreground">{label}</p>
    <p className="mt-1 text-[28px] font-semibold leading-tight tracking-tight text-foreground tabular-nums">{value}</p>
    {hint && <p className="mt-1 truncate text-[13px] text-subtle">{hint}</p>}
  </div>
);

/** Grid that fits as many tiles per row as there is room for (two at phone width). */
export const StatTileGrid: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <div className={cn('grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-[repeat(auto-fit,minmax(180px,1fr))]', className)}>{children}</div>
);

export const SectionCard: React.FC<{
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** Drop the body padding, e.g. for a table or list that runs edge to edge. */
  flush?: boolean;
  id?: string;
}> = ({ title, description, actions, children, className, flush, id }) => {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section aria-labelledby={headingId} id={id} className={cn('min-w-0 rounded-2xl border border-border bg-white', className)}>
      <div className="flex flex-col gap-2 px-5 pt-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 id={headingId} className="text-lg font-semibold text-foreground">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
      </div>
      <div className={cn(flush ? 'mt-4' : 'p-5')}>{children}</div>
    </section>
  );
};

/** A labelled horizontal bar list: readable where a pie chart is not. Bars are NEM red. */
export const BarList: React.FC<{
  items: Array<{ label: string; value: number; hint?: React.ReactNode }>;
  className?: string;
}> = ({ items, className }) => {
  const max = Math.max(1, ...items.map((item) => item.value));
  return (
    <ul className={cn('space-y-4', className)}>
      {items.map((item) => (
        <li key={item.label}>
          <div className="flex items-baseline justify-between gap-3 text-[15px]">
            <span className="min-w-0 truncate font-medium text-foreground">{item.label}</span>
            <span className="shrink-0 font-semibold tabular-nums text-foreground">{item.value.toLocaleString('en-NG')}</span>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-primary" style={{ width: `${(item.value / max) * 100}%` }} />
          </div>
          {item.hint && <div className="mt-1.5 text-[13px] text-muted-foreground">{item.hint}</div>}
        </li>
      ))}
    </ul>
  );
};
