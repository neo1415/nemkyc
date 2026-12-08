import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  IconButton,
  Menu,
  MenuItem,
  Typography,
} from '@mui/material';
import { Add as AddIcon, MoreVert as MoreIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/hooks/use-toast';
import type { BatchSummary } from '@/types/remediation';
import BatchUploadDialog from '@/components/remediation/BatchUploadDialog';
import { batchesSummary, describeBatch } from '@/components/remediation/recordStatus';
import { shortDate, toDate, TONE_CLASSES } from '@/components/identity/entryStatus';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';
const BURGUNDY = '#800020';

type Confirm = { kind: 'send' | 'delete'; batch: BatchSummary } | null;

/**
 * Remediation batches: customers whose NIN or CAC number is missing or wrong on their policy.
 * One line per batch, in the same plain style as Customer lists.
 */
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
      const response = await fetch(`${API_BASE_URL}/api/remediation/batches/${batch.id}`, { method: 'DELETE', credentials: 'include' });
      if (!response.ok) throw new Error(String(response.status));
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

  if (!user || !isAdmin()) return null;

  return (
    <Box sx={{ p: { xs: 2, sm: 3 }, maxWidth: 1100, mx: 'auto' }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, justifyContent: 'space-between', alignItems: 'flex-start', mb: 3 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h4" component="h1" sx={{ fontWeight: 600, fontSize: { xs: '1.6rem', sm: '2rem' } }}>
            Remediation batches
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 0.5, maxWidth: 640 }}>
            Customers whose NIN or CAC number is missing or wrong on their policy. Upload a batch, email
            each customer a link, then review the names that don't match exactly.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button onClick={() => navigate('/admin/remediation/audit-logs')} sx={{ textTransform: 'none', color: 'text.secondary' }}>
            Audit log
          </Button>
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={() => setUploadOpen(true)}
            sx={{ bgcolor: BURGUNDY, '&:hover': { bgcolor: '#600018' }, textTransform: 'none', fontWeight: 600 }}
          >
            New batch
          </Button>
        </Box>
      </Box>

      {error && <Alert severity="error" sx={{ mb: 3 }}>{error}</Alert>}

      {batches.length > 0 && (
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 2 }}>
          <Typography color="text.secondary">{batchesSummary(batches)}</Typography>
          <Button size="small" startIcon={<RefreshIcon />} onClick={fetchBatches} disabled={loading} sx={{ textTransform: 'none', color: 'text.secondary', flexShrink: 0 }}>
            Refresh
          </Button>
        </Box>
      )}

      {loading && batches.length === 0 ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress sx={{ color: BURGUNDY }} /></Box>
      ) : batches.length === 0 && !error ? (
        <Box sx={{ border: '1px dashed', borderColor: 'divider', borderRadius: 2, p: { xs: 3, sm: 5 }, textAlign: 'center' }}>
          <Typography variant="h6" sx={{ fontWeight: 600 }} gutterBottom>No batches yet</Typography>
          <Typography color="text.secondary" sx={{ mb: 3, maxWidth: 520, mx: 'auto' }}>
            Upload a spreadsheet of customers with their name, email and policy number. Nothing is sent until you press Send.
          </Typography>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setUploadOpen(true)} sx={{ bgcolor: BURGUNDY, '&:hover': { bgcolor: '#600018' }, textTransform: 'none', fontWeight: 600 }}>
            New batch
          </Button>
        </Box>
      ) : (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 1.5 }}>
          {batches.map((batch) => {
            const state = describeBatch(batch);
            const total = batch.totalRecords || 0;
            const confirmed = batch.verifiedCount || 0;
            const notSent = batch.pendingCount || 0;
            const review = batch.reviewRequiredCount || 0;
            const created = toDate(batch.createdAt as never);
            const percent = total > 0 ? Math.round((confirmed / total) * 100) : 0;
            return (
              <Box component="li" key={batch.id} sx={{ minWidth: 0, border: 1, borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper', '&:hover': { borderColor: BURGUNDY } }}>
                <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, p: 2 }}>
                  <Box
                    component="button"
                    type="button"
                    onClick={() => navigate(`/admin/remediation/${batch.id}`)}
                    sx={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 0, p: 0, cursor: 'pointer', font: 'inherit', color: 'inherit' }}
                  >
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
                      <Typography sx={{ fontWeight: 600, fontSize: '1.05rem', overflowWrap: 'anywhere' }}>{batch.name}</Typography>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[state.tone]}`}>{state.label}</span>
                    </Box>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25, overflowWrap: 'anywhere' }}>
                      {[batch.originalFileName, created ? `created ${shortDate(created)}` : null].filter(Boolean).join(' · ')}
                    </Typography>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1.5, rowGap: 0.5, mt: 1.5 }}>
                      <Box
                        role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${percent}% confirmed`}
                        sx={{ width: { xs: '100%', sm: 360 }, height: 6, borderRadius: 3, bgcolor: '#f1e6e8', overflow: 'hidden' }}
                      >
                        <Box sx={{ width: `${percent}%`, height: '100%', bgcolor: BURGUNDY }} />
                      </Box>
                      <Typography variant="body2" sx={{ fontWeight: 500, whiteSpace: 'nowrap' }}>
                        {confirmed.toLocaleString()} of {total.toLocaleString()} confirmed
                      </Typography>
                      {review > 0 && (
                        <Typography variant="body2" sx={{ color: '#b54708', whiteSpace: 'nowrap' }}>· {review} {review === 1 ? 'needs' : 'need'} review</Typography>
                      )}
                      {(batch.failedCount || 0) > 0 && (
                        <Typography variant="body2" sx={{ color: '#b42318', whiteSpace: 'nowrap' }}>· {batch.failedCount} didn't match</Typography>
                      )}
                    </Box>
                  </Box>
                  {busy === batch.id ? (
                    <CircularProgress size={22} sx={{ m: 1, color: BURGUNDY }} />
                  ) : (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
                      {notSent > 0 && (
                        <Button
                          size="small" variant="outlined" onClick={() => setConfirm({ kind: 'send', batch })}
                          sx={{ textTransform: 'none', borderColor: BURGUNDY, color: BURGUNDY, display: { xs: 'none', sm: 'inline-flex' } }}
                        >
                          Email {notSent} {notSent === 1 ? 'customer' : 'customers'}
                        </Button>
                      )}
                      <IconButton aria-label={`More actions for ${batch.name}`} onClick={(e) => setMenu({ anchor: e.currentTarget, batch })}>
                        <MoreIcon />
                      </IconButton>
                    </Box>
                  )}
                </Box>
              </Box>
            );
          })}
        </Box>
      )}

      <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)}>
        {menu && (menu.batch.pendingCount || 0) > 0 && (
          <MenuItem onClick={() => { setConfirm({ kind: 'send', batch: menu.batch }); setMenu(null); }}>
            Email {menu.batch.pendingCount} not sent yet
          </MenuItem>
        )}
        <MenuItem onClick={() => { if (menu) exportBatch(menu.batch); setMenu(null); }}>Download as CSV</MenuItem>
        <MenuItem onClick={() => { if (menu) setConfirm({ kind: 'delete', batch: menu.batch }); setMenu(null); }} sx={{ color: '#b42318' }}>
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
              <Button variant="contained" onClick={onConfirm} sx={{ bgcolor: BURGUNDY, '&:hover': { bgcolor: '#600018' }, textTransform: 'none' }}>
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
    </Box>
  );
};

export default AdminRemediationBatches;
