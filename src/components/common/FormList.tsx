import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Link2 } from 'lucide-react';

/**
 * The lists of forms a customer can start (/claims, /kyc, /cdd, /nfiu): groups of plain rows,
 * each with the form's name, one line on what it is for, a "Start" link, and "Copy link" for
 * brokers and staff who send the form to someone else.
 */

export type FormListItem = {
  id: string;
  title: string;
  description: string;
  /** The form's address. "Copy link" copies this, and the row opens it unless `onOpen` is given. */
  path: string;
  /** Short list of what to have ready, shown as one quiet line. */
  needs?: string[];
  /** For a row that asks a question before opening a form (CDD's NAICOM choice). */
  onOpen?: () => void;
};

/** Copies the form's full address and says so for three seconds. */
export const CopyLinkButton: React.FC<{ path: string; title: string }> = ({ path, title }) => {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${path}`);
      setState('copied');
    } catch (err) {
      console.error('Failed to copy: ', err);
      setState('failed');
    }
    timer.current = window.setTimeout(() => setState('idle'), 3000);
  };

  return (
    <button
      type="button"
      onClick={copy}
      className="relative z-10 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
    >
      {state === 'copied' ? <Check className="h-4 w-4 text-success" aria-hidden /> : <Link2 className="h-4 w-4" aria-hidden />}
      <span aria-live="polite">
        {state === 'copied' ? 'Link copied' : state === 'failed' ? 'Could not copy' : 'Copy link'}
      </span>
      <span className="sr-only"> for {title}</span>
    </button>
  );
};

const rowTarget =
  'text-left text-[15px] font-semibold text-foreground after:absolute after:inset-0 after:rounded-[inherit] after:content-[""] group-hover:text-primary focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-primary/40';

const FormRow: React.FC<{ item: FormListItem }> = ({ item }) => (
  <li className="group relative flex flex-col gap-2 px-4 py-4 transition-colors first:rounded-t-2xl last:rounded-b-2xl hover:bg-background sm:flex-row sm:items-center sm:gap-6 sm:px-5">
    <div className="min-w-0 flex-1">
      {item.onOpen ? (
        <button type="button" onClick={item.onOpen} className={rowTarget}>{item.title}</button>
      ) : (
        <Link to={item.path} className={rowTarget}>{item.title}</Link>
      )}
      <p className="mt-0.5 text-sm text-muted-foreground">{item.description}</p>
      {item.needs && item.needs.length > 0 && (
        <p className="mt-1 text-[13px] text-muted-foreground">
          <span className="font-medium text-foreground">You will need:</span> {item.needs.join('; ')}
        </p>
      )}
    </div>
    <div className="-ml-3 flex shrink-0 items-center justify-between gap-2 sm:ml-0 sm:justify-end">
      <CopyLinkButton path={item.path} title={item.title} />
      <span className="inline-flex items-center gap-1 text-sm font-semibold text-primary" aria-hidden>
        Start <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
      </span>
    </div>
  </li>
);

/** One titled group of form rows. */
export const FormListGroup: React.FC<{ title?: string; description?: string; items: FormListItem[]; headingId?: string }> = ({
  title,
  description,
  items,
  headingId,
}) => (
  <section aria-labelledby={title ? headingId : undefined} className="flex flex-col gap-3">
    {title && (
      <div>
        <h2 id={headingId} className="text-lg font-semibold text-foreground">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
    )}
    <ul className="divide-y divide-border rounded-2xl border border-border bg-white">
      {items.map(item => <FormRow key={item.id} item={item} />)}
    </ul>
  </section>
);

/** The page frame shared by the four form lists. */
export const FormListPage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="min-h-screen bg-background text-foreground">
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:px-8">
      {/* A readable column: rows wider than this are hard to scan. */}
      <div className="flex max-w-3xl flex-col gap-8">{children}</div>
    </div>
  </div>
);

/** A quiet block at the end of a list: where to get help choosing. */
export const FormListHelp: React.FC<{ title?: string; children: React.ReactNode }> = ({ title = 'Not sure which form to use?', children }) => (
  <section className="rounded-2xl border border-border bg-white p-5 sm:p-6">
    <h2 className="text-lg font-semibold text-foreground">{title}</h2>
    <div className="mt-2 space-y-3 text-[15px] text-muted-foreground">{children}</div>
  </section>
);
