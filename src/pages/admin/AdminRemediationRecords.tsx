import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { GridColDef } from '@mui/x-data-grid';
import StaffDataGrid, { type StaffBulkAction } from '@/components/common/StaffDataGrid';
import { StaffTablePage } from '@/components/common/StaffTablePage';
import { rolesFor } from '@/config/staffAccess';
import { runEachItem } from '@/services/bulkActionsApi';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from '@mui/material';
import { ArrowBack } from '@mui/icons-material';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/hooks/use-toast';
import type { BatchSummary, RemediationRecord } from '@/types/remediation';
import RecordReviewDialog from '@/components/remediation/RecordReviewDialog';
import { countGroups, describeRecord, RECORD_GROUPS, type RecordGroup } from '@/components/remediation/recordStatus';
import { shortDate, toDate, TONE_CLASSES } from '@/components/identity/entryStatus';
import { BRAND } from '@/theme/brand';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';
const BURGUNDY = BRAND.primary;

type Confirm =
  | { kind: 'send-all'; count: number }
  | { kind: 'resend-expired'; records: RemediationRecord[] }
  | { kind: 'resend-again'; record: RemediationRecord; times: number }
  | null;

/** One remediation batch: every customer with one plain status and one action. */
const AdminRemediationRecords: React.FC = () => {
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const { batchId } = useParams<{ batchId: string }>();
  const [records, setRecords] = useState<RemediationRecord[]>([]);
  const [batch, setBatch] = useState<BatchSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<RecordGroup | 'All'>('All');
  const [busy, setBusy] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<RemediationRecord | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [batchResponse, recordsResponse] = await Promise.all([
        fetch(`${API_BASE_URL}/api/remediation/batches/${batchId}`, { credentials: 'include' }),
        fetch(`${API_BASE_URL}/api/remediation/batches/${batchId}/records`, { credentials: 'include' }),
      ]);
      if (!batchResponse.ok || !recordsResponse.ok) throw new Error(`${batchResponse.status}/${recordsResponse.status}`);
      setBatch((await batchResponse.json()).batch);
      setRecords((await recordsResponse.json()).records || []);
    } catch (err) {
      console.error('Error loading batch:', err);
      setError('Could not load this batch. Check your connection and press Refresh.');
    } finally {
      setLoading(false);
    }
  }, [batchId]);

  useEffect(() => {
    if (!user || !isAdmin()) {
      navigate('/unauthorized');
      return;
    }
    if (batchId) load();
  }, [user, isAdmin, navigate, batchId, load]);

  const now = useMemo(() => new Date(), [records]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => countGroups(records, now), [records, now]);
  const visible = useMemo(
    () => records.filter((record) => group === 'All' || describeRecord(record, now).label === group),
    [records, group, now],
  );
  // When the last person leaves the chosen group (say, after a review), show everyone again.
  useEffect(() => {
    if (group !== 'All' && counts[group] === 0) setGroup('All');
  }, [group, counts]);
  const expiredRecords = records.filter((record) => describeRecord(record, now).label === 'Link expired');
  const notSent = counts['Not sent yet'] + counts["Email didn't send"];

  const post = (url: string, body?: unknown) => fetch(`${API_BASE_URL}${url}`, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const sendLinks = async (recordIds?: string[]) => {
    setBusy(recordIds?.length === 1 ? recordIds[0] : 'bulk');
    try {
      const response = await post(`/api/remediation/batches/${batchId}/send-emails`, recordIds ? { recordIds } : {});
      if (!response.ok) throw new Error(String(response.status));
      const result = await response.json();
      toast({
        title: `${result.sent} ${result.sent === 1 ? 'email' : 'emails'} sent`,
        description: result.failed ? `${result.failed} did not send. They are under "Email didn't send".` : undefined,
      });
      load();
    } catch (err) {
      console.error('Error sending emails:', err);
      toast({ title: 'The emails were not sent', description: 'Nothing was sent. Try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  /**
   * Makes a new link (the old one stops working, tries reset). The server does not email it:
   * the caller sends it with send-emails. Returns 'ok', 'confirm' (sent 3+ times already: the
   * server wants a yes) or 'failed'.
   */
  const newLink = async (record: RemediationRecord, confirmed = false): Promise<'ok' | 'confirm' | 'failed'> => {
    const response = await post(`/api/remediation/records/${record.id}/resend`, confirmed ? { confirmed: true } : {});
    if (response.ok) return 'ok';
    const body = await response.json().catch(() => ({}));
    return body.requiresConfirmation ? 'confirm' : 'failed';
  };

  /** Emails these customers their current link. Returns how many were sent and failed. */
  const emailLinks = async (recordIds: string[]) => {
    const response = await post(`/api/remediation/batches/${batchId}/send-emails`, { recordIds });
    if (!response.ok) throw new Error(String(response.status));
    const result = await response.json();
    return { sent: Number(result.sent) || 0, failed: Number(result.failed) || 0 };
  };

  const resend = async (record: RemediationRecord, confirmed = false) => {
    setBusy(record.id);
    try {
      const result = await newLink(record, confirmed);
      if (result === 'confirm') {
        setConfirm({ kind: 'resend-again', record, times: (record.resendCount || 0) + 2 });
        return;
      }
      if (result === 'failed') throw new Error('new link failed');
      const { sent } = await emailLinks([record.id]);
      toast(sent
        ? { title: `New link sent to ${record.customerName}`, description: 'The old link no longer works. They have 3 fresh tries.' }
        : { title: 'A new link was made but the email did not send', description: 'Check the email address, then press Try again.', variant: 'destructive' });
      load();
    } catch (err) {
      console.error('Error resending link:', err);
      toast({ title: 'The link was not sent', description: 'Try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const resendExpired = async (list: RemediationRecord[]) => {
    setBusy('bulk');
    const ready: string[] = [];
    let skipped = 0;
    for (const record of list) {
      const result = await newLink(record).catch(() => 'failed' as const);
      if (result === 'ok') ready.push(record.id);
      else skipped += 1;
    }
    let sent = 0;
    let failed = 0;
    if (ready.length) ({ sent, failed } = await emailLinks(ready).catch(() => ({ sent: 0, failed: ready.length })));
    const notes = [
      failed ? `${failed} did not send (they are under "Email didn't send").` : '',
      skipped ? `${skipped} skipped: already sent 3 times. Use Send new link on each.` : '',
    ].filter(Boolean).join(' ');
    toast({ title: `${sent} new ${sent === 1 ? 'link' : 'links'} sent`, description: notes || undefined });
    setBusy(null);
    load();
  };

  const review = async (record: RemediationRecord, decision: 'approved' | 'rejected', comment: string) => {
    const response = await fetch(`${API_BASE_URL}/api/remediation/records/${record.id}`, {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: decision, reviewComment: comment.trim() || undefined }),
    });
    if (!response.ok) {
      toast({ title: 'Your decision was not saved', description: 'Try again.', variant: 'destructive' });
      return;
    }
    toast({ title: decision === 'approved' ? `${record.customerName} approved` : `${record.customerName} rejected` });
    setReviewing(null);
    load();
  };

  const exportCsv = async () => {
    setBusy('export');
    try {
      const response = await fetch(`${API_BASE_URL}/api/remediation/batches/${batchId}/export`, { credentials: 'include' });
      if (!response.ok) throw new Error(String(response.status));
      const url = window.URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `${batch?.name || 'remediation-batch'}.csv`.replace(/[^\w.\- ]+/g, '');
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Error exporting:', err);
      toast({ title: 'The download did not start', description: 'Try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const onConfirm = () => {
    if (!confirm) return;
    setConfirm(null);
    if (confirm.kind === 'send-all') sendLinks();
    else if (confirm.kind === 'resend-expired') resendExpired(confirm.records);
    else resend(confirm.record, true);
  };

  const columns = useMemo<GridColDef<RemediationRecord>[]>(() => [
    {
      field: 'customerName',
      headerName: 'Customer',
      flex: 1,
      minWidth: 200,
      renderCell: ({ row }) => (
        <span className="truncate font-medium">
          {row.customerName}
          {row.identityType === 'corporate' && <span className="font-normal text-muted-foreground"> · company</span>}
        </span>
      ),
    },
    {
      field: 'status',
      headerName: 'Status',
      width: 170,
      valueGetter: (_v, row) => describeRecord(row, now).label,
      renderCell: ({ row }) => {
        const status = describeRecord(row, now);
        return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[status.tone]}`}>{status.label}</span>;
      },
    },
    { field: 'detail', headerName: 'Details', width: 260, valueGetter: (_v, row) => describeRecord(row, now).detail || '' },
    {
      field: 'action',
      headerName: 'Next step',
      width: 170,
      sortable: false,
      filterable: false,
      renderCell: ({ row }) => {
        const status = describeRecord(row, now);
        if (busy === row.id) return <CircularProgress size={20} sx={{ color: BURGUNDY }} />;
        if (status.action === 'review') return <Button size="small" variant="contained" onClick={() => setReviewing(row)} sx={{ textTransform: 'none' }}>Review</Button>;
        if (status.action === 'send') return <Button size="small" variant="outlined" onClick={() => sendLinks([row.id])} sx={{ textTransform: 'none', borderColor: BURGUNDY, color: BURGUNDY }}>{status.actionLabel}</Button>;
        if (status.action === 'resend') return <Button size="small" onClick={() => resend(row)} sx={{ textTransform: 'none', color: BURGUNDY }}>{status.actionLabel}</Button>;
        return null;
      },
    },
    { field: 'email', headerName: 'Email', width: 220 },
    { field: 'policyNumber', headerName: 'Policy', width: 150 },
    { field: 'brokerName', headerName: 'Broker', width: 150, valueGetter: (_v, row) => (row.brokerName && row.brokerName !== 'Direct' ? row.brokerName : '') },
  ], [busy, now]); // eslint-disable-line react-hooks/exhaustive-deps

  // Email the link to the ticked customers who have not had one yet, one at a time.
  const bulkActions = useMemo<StaffBulkAction<RemediationRecord>[]>(() => [
    {
      key: 'email',
      label: 'Email link',
      roles: rolesFor('remediation'),
      confirmTitle: (count) => `Email ${count} ${count === 1 ? 'customer' : 'customers'}?`,
      confirmBody: () => 'Customers who have not had an email yet get a link to confirm their NIN or CAC number. Anyone already emailed is skipped; use Send new link for them.',
      confirmLabel: (count) => `Email ${count}`,
      doneMessage: (done) => `${done} ${done === 1 ? 'email' : 'emails'} sent`,
      run: (rows) =>
        runEachItem(rows, async (row) => {
          if (describeRecord(row, now).action !== 'send') throw new Error('Already emailed. Use Send new link.');
          const { sent } = await emailLinks([row.id]);
          if (!sent) throw new Error("The email didn't send. Check the address.");
        }),
      onDone: () => load(),
    },
  ], [now]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user || !isAdmin()) return null;

  const created = toDate(batch?.createdAt as never);
  const total = records.length;
  const chips: Array<RecordGroup | 'All'> = ['All', ...RECORD_GROUPS.filter((g) => counts[g] > 0)];
  const summary = total > 0
    ? `${counts.Confirmed} of ${total} confirmed${counts['Needs review'] > 0 ? ` · ${counts['Needs review']} ${counts['Needs review'] === 1 ? 'needs' : 'need'} your review` : ''}`
    : [batch?.originalFileName, created ? `created ${shortDate(created)}` : null, batch ? `links work for ${batch.expirationDays || 7} days` : null].filter(Boolean).join(' · ');

  return (
    <div className="space-y-2">
      <Button startIcon={<ArrowBack />} onClick={() => navigate('/admin/remediation')} sx={{ textTransform: 'none', color: 'text.secondary', ml: -1 }}>
        Remediation batches
      </Button>
      <StaffTablePage
        title={batch?.name || 'Batch'}
        count={total}
        loading={loading}
        error={Boolean(error) && total === 0}
        onRetry={load}
        noun="customer"
        filtered={group !== 'All'}
        description={summary}
        emptyTitle="This batch has no customers"
        emptyDescription="Upload a new batch with at least one customer."
        actions={
          <div className="flex flex-wrap gap-2">
            {notSent > 0 && (
              <Button variant="contained" disabled={busy === 'bulk'} onClick={() => setConfirm({ kind: 'send-all', count: notSent })} sx={{ textTransform: 'none', fontWeight: 600 }}>
                Email {notSent} not sent yet
              </Button>
            )}
            {expiredRecords.length > 0 && (
              <Button variant="outlined" disabled={busy === 'bulk'} onClick={() => setConfirm({ kind: 'resend-expired', records: expiredRecords })} sx={{ textTransform: 'none', borderColor: BURGUNDY, color: BURGUNDY }}>
                Send {expiredRecords.length} new {expiredRecords.length === 1 ? 'link' : 'links'} (expired)
              </Button>
            )}
          </div>
        }
        filters={
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
            {chips.map((chip) => {
              const selected = group === chip;
              return (
                <button
                  key={chip}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setGroup(chip)}
                  className={`min-h-[36px] rounded-full border px-3 text-sm ${selected ? 'border-primary bg-accent text-primary' : 'border-border bg-white text-foreground hover:border-input'}`}
                >
                  {chip} {chip === 'All' ? total : counts[chip]}
                </button>
              );
            })}
          </div>
        }
      >
        {error && records.length > 0 && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <div style={{ height: 600, width: '100%' }}>
          <StaffDataGrid<RemediationRecord>
            rows={visible}
            columns={columns}
            loading={loading}
            noun="customer"
            searchPlaceholder="Name, email or policy"
            onExport={exportCsv}
            exportDisabled={busy === 'export'}
            bulkActions={bulkActions}
          />
        </div>
      </StaffTablePage>

      <RecordReviewDialog
        record={reviewing}
        open={Boolean(reviewing)}
        onClose={() => setReviewing(null)}
        onApprove={(comment) => reviewing && review(reviewing, 'approved', comment)}
        onReject={(comment) => reviewing && review(reviewing, 'rejected', comment)}
      />

      <Dialog open={Boolean(confirm)} onClose={() => setConfirm(null)} maxWidth="xs" fullWidth>
        <DialogTitle>
          {confirm?.kind === 'send-all' && `Email ${confirm.count} ${confirm.count === 1 ? 'customer' : 'customers'}?`}
          {confirm?.kind === 'resend-expired' && `Send ${confirm.records.length} new ${confirm.records.length === 1 ? 'link' : 'links'}?`}
          {confirm?.kind === 'resend-again' && `Send a link to ${confirm.record.customerName} again?`}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {confirm?.kind === 'send-all' && 'Each customer who has not had an email yet (or whose email did not send) gets a link to confirm their NIN or CAC number.'}
            {confirm?.kind === 'resend-expired' && 'Each customer whose link expired gets a new one with 3 fresh tries.'}
            {confirm?.kind === 'resend-again' && `This would be email number ${confirm.times} to this customer. Check the email address is right before sending again.`}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)} sx={{ textTransform: 'none' }}>Cancel</Button>
          <Button variant="contained" onClick={onConfirm} sx={{ textTransform: 'none' }}>
            Send
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
};

export default AdminRemediationRecords;
