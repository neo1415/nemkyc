import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { normalizeRole } from '@/utils/roleNormalization';
import ImportDocumentDialog from './ImportDocumentDialog';
import { formCmsApi, type FormDefinition } from '@/services/formCmsApi';
import { formatDate } from '@/formEngine';
import { publishReach } from '@/config/formEngineForms';

const TABS: { id: string; label: string; match: (c: string) => boolean }[] = [
  { id: 'claims', label: 'Claims', match: c => c === 'claims' },
  { id: 'compliance', label: 'KYC / CDD / NFIU', match: c => ['kyc', 'cdd', 'nfiu', 'identity'].includes(c) },
  { id: 'other', label: 'Other', match: c => c === 'other' },
];

function Status({ d }: { d: FormDefinition }) {
  const reach = publishReach(d.formId, undefined, d.standalone === true);
  const note = reach === 'not-on-engine' ? 'Not on the form engine yet' : reach === 'switched-off' ? 'Form engine switched off' : d.importInfo && !d.publishedRevision ? 'From a document' : null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {d.publishedRevision
        ? <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">Published v{d.publishedRevision}</span>
        : <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">Not published</span>}
      {note && <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">{note}</span>}
      {d.draftRevision && <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">{d.publishedRevision ? 'Draft changes' : `Draft v${d.draftRevision}`}</span>}
    </span>
  );
}

export default function FormCmsList() {
  const [forms, setForms] = useState<FormDefinition[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState('claims');
  const [q, setQ] = useState('');
  const [importing, setImporting] = useState(false);
  const navigate = useNavigate();
  const { user } = useAuth();
  const role = normalizeRole(user?.role);
  const canImport = role === 'admin' || role === 'super admin';

  const load = () => {
    setError(null);
    formCmsApi.list().then(r => setForms(r.forms)).catch(e => setError(e.message));
  };
  useEffect(load, []);

  const visibleTabs = useMemo(() => TABS.filter(t => !forms || forms.some(f => t.match(f.category))), [forms]);
  const rows = useMemo(() => (forms ?? [])
    .filter(f => (TABS.find(t => t.id === tab) ?? TABS[0]).match(f.category))
    .filter(f => !q || f.title.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.title.localeCompare(b.title)), [forms, tab, q]);

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-7">
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Form CMS</p>
          <h1 className="text-2xl font-semibold sm:text-3xl">Forms</h1>
          <p className="mt-1 text-muted-foreground">Edit the questions on each form. Changes reach customers only when an admin publishes them, and only for forms on the form engine (the Smart claims for now); publishing any other form doesn't change its customer page yet.</p>
        </div>
        {canImport && (
          <button type="button" onClick={() => setImporting(true)}
            className="inline-flex min-h-[40px] items-center rounded-lg border border-input bg-white px-4 text-sm font-semibold text-primary hover:bg-primary/5">
            Start from a document
          </button>
        )}
      </div>
      {importing && <ImportDocumentDialog onClose={() => setImporting(false)} onImported={formId => navigate(`/admin/forms/${formId}`)} />}

      <div className="flex flex-wrap items-center gap-3 border-b border-border">
        <div role="tablist" aria-label="Form areas" className="flex gap-1">
          {visibleTabs.map(t => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 px-3.5 py-3 text-sm font-semibold ${tab === t.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
              {t.label} {forms && <span className="ml-1 text-xs text-muted-foreground">{forms.filter(f => t.match(f.category)).length}</span>}
            </button>
          ))}
        </div>
        <input aria-label="Search forms" placeholder="Search forms" value={q} onChange={e => setQ(e.target.value)}
          className="mb-2 ml-auto h-10 w-full rounded-lg border border-input px-3 text-sm sm:w-64" />
      </div>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-4 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <span><b>We couldn't load the forms.</b> {error}</span>
          <button onClick={load} className="rounded-lg border border-input bg-white px-3 py-2 font-semibold">Try again</button>
        </div>
      )}

      {!forms && !error && (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading forms">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-14 animate-pulse rounded-lg bg-muted" />)}
        </div>
      )}

      {forms && forms.length === 0 && (
        <div className="rounded-2xl border border-border bg-white p-8 text-center">
          <h2 className="text-lg font-semibold">No forms in the CMS yet</h2>
          <p className="mt-1 text-muted-foreground">An admin loads the existing forms with <code className="rounded bg-muted px-1">apps/backend/scripts/seed-form-cms.cjs</code>. They arrive as drafts.</p>
        </div>
      )}

      {forms && rows.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr><th className="px-4 py-3 font-semibold">Form</th><th className="px-4 py-3 font-semibold">Status</th><th className="px-4 py-3 font-semibold">Last change</th><th className="px-4 py-3"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody>
              {rows.map(f => (
                <tr key={f.formId} className="border-t border-border">
                  <td className="px-4 py-3"><b>{f.title}</b><br /><span className="text-xs text-muted-foreground">{f.route}</span></td>
                  <td className="px-4 py-3"><Status d={f} /></td>
                  <td className="px-4 py-3 text-muted-foreground">{f.updatedAt ? formatDate(f.updatedAt, true) : '—'}</td>
                  <td className="px-4 py-3 text-right"><Link to={`/admin/forms/${f.formId}`} className="inline-flex min-h-[40px] items-center rounded-lg border border-input px-4 font-semibold text-primary hover:bg-primary/5">Edit<span className="sr-only"> {f.title}</span></Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {forms && forms.length > 0 && rows.length === 0 && <p className="text-muted-foreground">No forms match "{q}".</p>}
    </div>
  );
}
