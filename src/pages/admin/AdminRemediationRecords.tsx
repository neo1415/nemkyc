import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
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
  InputAdornment,
  TextField,
  Typography,
} from '@mui/material';
import { ArrowBack, Refresh as RefreshIcon, Search as SearchIcon } from '@mui/icons-material';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/hooks/use-toast';
import type { BatchSummary, RemediationRecord } from '@/types/remediation';
import RecordReviewDialog from '@/components/remediation/RecordReviewDialog';
import { countGroups, describeRecord, RECORD_GROUPS, type RecordGroup } from '@/components/remediation/recordStatus';
import { shortDate, toDate, TONE_CLASSES } from '@/components/identity/entryStatus';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';
const BURGUNDY = '#800020';
const PAGE = 50;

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
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(PAGE);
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
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((record) => {
      if (group !== 'All' && describeRecord(record, now).label !== group) return false;
      if (!q) return true;
      return [record.customerName, record.email, record.policyNumber, record.brokerName]
        .some((value) => String(value || '').toLowerCase().includes(q));
    });
  }, [records, group, search, now]);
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

  if (!user || !isAdmin()) return null;

  const created = toDate(batch?.createdAt as never);
  const total = records.length;
  const chips: Array<RecordGroup | 'All'> = ['All', ...RECORD_GROUPS.filter((g) => counts[g] > 0)];

  return (
    <Box sx={{ p: { xs: 2, sm: 3 }, maxWidth: 1100, mx: 'auto' }}>
      <Button startIcon={<ArrowBack />} onClick={() => navigate('/admin/remediation')} sx={{ textTransform: 'none', color: 'text.secondary', mb: 1, ml: -1 }}>
        Remediation batches
      </Button>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, justifyContent: 'space-between', alignItems: 'flex-start', mb: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h4" component="h1" sx={{ fontWeight: 600, fontSize: { xs: '1.5rem', sm: '2rem' }, overflowWrap: 'anywhere' }}>
            {batch?.name || (loading ? ' ' : 'Batch')}
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            {[
              batch?.originalFileName,
              created ? `created ${shortDate(created)}` : null,
              batch ? `links work for ${batch.expirationDays || 7} days` : null,
            ].filter(Boolean).join(' · ')}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {notSent > 0 && (
            <Button
              variant="contained" disabled={busy === 'bulk'} onClick={() => setConfirm({ kind: 'send-all', count: notSent })}
              sx={{ bgcolor: BURGUNDY, '&:hover': { bgcolor: '#600018' }, textTransform: 'none', fontWeight: 600 }}
            >
              Email {notSent} not sent yet
            </Button>
          )}
          {expiredRecords.length > 0 && (
            <Button
              variant="outlined" disabled={busy === 'bulk'} onClick={() => setConfirm({ kind: 'resend-expired', records: expiredRecords })}
              sx={{ textTransform: 'none', borderColor: BURGUNDY, color: BURGUNDY }}
            >
              Send {expiredRecords.length} new {expiredRecords.length === 1 ? 'link' : 'links'} (expired)
            </Button>
          )}
          <Button onClick={exportCsv} disabled={busy === 'export'} sx={{ textTransform: 'none', color: 'text.secondary' }}>
            Download CSV
          </Button>
        </Box>
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {total > 0 && (
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          {counts.Confirmed} of {total} confirmed
          {counts['Needs review'] > 0 && <> · <Box component="span" sx={{ color: '#b54708' }}>{counts['Needs review']} {counts['Needs review'] === 1 ? 'needs' : 'need'} your review</Box></>}
        </Typography>
      )}

      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mb: 2 }}>
        <Box role="group" aria-label="Show" sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, flex: 1, minWidth: 0 }}>
          {chips.map((chip) => {
            const selected = group === chip;
            return (
              <Box
                key={chip} component="button" type="button" aria-pressed={selected}
                onClick={() => { setGroup(chip); setShown(PAGE); }}
                sx={{
                  border: 1, borderColor: selected ? BURGUNDY : 'divider', bgcolor: selected ? '#f8eef0' : 'background.paper',
                  color: selected ? BURGUNDY : 'text.primary', borderRadius: 999, px: 1.5, py: 0.5, font: 'inherit', fontSize: '0.875rem', cursor: 'pointer',
                }}
              >
                {chip} {chip === 'All' ? total : counts[chip]}
              </Box>
            );
          })}
        </Box>
        <TextField
          size="small" placeholder="Name, email or policy" value={search}
          onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }}
          inputProps={{ 'aria-label': 'Search customers' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          sx={{ width: { xs: '100%', sm: 260 } }}
        />
        <Button size="small" startIcon={<RefreshIcon />} onClick={load} disabled={loading} sx={{ textTransform: 'none', color: 'text.secondary' }}>
          Refresh
        </Button>
      </Box>

      {loading && records.length === 0 ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress sx={{ color: BURGUNDY }} /></Box>
      ) : visible.length === 0 ? (
        <Box sx={{ border: '1px dashed', borderColor: 'divider', borderRadius: 2, p: 4, textAlign: 'center' }}>
          <Typography color="text.secondary">
            {total === 0 ? 'This batch has no customers.' : 'No customers match. Clear the search or choose All.'}
          </Typography>
        </Box>
      ) : (
        <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper', overflow: 'hidden' }}>
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {visible.slice(0, shown).map((record, i) => {
              const status = describeRecord(record, now);
              return (
                <Box
                  component="li" key={record.id}
                  sx={{ display: 'flex', flexWrap: { xs: 'wrap', sm: 'nowrap' }, alignItems: 'center', gap: { xs: 1, sm: 2 }, px: 2, py: 1.5, borderTop: i === 0 ? 0 : 1, borderColor: 'divider' }}
                >
                  <Box sx={{ flex: '1 1 240px', minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                      {record.customerName}
                      {record.identityType === 'corporate' && <Typography component="span" variant="body2" color="text.secondary"> · company</Typography>}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                      {[record.email, record.policyNumber, record.brokerName && record.brokerName !== 'Direct' ? record.brokerName : null].filter(Boolean).join(' · ')}
                    </Typography>
                  </Box>
                  <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[status.tone]}`}>{status.label}</span>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{status.detail}</Typography>
                  </Box>
                  <Box sx={{ flex: { xs: '1 1 100%', sm: '0 0 150px' }, display: 'flex', justifyContent: { xs: 'flex-start', sm: 'flex-end' } }}>
                    {busy === record.id ? (
                      <CircularProgress size={20} sx={{ color: BURGUNDY }} />
                    ) : status.action === 'review' ? (
                      <Button size="small" variant="contained" onClick={() => setReviewing(record)} sx={{ bgcolor: BURGUNDY, '&:hover': { bgcolor: '#600018' }, textTransform: 'none' }}>
                        Review
                      </Button>
                    ) : status.action === 'send' ? (
                      <Button size="small" variant="outlined" onClick={() => sendLinks([record.id])} sx={{ textTransform: 'none', borderColor: BURGUNDY, color: BURGUNDY }}>
                        {status.actionLabel}
                      </Button>
                    ) : status.action === 'resend' ? (
                      <Button size="small" onClick={() => resend(record)} sx={{ textTransform: 'none', color: BURGUNDY }}>
                        {status.actionLabel}
                      </Button>
                    ) : null}
                  </Box>
                </Box>
              );
            })}
          </Box>
          {visible.length > shown && (
            <Box sx={{ borderTop: 1, borderColor: 'divider', p: 1.5, textAlign: 'center' }}>
              <Button onClick={() => setShown((n) => n + PAGE)} sx={{ textTransform: 'none', color: BURGUNDY }}>
                Show {Math.min(PAGE, visible.length - shown)} more of {visible.length - shown}
              </Button>
            </Box>
          )}
        </Box>
      )}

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
          <Button variant="contained" onClick={onConfirm} sx={{ bgcolor: BURGUNDY, '&:hover': { bgcolor: '#600018' }, textTransform: 'none' }}>
            Send
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default AdminRemediationRecords;
