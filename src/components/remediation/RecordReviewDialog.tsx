import React, { useEffect, useState } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
} from '@mui/material';
import type { RemediationRecord } from '@/types/remediation';

interface RecordReviewDialogProps {
  record: RemediationRecord | null;
  open: boolean;
  onClose: () => void;
  /** Called with the comment as typed; the parent saves it. May return a promise. */
  onApprove: (comment: string) => unknown;
  onReject: (comment: string) => unknown;
}

/** The name the registry returned, from whichever fields the provider used. */
export function recordName(response: Record<string, unknown> | undefined): string | null {
  if (!response) return null;
  const text = (key: string) => (typeof response[key] === 'string' && response[key] ? String(response[key]) : '');
  const joined = (...keys: string[]) => keys.map(text).filter(Boolean).join(' ');
  return text('name') || text('fullName') || text('companyName') || text('company_name')
    || joined('firstName', 'middleName', 'lastName') || joined('first_name', 'middle_name', 'last_name') || null;
}

/**
 * A customer's number was found, but the name on the record is not close enough to the name on
 * the policy to confirm it automatically. Staff compare the two and decide.
 */
const RecordReviewDialog: React.FC<RecordReviewDialogProps> = ({ record, open, onClose, onApprove, onReject }) => {
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState<'approve' | 'reject' | null>(null);

  useEffect(() => {
    if (open) setComment('');
  }, [open, record?.id]);

  if (!record) return null;

  const decide = async (decision: 'approve' | 'reject') => {
    setSaving(decision);
    try {
      await (decision === 'approve' ? onApprove(comment) : onReject(comment));
    } finally {
      setSaving(null);
    }
  };

  const onRecord = recordName(record.verificationResponse) || record.submittedCompanyName || null;
  const onPolicy = record.existingName || record.customerName;
  const score = typeof record.nameMatchScore === 'number' ? record.nameMatchScore : null;
  const numberLabel = record.identityType === 'corporate' ? 'CAC number' : 'NIN';

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ pb: 0.5 }}>Does this name belong to {record.customerName}?</DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 2 }}>
          The {numberLabel} the customer typed was found, but the name on the record is
          {score === null ? ' different from' : ` only ${score}% similar to`} the name on the policy.
        </Typography>

        <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '150px 1fr' }, columnGap: 2, rowGap: { xs: 0.25, sm: 1.25 }, m: 0, mb: 2 }}>
          <Typography component="dt" color="text.secondary">Name on the policy</Typography>
          <Typography component="dd" sx={{ m: 0, mb: { xs: 1, sm: 0 }, fontWeight: 600, overflowWrap: 'anywhere' }}>{onPolicy}</Typography>
          <Typography component="dt" color="text.secondary">Name on the {numberLabel}</Typography>
          <Typography component="dd" sx={{ m: 0, mb: { xs: 1, sm: 0 }, fontWeight: 600, overflowWrap: 'anywhere' }}>{onRecord || 'Not returned by the registry'}</Typography>
          {record.submittedIdentityNumber && (
            <>
              <Typography component="dt" color="text.secondary">{numberLabel} typed</Typography>
              <Typography component="dd" sx={{ m: 0, mb: { xs: 1, sm: 0 } }}>{record.submittedIdentityNumber}</Typography>
            </>
          )}
          <Typography component="dt" color="text.secondary">Policy</Typography>
          <Typography component="dd" sx={{ m: 0, overflowWrap: 'anywhere' }}>
            {[record.policyNumber, record.brokerName && record.brokerName !== 'Direct' ? record.brokerName : null].filter(Boolean).join(' · ')}
          </Typography>
        </Box>

        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Approve if it is the same person (a nickname, a missing middle name, a spelling difference).
          Reject if it is someone else; you can then send the customer a new link.
        </Typography>
        <TextField
          label="Note for the audit log (optional)"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          multiline
          minRows={2}
          fullWidth
          disabled={Boolean(saving)}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1, flexWrap: 'wrap' }}>
        <Button onClick={onClose} disabled={Boolean(saving)} sx={{ textTransform: 'none', mr: 'auto' }}>Cancel</Button>
        <Button variant="outlined" color="error" onClick={() => decide('reject')} disabled={Boolean(saving)} sx={{ textTransform: 'none' }}>
          {saving === 'reject' ? 'Saving…' : 'Reject: someone else'}
        </Button>
        <Button
          variant="contained" onClick={() => decide('approve')} disabled={Boolean(saving)}
          sx={{ bgcolor: '#800020', '&:hover': { bgcolor: '#600018' }, textTransform: 'none' }}
        >
          {saving === 'approve' ? 'Saving…' : 'Approve: same person'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default RecordReviewDialog;
