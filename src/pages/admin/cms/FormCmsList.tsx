import { useEffect, useMemo, useState } from 'react';
import type { GridColDef } from '@mui/x-data-grid';
import StaffDataGrid from '@/components/common/StaffDataGrid';
import { StaffTablePage } from '@/components/common/StaffTablePage';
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
        ? <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success">Published v{d.publishedRevision}</span>
        : <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">Not published</span>}
      {note && <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">{note}</span>}
      {d.draftRevision && <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning-strong">{d.publishedRevision ? 'Draft changes' : `Draft v${d.draftRevision}`}</span>}
    </span>
  );
}

export default function FormCmsList() {
  const [forms, setForms] = useState<FormDefinition[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState('claims');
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
    .sort((a, b) => a.title.localeCompare(b.title)), [forms, tab]);

  const columns = useMemo<GridColDef<FormDefinition>[]>(() => [
    {
      field: 'title',
      headerName: 'Form',
      flex: 1,
      minWidth: 240,
      renderCell: ({ row }) => (
        <span className="min-w-0 py-1 leading-tight">
          <b className="block truncate">{row.title}</b>
          <span className="block truncate text-xs text-muted-foreground">{row.route}</span>
        </span>
      ),
    },
    {
      field: 'status',
      headerName: 'Status',
      width: 300,
      valueGetter: (_v, row) => (row.publishedRevision ? `Published v${row.publishedRevision}` : 'Not published'),
      renderCell: ({ row }) => <Status d={row} />,
    },
    {
      field: 'updatedAt',
      headerName: 'Last change',
      width: 170,
      valueGetter: (_v, row) => (row.updatedAt ? formatDate(row.updatedAt, true) : '—'),
    },
    {
      field: 'edit',
      headerName: 'Actions',
      width: 110,
      sortable: false,
      filterable: false,
      renderCell: ({ row }) => (
        <Link to={`/admin/forms/${row.formId}`} className="inline-flex min-h-[36px] items-center rounded-lg border border-input px-4 font-semibold text-primary hover:bg-primary/5">
          Edit<span className="sr-only"> {row.title}</span>
        </Link>
      ),
    },
  ], []);

  return (
    <>
    {importing && <ImportDocumentDialog onClose={() => setImporting(false)} onImported={formId => navigate(`/admin/forms/${formId}`)} />}
    <StaffTablePage
      title="Forms"
      count={forms?.length ?? 0}
      loading={!forms && !error}
      error={Boolean(error)}
      onRetry={load}
      noun="form"
      filtered={(forms?.length ?? 0) > 0}
      description="Edit the questions on each form. Changes reach customers only when an admin publishes them, and only for forms on the form engine (the Smart claims for now); publishing any other form doesn't change its customer page yet."
      emptyTitle="No forms in the CMS yet"
      emptyDescription="The existing forms are added here as drafts the first time this page opens. If this stays empty, refresh the page."
      actions={
        canImport && (
          <button type="button" onClick={() => setImporting(true)}
            className="inline-flex min-h-[40px] items-center rounded-lg border border-input bg-white px-4 text-sm font-semibold text-primary hover:bg-primary/5">
            Start from a document
          </button>
        )
      }
      filters={
        <div role="tablist" aria-label="Form areas" className="inline-flex rounded-xl bg-muted p-1">
          {visibleTabs.map(t => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={`min-h-[40px] rounded-lg px-3 text-sm font-medium ${tab === t.id ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
              {t.label} {forms && <span className="ml-1 text-xs text-muted-foreground">{forms.filter(f => t.match(f.category)).length}</span>}
            </button>
          ))}
        </div>
      }
    >
      <div style={{ height: 600, width: '100%' }}>
        <StaffDataGrid<FormDefinition>
          rows={rows}
          columns={columns}
          getRowId={(row) => row.formId}
          noun="form"
          // Form definitions are not records: nothing to tick or delete in bulk here.
          selectable={false}
          searchPlaceholder="Search forms"
          getRowHeight={() => 'auto'}
          sx={{ '& .MuiDataGrid-cell': { py: 1, display: 'flex', alignItems: 'center' } }}
        />
      </div>
    </StaffTablePage>
    </>
  );
}
