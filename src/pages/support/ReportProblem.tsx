import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { CONTACTS } from '@/components/layout/siteLinks';
import { supportApi, SupportApiError } from '@/services/supportApi';
import { DESCRIPTION_MAX, pageFromParam, validateReport } from '@/utils/supportTickets';

const field = 'w-full rounded-xl border border-[#d9cfcb] bg-white px-3 py-2.5 text-base focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';
const primaryButton = 'inline-flex min-h-[48px] items-center justify-center rounded-xl bg-primary px-6 font-semibold text-white hover:bg-primary/90 disabled:opacity-60';
const quietButton = 'inline-flex min-h-[48px] items-center justify-center rounded-xl border border-[#d9cfcb] bg-white px-6 font-semibold hover:border-primary hover:text-primary';

type Sent = { ref: string; email: string };

/**
 * "Report a problem": anyone, signed in or not, tells NEM what went wrong on the website. The
 * report becomes a support ticket, the super admins are emailed, and staff reply by email.
 * Opened with ?from=/some/page, the page field starts filled in.
 */
const ReportProblem: React.FC = () => {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [description, setDescription] = useState('');
  const [page, setPage] = useState(() => pageFromParam(params.get('from')));
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<{ description?: string; email?: string }>({});
  const [failure, setFailure] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);

  const replyTo = user ? user.email : email.trim();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const found = validateReport({ description, email: replyTo });
    setErrors(found);
    setFailure('');
    if (found.description || found.email) {
      document.getElementById(found.description ? 'report-description' : 'report-email')?.focus();
      return;
    }
    setSending(true);
    try {
      const { ref } = await supportApi.report({ description, page, email: replyTo, name });
      setSent({ ref, email: replyTo });
      window.scrollTo({ top: 0 });
    } catch (err) {
      const problem = err instanceof SupportApiError ? err : null;
      if (problem && (problem.fields.description || problem.fields.email)) setErrors(problem.fields);
      else setFailure(problem?.message || 'Your report was not sent. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const startAgain = () => {
    setSent(null);
    setDescription('');
    setErrors({});
  };

  return (
    <div className="min-h-screen bg-[#fbf8f6] text-[#1f1a1a]">
      <div className="mx-auto max-w-2xl px-4 pb-16 pt-8 sm:px-6">
        {sent ? (
          <section aria-labelledby="sent-heading" data-testid="report-sent" className="rounded-3xl border border-[#ece3df] bg-white p-6 sm:p-10">
            <h1 id="sent-heading" tabIndex={-1} className="text-2xl font-semibold tracking-tight sm:text-3xl">Thank you. We have your report.</h1>
            <p className="mt-6 text-sm text-[#5b5150]">Your reference</p>
            <p className="font-mono text-2xl font-semibold" data-testid="ticket-ref">{sent.ref}</p>

            <h2 className="mt-8 text-lg font-semibold">What happens next</h2>
            <ul className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-relaxed text-[#3b3332]">
              <li>Our support team has been told and will look into it.</li>
              <li>We will reply by email to <b className="break-all">{sent.email}</b>. Check your spam folder if you do not see it.</li>
              {user
                ? <li>You can also follow it, and answer us, on this request's page.</li>
                : <li>Keep the reference. If you write to us again about this, mention it.</li>}
              <li>If this is about a claim that cannot wait, call {CONTACTS.claimsPhone.label}.</li>
            </ul>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              {user
                ? <Link to={`/support/requests/${sent.ref}`} className={primaryButton}>See this request</Link>
                : <Link to="/" className={primaryButton}>Back to the home page</Link>}
              <button type="button" onClick={startAgain} className={quietButton}>Report another problem</button>
            </div>
          </section>
        ) : (
          <>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Report a problem</h1>
            <p className="mt-3 text-[#5b5150]">
              Tell us what went wrong on this website and we will look into it. For a question about a claim or a policy,
              call <a href={CONTACTS.claimsPhone.href} className="font-semibold text-[#1f1a1a] underline">{CONTACTS.claimsPhone.label}</a>.
            </p>

            <form onSubmit={submit} noValidate className="mt-8 flex flex-col gap-6 rounded-3xl border border-[#ece3df] bg-white p-6 sm:p-8">
              {failure && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-[15px] text-red-800">{failure}</p>}

              <div>
                <label htmlFor="report-description" className="font-semibold">What went wrong?</label>
                <p id="report-description-hint" className="mt-1 text-sm text-[#5b5150]">
                  Say what you were trying to do and what happened. Copy any message the page showed you.
                </p>
                <textarea
                  id="report-description" rows={6} maxLength={DESCRIPTION_MAX} required value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  aria-invalid={Boolean(errors.description)}
                  aria-describedby={`report-description-hint${errors.description ? ' report-description-error' : ''}`}
                  className={`mt-2 ${field} ${errors.description ? 'border-red-600' : ''}`}
                />
                {errors.description && <p id="report-description-error" role="alert" className="mt-1 text-sm text-red-700">{errors.description}</p>}
              </div>

              <div>
                <label htmlFor="report-page" className="font-semibold">Which page or form? <span className="font-normal text-[#5b5150]">(optional)</span></label>
                <input
                  id="report-page" type="text" maxLength={200} value={page} onChange={(e) => setPage(e.target.value)}
                  placeholder="For example: Motor claim form" className={`mt-2 ${field}`}
                />
              </div>

              {user ? (
                <div>
                  <p className="font-semibold">Your email</p>
                  <p className="mt-1 break-all text-[15px]" data-testid="account-email">{user.email}</p>
                  <p className="mt-1 text-sm text-[#5b5150]">We reply to the email on your account.</p>
                </div>
              ) : (
                <>
                  <div>
                    <label htmlFor="report-email" className="font-semibold">Your email</label>
                    <p id="report-email-hint" className="mt-1 text-sm text-[#5b5150]">We reply to this address. You do not need an account.</p>
                    <input
                      id="report-email" type="email" inputMode="email" autoComplete="email" required maxLength={254} value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      aria-invalid={Boolean(errors.email)}
                      aria-describedby={`report-email-hint${errors.email ? ' report-email-error' : ''}`}
                      className={`mt-2 ${field} ${errors.email ? 'border-red-600' : ''}`}
                    />
                    {errors.email && <p id="report-email-error" role="alert" className="mt-1 text-sm text-red-700">{errors.email}</p>}
                  </div>
                  <div>
                    <label htmlFor="report-name" className="font-semibold">Your name <span className="font-normal text-[#5b5150]">(optional)</span></label>
                    <input
                      id="report-name" type="text" autoComplete="name" maxLength={120} value={name}
                      onChange={(e) => setName(e.target.value)} className={`mt-2 ${field}`}
                    />
                  </div>
                </>
              )}

              <div>
                <button type="submit" disabled={sending} className={`w-full sm:w-auto ${primaryButton}`}>
                  {sending ? 'Sending…' : 'Send report'}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
};

export default ReportProblem;
