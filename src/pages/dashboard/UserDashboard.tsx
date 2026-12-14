import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ChevronDown, FileText } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getUserSubmissions, subscribeToUserSubmissions, type SubmissionCard } from '../../services/userSubmissionsService';
import { rolesMatch } from '../../utils/roleNormalization';
import { CUSTOMER_STAGES, STAGE_LABELS } from '../../lib/claimLifecycle';
import { FAMILY_LABELS, submissionFamily } from '../../lib/submissionFamilies';
import { isCmsSubmissionCollection } from '../../config/cmsSubmissions';
import { formatDate } from '../../formEngine';
import AccountPanel from '../../components/dashboard/customer/AccountPanel';
import YourSupportRequests from '../../components/support/YourSupportRequests';
import UnfinishedForms from '../../components/dashboard/customer/UnfinishedForms';
import InfoRequestsDue from '../../components/dashboard/customer/InfoRequestsDue';
import { daysAgo, formStatus, formTitle, summariseClaim, type ClaimSummary } from '../../components/dashboard/customer/claimSummary';
import { CONTACTS } from '@/components/layout/siteLinks';
import HelpContactsPanel from '../../components/dashboard/HelpContactsPanel';

// Brokers manage identity collection lists from their dashboard.
const IdentityListsDashboard = lazy(() => import('../admin/IdentityListsDashboard'));

type TabId = 'overview' | 'account' | 'identity' | 'help';
type ClaimItem = { submission: SubmissionCard; summary: ClaimSummary };

const viewPath = (s: SubmissionCard) => `/submission/${s.collection}/${s.id}`;

/** One sent form with its status word; `family` adds the KYC/CDD/NFIU pill. */
function FormRow({ s, family }: { s: SubmissionCard; family?: string }) {
  const st = formStatus(s.status);
  return (
    <li>
      <Link to={viewPath(s)} data-testid="form-row" className="flex flex-col gap-1 px-5 py-4 hover:bg-background sm:flex-row sm:items-center sm:gap-6">
        <span className="min-w-0 flex-1">
          <span className="font-semibold">{formTitle(s.formType)}</span>
          {family && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{family}</span>}
          <span className="mt-0.5 block text-sm text-muted-foreground"><span className="font-mono">{s.ticketId}</span> · sent {formatDate(s.submittedAt)}</span>
        </span>
        <span className={`text-sm font-medium ${st.tone === 'good' ? 'text-emerald-700' : st.tone === 'bad' ? 'text-destructive' : 'text-muted-foreground'}`}>{st.label}</span>
      </Link>
    </li>
  );
}

function Progress({ summary }: { summary: ClaimSummary }) {
  const total = CUSTOMER_STAGES.length;
  const current = Math.min(summary.progress, total - 1);
  const label = summary.finished
    ? summary.declined ? 'Declined' : 'Closed'
    : `Step ${current + 1} of ${total}: ${STAGE_LABELS[CUSTOMER_STAGES[current]]}`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-1" aria-hidden>
        {CUSTOMER_STAGES.map((stage, i) => (
          <span key={stage} className={`h-1.5 flex-1 rounded-full ${
            summary.declined ? 'bg-border' : i < summary.progress ? 'bg-primary' : i === summary.progress ? 'bg-primary/45' : 'bg-border'}`} />
        ))}
      </div>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

function AttentionRow({ item }: { item: ClaimItem }) {
  const { submission: s, summary } = item;
  return (
    <li className="flex flex-col gap-4 rounded-2xl border border-warning-line bg-warning-soft p-5 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-warning-strong">{formTitle(s.formType)} · <span className="font-mono">{s.ticketId}</span></p>
        <p className="mt-1 text-lg font-semibold">{summary.headline}</p>
        <p className="mt-1 text-[15px] text-muted-foreground">
          {summary.missingDocuments.length ? `Still needed: ${summary.missingDocuments.join(', ')}.` : summary.detail}
          {summary.daysSince !== null && <> Sent {daysAgo(summary.daysSince)}.</>}
        </p>
      </div>
      <Link to={viewPath(s)} className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-5 font-semibold text-white hover:bg-primary/90">
        {summary.action} <ArrowRight className="h-4 w-4" aria-hidden />
      </Link>
    </li>
  );
}

function ClaimRow({ item }: { item: ClaimItem }) {
  const { submission: s, summary } = item;
  return (
    <li>
      <Link to={viewPath(s)} data-testid="claim-row"
        className="grid gap-3 px-5 py-4 transition-colors hover:bg-background sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] sm:items-center sm:gap-6">
        <div className="min-w-0">
          <p className="font-semibold">{formTitle(s.formType)}</p>
          <p className="mt-0.5 text-sm text-muted-foreground"><span className="font-mono">{s.ticketId}</span> · sent {formatDate(s.submittedAt)}</p>
        </div>
        <div className="min-w-0">
          <p className={`mb-2 text-sm font-medium ${summary.needsYou ? 'text-warning-strong' : summary.declined ? 'text-destructive' : 'text-foreground'}`}>{summary.headline}</p>
          <Progress summary={summary} />
        </div>
        <span className="hidden items-center gap-1 text-sm font-semibold text-primary sm:inline-flex">View <ArrowRight className="h-4 w-4" aria-hidden /></span>
      </Link>
    </li>
  );
}

function StartButtons({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`flex flex-col gap-3 sm:flex-row ${compact ? '' : 'sm:justify-center'}`}>
      <Link to="/claims" className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-primary px-5 font-semibold text-white hover:bg-primary/90">
        Make a claim <ArrowRight className="h-4 w-4" aria-hidden />
      </Link>
      <Link to="/#compliance" className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-input bg-white px-5 font-semibold hover:border-primary hover:text-primary">
        Fill in a KYC, CDD or NFIU form
      </Link>
    </div>
  );
}

const UserDashboard: React.FC = () => {
  const { user, firebaseUser } = useAuth();
  const [submissions, setSubmissions] = useState<SubmissionCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [params, setParams] = useSearchParams();
  const isBroker = rolesMatch(user?.role, 'broker');
  const requested = params.get('tab') as TabId | null;
  const tab: TabId = requested === 'account' || requested === 'help' || (requested === 'identity' && isBroker) ? requested : 'overview';
  const setTab = (t: TabId) => setParams(t === 'overview' ? {} : { tab: t }, { replace: true });

  useEffect(() => {
    if (!user?.email) { setLoading(false); return; }
    let live = true;
    getUserSubmissions(user.email)
      .then(items => { if (live) setSubmissions(items); })
      .catch(() => { if (live) setLoadError(true); })
      .finally(() => { if (live) setLoading(false); });
    const unsubscribe = subscribeToUserSubmissions(user.email, items => { if (live) { setSubmissions(items); setLoadError(false); } });
    return () => { live = false; unsubscribe(); };
  }, [user?.email]);

  const { attention, inProgress, finished, forms, otherForms } = useMemo(() => {
    const claims: ClaimItem[] = [];
    const formsList: SubmissionCard[] = [];
    const cmsList: SubmissionCard[] = [];
    for (const s of submissions) {
      // Forms made in the Form CMS (any area) are listed on their own, with their status word.
      if (isCmsSubmissionCollection(s.collection)) cmsList.push(s);
      else if (submissionFamily(s.collection, s.formType) === 'claims') claims.push({ submission: s, summary: summariseClaim(s) });
      else formsList.push(s);
    }
    const byNewest = (a: ClaimItem, b: ClaimItem) => b.submission.submittedAt.getTime() - a.submission.submittedAt.getTime();
    // Longest-waiting first: the oldest request is the most urgent.
    const byWaiting = (a: ClaimItem, b: ClaimItem) => (b.summary.daysSince ?? 0) - (a.summary.daysSince ?? 0);
    return {
      attention: claims.filter(c => c.summary.needsYou).sort(byWaiting),
      inProgress: claims.filter(c => !c.summary.needsYou && !c.summary.finished).sort(byNewest),
      finished: claims.filter(c => c.summary.finished).sort(byNewest),
      forms: formsList.sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime()),
      otherForms: cmsList.sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime()),
    };
  }, [submissions]);

  if (!user) return null;
  const firstName = (user.name || '').trim().split(/\s+/)[0];
  const nothingYet = !loading && !loadError && submissions.length === 0;
  const tabs: [TabId, string][] = [['overview', 'Overview'], ...(isBroker ? [['identity', 'Identity collection'] as [TabId, string]] : []), ['account', 'Account'], ['help', 'Help']];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:px-8">
        <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{firstName ? `Hello, ${firstName}` : 'Your account'}</h1>
            <p className="mt-2 text-muted-foreground">
              {loading ? 'Loading your claims and forms…'
                : attention.length ? `${attention.length} claim${attention.length === 1 ? ' needs' : 's need'} something from you.`
                : inProgress.length ? `${inProgress.length} claim${inProgress.length === 1 ? ' is' : 's are'} with us. Nothing is needed from you right now.`
                : 'Everything you send us appears here.'}
            </p>
          </div>
          {!nothingYet && <StartButtons compact />}
        </header>

        <nav role="tablist" aria-label="Account sections" className="mt-8 flex gap-1 overflow-x-auto border-b border-border">
          {tabs.map(([id, label]) => (
            <button key={id} role="tab" type="button" aria-selected={tab === id} aria-controls={`panel-${id}`} id={`tab-${id}`} onClick={() => setTab(id)}
              className={`-mb-px whitespace-nowrap border-b-2 px-4 py-3 text-[15px] font-semibold ${tab === id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
              {label}
            </button>
          ))}
        </nav>

        {tab === 'overview' && (
          <div role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" className="mt-8 flex flex-col gap-10">
            {loadError && (
              <div role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-[15px]">
                <b>We couldn't load your claims and forms.</b> Check your connection and refresh the page. If it keeps happening, call <a href={CONTACTS.supportPhone.href} className="font-semibold underline">{CONTACTS.supportPhone.label}</a>.
              </div>
            )}

            {loading && (
              <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading">
                {[0, 1, 2].map(i => <div key={i} className="h-20 animate-pulse rounded-2xl bg-sunken" />)}
              </div>
            )}

            <InfoRequestsDue />

            <UnfinishedForms />

            {nothingYet && (
              <section className="rounded-3xl border border-border bg-white px-6 py-12 text-center sm:px-12">
                <FileText className="mx-auto h-10 w-10 text-line-strong" aria-hidden />
                <h2 className="mt-4 text-2xl font-semibold">Nothing here yet</h2>
                <p className="mx-auto mt-2 max-w-md text-muted-foreground">
                  When you make a claim or send us a form, it appears here and you can follow it step by step.
                </p>
                <div className="mt-8"><StartButtons /></div>
              </section>
            )}

            {attention.length > 0 && (
              <section aria-labelledby="attention-heading" data-testid="needs-attention">
                <h2 id="attention-heading" className="text-xl font-semibold">Needs your attention</h2>
                <ul className="mt-4 flex flex-col gap-3">{attention.map(item => <AttentionRow key={`${item.submission.collection}-${item.submission.id}`} item={item} />)}</ul>
              </section>
            )}

            {inProgress.length > 0 && (
              <section aria-labelledby="progress-heading" data-testid="claims-in-progress">
                <h2 id="progress-heading" className="text-xl font-semibold">Claims with NEM</h2>
                <ul className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-white">
                  {inProgress.map(item => <ClaimRow key={`${item.submission.collection}-${item.submission.id}`} item={item} />)}
                </ul>
              </section>
            )}

            {otherForms.length > 0 && (
              <section aria-labelledby="other-forms-heading" data-testid="other-forms">
                <h2 id="other-forms-heading" className="text-xl font-semibold">Other forms</h2>
                <ul className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-white">
                  {otherForms.map(s => <FormRow key={`${s.collection}-${s.id}`} s={s} />)}
                </ul>
              </section>
            )}

            {forms.length > 0 && (
              <section aria-labelledby="forms-heading" data-testid="compliance-forms">
                <h2 id="forms-heading" className="text-xl font-semibold">KYC, CDD and NFIU forms</h2>
                <ul className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-white">
                  {forms.map(s => <FormRow key={`${s.collection}-${s.id}`} s={s} family={FAMILY_LABELS[submissionFamily(s.collection, s.formType)]} />)}
                </ul>
              </section>
            )}

            {finished.length > 0 && (
              <details className="group rounded-2xl border border-border bg-white" data-testid="finished-claims">
                <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 font-semibold">
                  Finished claims ({finished.length})
                  <ChevronDown className="h-5 w-5 transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <ul className="divide-y divide-border border-t border-border">
                  {finished.map(item => <ClaimRow key={`${item.submission.collection}-${item.submission.id}`} item={item} />)}
                </ul>
              </details>
            )}

            <YourSupportRequests />
          </div>
        )}

        {tab === 'identity' && isBroker && (
          <div role="tabpanel" id="panel-identity" aria-labelledby="tab-identity" className="mt-8">
            <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-sunken" aria-busy="true" />}>
              <IdentityListsDashboard isEmbedded={true} />
            </Suspense>
          </div>
        )}

        {tab === 'account' && (
          <div role="tabpanel" id="panel-account" aria-labelledby="tab-account" className="mt-8">
            <AccountPanel user={user} firebaseUser={firebaseUser} />
          </div>
        )}

        {tab === 'help' && (
          <div role="tabpanel" id="panel-help" aria-labelledby="tab-help" className="mt-8">
            <HelpContactsPanel audience="customer" />
          </div>
        )}
      </div>
    </div>
  );
};

export default UserDashboard;
