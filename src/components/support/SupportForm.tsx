import React, { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { CONTACTS } from '@/components/layout/siteLinks';
import { AttachmentPicker } from '@/components/support/Attachments';
import { supportApi, SupportApiError } from '@/services/supportApi';
import {
  CATEGORY_HINTS, CATEGORY_LABELS, DESCRIPTION_MAX, TICKET_CATEGORIES, validateReport,
  type ReportErrors, type TicketCategory,
} from '@/utils/supportTickets';

const field = 'w-full rounded-xl border border-input bg-white px-3 py-2.5 text-base focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';
const primaryButton = 'inline-flex min-h-[48px] items-center justify-center rounded-xl bg-primary px-6 font-semibold text-white hover:bg-primary/90 disabled:opacity-60';
const quietButton = 'inline-flex min-h-[48px] items-center justify-center rounded-xl border border-input bg-white px-6 font-semibold hover:border-primary hover:text-primary';

export type SentReport = { ref: string; email: string };

interface SupportFormProps {
  /** The page or form the person was on, filled in for them. */
  page?: string;
  /** Preselected category, e.g. a technical problem when opened from a form. */
  category?: TicketCategory;
  /** 'dialog' is tighter and gives a Close button after sending. */
  variant?: 'page' | 'dialog';
  onClose?: () => void;
}

/**
 * The support form: what it is about, what went wrong, the page, screenshots or PDFs, and (for a
 * guest) an email to reply to. After sending it shows the reference and what happens next. Used by
 * the "Report a problem" page and by the Help button's dialog.
 */
const SupportForm: React.FC<SupportFormProps> = ({ page: startPage = '', category: startCategory, variant = 'page', onClose }) => {
  const { user } = useAuth();
  const uid = useId();
  const [category, setCategory] = useState<TicketCategory | ''>(startCategory ?? '');
  const [description, setDescription] = useState('');
  const [page, setPage] = useState(startPage);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<ReportErrors>({});
  const [failure, setFailure] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<SentReport | null>(null);
  const sentHeading = useRef<HTMLHeadingElement>(null);
  const dialog = variant === 'dialog';

  useEffect(() => { if (sent) sentHeading.current?.focus(); }, [sent]);

  const replyTo = user ? user.email : email.trim();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const found = validateReport({ description, email: replyTo, category });
    setErrors(found);
    setFailure('');
    const first = found.category ? `${uid}-category-${TICKET_CATEGORIES[0]}` : found.description ? `${uid}-description` : found.email ? `${uid}-email` : '';
    if (first) {
      document.getElementById(first)?.focus();
      return;
    }
    setSending(true);
    try {
      const { ref } = await supportApi.report({ category: category as TicketCategory, description, page, email: replyTo, name, files });
      setSent({ ref, email: replyTo });
      if (!dialog) window.scrollTo({ top: 0 });
    } catch (err) {
      const problem = err instanceof SupportApiError ? err : null;
      if (problem && Object.keys(problem.fields).length) setErrors(problem.fields);
      else setFailure(problem?.message || 'Your message was not sent. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const startAgain = () => {
    setSent(null);
    setDescription('');
    setFiles([]);
    setErrors({});
  };

  if (sent) {
    return (
      <section aria-labelledby={`${uid}-sent`} data-testid="report-sent">
        <h2 id={`${uid}-sent`} ref={sentHeading} tabIndex={-1} className={`${dialog ? 'text-xl' : 'text-2xl sm:text-3xl'} font-semibold tracking-tight focus:outline-none`}>
          Thank you. We have your message.
        </h2>
        <p className="mt-5 text-sm text-muted-foreground">Your reference</p>
        <p className="font-mono text-2xl font-semibold" data-testid="ticket-ref">{sent.ref}</p>
        <ul className="mt-5 list-disc space-y-2 pl-5 text-[15px] leading-relaxed text-ink-soft">
          <li>Our support team has been told and will look into it.</li>
          <li>We will reply by email to <b className="break-all">{sent.email}</b>. Check your spam folder if you do not see it.</li>
          {user
            ? <li>You can also follow it, and answer us, on this request's page.</li>
            : <li>Keep the reference. If you write to us again about this, mention it.</li>}
          <li>If this is about a claim that cannot wait, call {CONTACTS.claimsPhone.label}.</li>
        </ul>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          {user
            ? <Link to={`/support/requests/${sent.ref}`} onClick={onClose} className={primaryButton}>See this request</Link>
            : dialog ? null : <Link to="/" className={primaryButton}>Back to the home page</Link>}
          {dialog && <button type="button" onClick={onClose} className={user ? quietButton : primaryButton}>Close</button>}
          {!dialog && <button type="button" onClick={startAgain} className={quietButton}>Report another problem</button>}
        </div>
      </section>
    );
  }

  const describedBy = (id: string, hint = true) => [hint ? `${uid}-${id}-hint` : '', errors[id as keyof ReportErrors] ? `${uid}-${id}-error` : ''].filter(Boolean).join(' ') || undefined;

  return (
    <form onSubmit={submit} noValidate className={`flex flex-col ${dialog ? 'gap-5' : 'gap-6'}`} data-testid="support-form">
      {failure && <p role="alert" className="rounded-xl border border-destructive-line bg-destructive-soft p-4 text-[15px] text-destructive-strong">{failure}</p>}

      <fieldset aria-describedby={errors.category ? `${uid}-category-error` : undefined}>
        <legend className="font-semibold">What is this about?</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2" data-testid="category-options">
          {TICKET_CATEGORIES.map((value) => (
            <label
              key={value} htmlFor={`${uid}-category-${value}`}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border bg-white p-3 ${category === value ? 'border-primary ring-1 ring-primary' : 'border-input hover:border-line-strong'}`}
            >
              <input
                id={`${uid}-category-${value}`} type="radio" name={`${uid}-category`} value={value}
                checked={category === value} onChange={() => setCategory(value)}
                className="mt-1 h-4 w-4 shrink-0 accent-primary"
              />
              <span>
                <span className="block text-[15px] font-medium">{CATEGORY_LABELS[value]}</span>
                <span className="block text-sm text-muted-foreground">{CATEGORY_HINTS[value]}</span>
              </span>
            </label>
          ))}
        </div>
        {errors.category && <p id={`${uid}-category-error`} role="alert" className="mt-1 text-sm text-destructive-strong">{errors.category}</p>}
      </fieldset>

      <div>
        <label htmlFor={`${uid}-description`} className="font-semibold">What happened?</label>
        <p id={`${uid}-description-hint`} className="mt-1 text-sm text-muted-foreground">
          Say what you were trying to do and what happened. Copy any message the page showed you.
        </p>
        <textarea
          id={`${uid}-description`} rows={dialog ? 5 : 6} maxLength={DESCRIPTION_MAX} required value={description}
          onChange={(e) => setDescription(e.target.value)} data-testid="report-description"
          aria-invalid={Boolean(errors.description)} aria-describedby={describedBy('description')}
          className={`mt-2 ${field} ${errors.description ? 'border-destructive' : ''}`}
        />
        {errors.description && <p id={`${uid}-description-error`} role="alert" className="mt-1 text-sm text-destructive-strong">{errors.description}</p>}
      </div>

      <div>
        <label htmlFor={`${uid}-page`} className="font-semibold">Which page or form? <span className="font-normal text-muted-foreground">(optional)</span></label>
        <input
          id={`${uid}-page`} type="text" maxLength={200} value={page} onChange={(e) => setPage(e.target.value)}
          placeholder="For example: Motor claim form" className={`mt-2 ${field}`}
        />
      </div>

      <AttachmentPicker files={files} onChange={setFiles} error={errors.files} disabled={sending} />

      {user ? (
        <div>
          <p className="font-semibold">Your email</p>
          <p className="mt-1 break-all text-[15px]" data-testid="account-email">{user.email}</p>
          <p className="mt-1 text-sm text-muted-foreground">We reply to the email on your account.</p>
        </div>
      ) : (
        <div className={`grid gap-6 ${dialog ? 'sm:grid-cols-2 sm:gap-4' : ''}`}>
          <div>
            <label htmlFor={`${uid}-email`} className="font-semibold">Your email</label>
            <p id={`${uid}-email-hint`} className="mt-1 text-sm text-muted-foreground">We reply here. No account needed.</p>
            <input
              id={`${uid}-email`} type="email" inputMode="email" autoComplete="email" required maxLength={254} value={email}
              onChange={(e) => setEmail(e.target.value)} data-testid="report-email"
              aria-invalid={Boolean(errors.email)} aria-describedby={describedBy('email')}
              className={`mt-2 ${field} ${errors.email ? 'border-destructive' : ''}`}
            />
            {errors.email && <p id={`${uid}-email-error`} role="alert" className="mt-1 text-sm text-destructive-strong">{errors.email}</p>}
          </div>
          <div>
            <label htmlFor={`${uid}-name`} className="font-semibold">Your name <span className="font-normal text-muted-foreground">(optional)</span></label>
            {dialog && <p className="mt-1 text-sm text-muted-foreground" aria-hidden>&nbsp;</p>}
            <input
              id={`${uid}-name`} type="text" autoComplete="name" maxLength={120} value={name}
              onChange={(e) => setName(e.target.value)} className={`mt-2 ${field}`}
            />
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row">
        <button type="submit" disabled={sending} className={`w-full sm:w-auto ${primaryButton}`}>
          {sending ? 'Sending…' : 'Send to support'}
        </button>
        {dialog && <button type="button" onClick={onClose} className={`w-full sm:w-auto ${quietButton}`}>Cancel</button>}
      </div>
    </form>
  );
};

export default SupportForm;
