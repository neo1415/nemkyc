import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { GridActionsCellItem, type GridColDef } from '@mui/x-data-grid';
import StaffDataGrid, { type StaffBulkAction } from '@/components/common/StaffDataGrid';
import { StaffTablePage } from '@/components/common/StaffTablePage';
import { rolesFor } from '@/config/staffAccess';
import { runEachItem } from '@/services/bulkActionsApi';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Menu,
  MenuItem,
} from '@mui/material';
import { Add as AddIcon, MoreVert as MoreIcon, Visibility } from '@mui/icons-material';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/hooks/use-toast';
import type { BatchSummary } from '@/types/remediation';
import BatchUploadDialog from '@/components/remediation/BatchUploadDialog';
import { batchesSummary, describeBatch } from '@/components/remediation/recordStatus';
import { shortDate, toDate, TONE_CLASSES } from '@/components/identity/entryStatus';
import { toMillisSafe } from '@/utils/toDateSafe';
import { BRAND } from '@/theme/brand';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';
const BURGUNDY = BRAND.primary;

type Confirm = { kind: 'send' | 'delete'; batch: BatchSummary } | null;

/**
 * Remediation batches: customers whose NIN or CAC number is missing or wrong on their policy.
 * One row per batch in the shared staff table (search, columns, density, export, bulk delete).
 */

async function deleteBatchOnServer(id: string) {
  const response = await fetch(`${API_BASE_URL}/api/remediation/batches/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'include' });
  if (!response.ok) throw new Error(response.status === 403 ? 'You cannot delete batches.' : 'Not deleted. Try again.');
}
const AdminRemediationBatches: React.FC = () => {
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [batches, setBatches] = useState<BatchSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; batch: BatchSummary } | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const fetchBatches = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const response = await fetch(`${API_BASE_URL}/api/remediation/batches`, { credentials: 'include' });
      if (!response.ok) throw new Error(String(response.status));
      const data = await response.json();
      setBatches(data.batches || []);
    } catch (err) {
      console.error('Error fetching batches:', err);
      setError('Could not load the batches. Check your connection and press Refresh.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user || !isAdmin()) {
      navigate('/unauthorized');
      return;
    }
    fetchBatches();
  }, [user, isAdmin, navigate, fetchBatches]);

  const sendEmails = async (batch: BatchSummary) => {
    setBusy(batch.id);
    try {
      const response = await fetch(`${API_BASE_URL}/api/remediation/batches/${batch.id}/send-emails`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) throw new Error(String(response.status));
      const result = await response.json();
      toast({
        title: `${result.sent} ${result.sent === 1 ? 'email' : 'emails'} sent`,
        description: result.failed ? `${result.failed} did not send. Open the batch to see which.` : undefined,
      });
      fetchBatches();
    } catch (err) {
      console.error('Error sending emails:', err);
      toast({ title: 'The emails were not sent', description: 'Nothing was sent. Try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const exportBatch = async (batch: BatchSummary) => {
    setBusy(batch.id);
    try {
      const response = await fetch(`${API_BASE_URL}/api/remediation/batches/${batch.id}/export`, { credentials: 'include' });
      if (!response.ok) throw new Error(String(response.status));
      const url = window.URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `${batch.name || 'remediation-batch'}.csv`.replace(/[^\w.\- ]+/g, '');
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Error exporting batch:', err);
      toast({ title: 'The download did not start', description: 'Try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const deleteBatch = async (batch: BatchSummary) => {
    setBusy(batch.id);
    try {
      await deleteBatchOnServer(batch.id);
      setBatches((current) => current.filter((b) => b.id !== batch.id));
      toast({ title: `"${batch.name}" deleted` });
    } catch (err) {
      console.error('Error deleting batch:', err);
      toast({ title: 'The batch was not deleted', description: 'Try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const onConfirm = () => {
    if (!confirm) return;
    const { kind, batch } = confirm;
    setConfirm(null);
    if (kind === 'send') sendEmails(batch);
    else deleteBatch(batch);
  };

  const columns = useMemo<GridColDef<BatchSummary>[]>(() => [
    {
      field: 'actions',
      type: 'actions',
      headerName: 'Actions',
      width: 100,
      getActions: ({ row }) => [
        <GridActionsCellItem key="open" icon={<Visibility />} label="Open" onClick={() => navigate(`/admin/remediation/${row.id}`)} />,
        <GridActionsCellItem
          key="more"
          icon={<MoreIcon />}
          label={`More actions for ${row.name}`}
          disabled={busy === row.id}
          onClick={(event) => setMenu({ anchor: event.currentTarget as HTMLElement, batch: row })}
        />,
      ],
    },
    { field: 'name', headerName: 'Batch', flex: 1, minWidth: 200 },
    {
      field: 'state',
      headerName: 'Status',
      width: 150,
      valueGetter: (_v, row) => describeBatch(row).label,
      renderCell: ({ row }) => {
        const state = describeBatch(row);
        return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[state.tone]}`}>{state.label}</span>;
      },
    },
    {
      field: 'confirmed',
      headerName: 'Confirmed',
      width: 200,
      valueGetter: (_v, row) => row.verifiedCount || 0,
      renderCell: ({ row }) => {
        const total = row.totalRecords || 0;
        const confirmed = row.verifiedCount || 0;
        const percent = total > 0 ? Math.round((confirmed / total) * 100) : 0;
        return (
          <div className="flex h-full w-full items-center gap-2">
            <div role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${percent}% confirmed`} className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
              <div className="h-full" style={{ width: `${percent}%`, background: BURGUNDY }} />
            </div>
            <span className="whitespace-nowrap text-sm">{confirmed.toLocaleString()} of {total.toLocaleString()}</span>
          </div>
        );
      },
    },
    { field: 'reviewRequiredCount', headerName: 'Need review', type: 'number', width: 120, valueGetter: (_v, row) => row.reviewRequiredCount || 0 },
    { field: 'failedCount', headerName: "Didn't match", type: 'number', width: 120, valueGetter: (_v, row) => row.failedCount || 0 },
    { field: 'pendingCount', headerName: 'Not emailed', type: 'number', width: 120, valueGetter: (_v, row) => row.pendingCount || 0 },
    { field: 'originalFileName', headerName: 'File', width: 200, valueGetter: (_v, row) => row.originalFileName || '' },
    {
      field: 'createdAt',
      headerName: 'Created',
      width: 130,
      valueGetter: (_v, row) => toMillisSafe(row.createdAt),
      renderCell: ({ row }) => {
        const created = toDate(row.createdAt as never);
        return created ? shortDate(created) : '—';
      },
    },
  ], [busy, navigate]);

  const bulkActions = useMemo<StaffBulkAction<BatchSummary>[]>(() => [
    {
      key: 'delete',
      label: 'Delete',
      tone: 'danger',
      roles: rolesFor('remediation'),
      confirmTitle: (count) => `Delete ${count} ${count === 1 ? 'batch' : 'batches'}?`,
      confirmBody: () => 'Each batch and its customers are removed, and links already sent stop working. This cannot be undone.',
      confirmLabel: (count) => `Delete ${count} ${count === 1 ? 'batch' : 'batches'}`,
      doneMessage: (done) => `${done} ${done === 1 ? 'batch' : 'batches'} deleted`,
      run: (rows) => runEachItem(rows, (row) => deleteBatchOnServer(row.id)),
      onDone: (ids) => setBatches((current) => current.filter((b) => !ids.includes(b.id))),
    },
  ], []);

  if (!user || !isAdmin()) return null;

  return (
    <>
    <StaffTablePage
      title="Remediation batches"
      count={batches.length}
      loading={loading}
      error={Boolean(error)}
      onRetry={fetchBatches}
      noun="batch"
      description={batches.length > 0 ? batchesSummary(batches) : undefined}
      emptyTitle="No batches yet"
      emptyDescription="Upload a spreadsheet of customers with their name, email and policy number. Nothing is sent until you press Send."
      actions={
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => navigate('/admin/remediation/audit-logs')} sx={{ textTransform: 'none', color: 'text.secondary' }}>
            Audit log
          </Button>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setUploadOpen(true)} sx={{ textTransform: 'none', fontWeight: 600 }}>
            New batch
          </Button>
        </div>
      }
    >
      <div style={{ height: 600, width: '100%' }}>
        <StaffDataGrid<BatchSummary>
          rows={batches}
          columns={columns}
          loading={loading}
          noun="batch"
          bulkActions={bulkActions}
          initialState={{ sorting: { sortModel: [{ field: 'createdAt', sort: 'desc' }] } }}
        />
      </div>

    </StaffTablePage>

      <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)}>
        {menu && (menu.batch.pendingCount || 0) > 0 && (
          <MenuItem onClick={() => { setConfirm({ kind: 'send', batch: menu.batch }); setMenu(null); }}>
            Email {menu.batch.pendingCount} not sent yet
          </MenuItem>
        )}
        <MenuItem onClick={() => { if (menu) exportBatch(menu.batch); setMenu(null); }}>Download as CSV</MenuItem>
        <MenuItem onClick={() => { if (menu) setConfirm({ kind: 'delete', batch: menu.batch }); setMenu(null); }} sx={{ color: BRAND.destructive }}>
          Delete batch
        </MenuItem>
      </Menu>

      <Dialog open={Boolean(confirm)} onClose={() => setConfirm(null)} maxWidth="xs" fullWidth>
        {confirm?.kind === 'send' && (
          <>
            <DialogTitle>Email {confirm.batch.pendingCount} {confirm.batch.pendingCount === 1 ? 'customer' : 'customers'}?</DialogTitle>
            <DialogContent>
              <DialogContentText>
                Each customer in "{confirm.batch.name}" who has not had an email yet gets a link to confirm their
                {' '}NIN or CAC number. The link works for {confirm.batch.expirationDays || 7} days.
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirm(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
              <Button variant="contained" onClick={onConfirm} sx={{ textTransform: 'none' }}>
                Send emails
              </Button>
            </DialogActions>
          </>
        )}
        {confirm?.kind === 'delete' && (
          <>
            <DialogTitle>Delete "{confirm.batch.name}"?</DialogTitle>
            <DialogContent>
              <DialogContentText>
                The batch and its {confirm.batch.totalRecords} {confirm.batch.totalRecords === 1 ? 'customer' : 'customers'} are removed, and
                {' '}links already sent stop working. This cannot be undone.
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirm(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
              <Button variant="contained" color="error" onClick={onConfirm} sx={{ textTransform: 'none' }}>Delete batch</Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      <BatchUploadDialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onSuccess={() => {
          setUploadOpen(false);
          fetchBatches();
          toast({ title: 'Batch created', description: 'Nothing has been sent yet.' });
        }}
      />
    </>
  );
};

export default AdminRemediationBatches;
