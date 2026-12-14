import React, { useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, TextField } from '@mui/material';
import { useAuth } from '../../contexts/AuthContext';
import { canOpen, type StaffArea } from '../../config/staffAccess';
import { useToast } from '../../hooks/use-toast';
import { sendDecisionEmail } from '../../services/emailService';
import { HeaderButton } from '../common/SubmissionView';
import { saveSubmissionDecision, type DecisionResponse } from '../../services/decisionApi';
import { REASON_MAX, checkDecisionReason } from '../../lib/decisionReason';

/**
 * The Processing / Approved / Rejected buttons for a KYC, CDD or NFIU submission, with the
 * confirmation dialog. Saving goes through the server (POST /api/forms/:collection/:id/decision),
 * which records who decided and when; a rejection needs a written reason the customer will see.
 * Approving or rejecting then asks the server to email the customer
 * (POST /send-claim-approval-email, which reads the address and reason from the saved record).
 *
 * Shared by the generic viewer and every special KYC/CDD/NFIU viewer, so the decision works the
 * same everywhere. Shown only to roles that may open the KYC/CDD area (`kycCdd`), or the `area`
 * given.
 *
 * Records the browser may not write (Form CMS answers) pass `save`: the server then saves the
 * status and sends the decision email in one step (PUT /api/forms/:collection/:id/status).
 */

export type SubmissionDecision = 'processing' | 'approved' | 'rejected';

const OPTIONS: { value: SubmissionDecision; label: string; tone: 'warning' | 'success' | 'danger' }[] = [
  { value: 'processing', label: 'Processing', tone: 'warning' },
  { value: 'approved', label: 'Approved', tone: 'success' },
  { value: 'rejected', label: 'Rejected', tone: 'danger' },
];

const SELECTED_CLASS = {
  warning: 'bg-warning-soft',
  success: 'bg-success-soft',
  danger: 'bg-destructive-soft',
} as const;

const WORD: Record<SubmissionDecision, string> = {
  processing: 'processing',
  approved: 'approved',
  rejected: 'rejected',
};

/** Whether the decision email has somewhere to go (same fields the server reads). */
export function recordHasEmail(data: Record<string, unknown> | null | undefined): boolean {
  if (!data) return false;
  return [data.submittedBy, data.email, data.userEmail, data.emailAddress]
    .some((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim()));
}

export interface SubmissionStatusControlsProps {
  collection: string;
  id: string;
  /** The saved status word. */
  status: unknown;
  /** Whether the record has an email address the decision email can go to. */
  hasEmail?: boolean;
  /** Called after the new status is saved, with the decision and history the server stored. */
  onChange?: (status: SubmissionDecision, saved?: DecisionResponse) => void;
  /** The staff area whose roles see the buttons. Default `kycCdd`. */
  area?: StaffArea;
  /**
   * Saves the status through another server route (Form CMS records) instead of the decision
   * route. Gets the checked rejection reason. Resolves with whether the decision email went
   * (null when none was due).
   */
  save?: (status: SubmissionDecision, reason?: string) => Promise<{ emailSent: boolean | null }>;
}

const SubmissionStatusControls: React.FC<SubmissionStatusControlsProps> = ({ collection, id, status, hasEmail = false, onChange, area = 'kycCdd', save }) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [pending, setPending] = useState<SubmissionDecision | null>(null);
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const current = String(status || '').toLowerCase();

  if (!canOpen(user?.role, area)) return null;

  const close = () => {
    if (saving) return;
    setPending(null);
    setReason('');
    setReasonError(null);
  };

  const confirm = async () => {
    if (!pending) return;
    const next = pending;
    let cleanReason: string | undefined;
    if (next === 'rejected') {
      const checked = checkDecisionReason(reason);
      if (!checked.ok) {
        setReasonError(checked.error);
        return;
      }
      cleanReason = checked.reason;
    }
    setSaving(true);
    if (save) {
      await saveOnServer(next, save, cleanReason);
      return;
    }
    let saved: DecisionResponse;
    try {
      saved = await saveSubmissionDecision(collection, id, next, cleanReason);
    } catch (error) {
      console.error('Error updating status:', error);
      toast({ title: 'The status was not saved', description: String((error as Error)?.message || 'Try again. If it keeps failing, tell the IT team.'), variant: 'destructive' });
      setSaving(false);
      return;
    }
    onChange?.(next, saved);

    let emailFailed = false;
    if (next === 'approved' || next === 'rejected') {
      try {
        await sendDecisionEmail(collection, id, next);
      } catch (emailError) {
        // The status is saved either way; say the email did not go.
        emailFailed = true;
        console.error('Decision email not sent:', emailError);
        toast({
          title: 'Status saved, but the customer was not emailed',
          description: String((emailError as Error).message || emailError),
          variant: 'destructive',
        });
      }
    }
    if (!emailFailed) toast({ title: `Marked as ${WORD[next]}` });
    setSaving(false);
    setPending(null);
    setReason('');
    setReasonError(null);
  };

  const saveOnServer = async (next: SubmissionDecision, saveStatus: NonNullable<SubmissionStatusControlsProps['save']>, cleanReason?: string) => {
    let emailSent: boolean | null = null;
    try {
      ({ emailSent } = await saveStatus(next, cleanReason));
    } catch (error) {
      console.error('Error updating status:', error);
      toast({ title: 'The status was not saved', description: 'Try again. If it keeps failing, tell the IT team.', variant: 'destructive' });
      setSaving(false);
      return;
    }
    onChange?.(next);
    if (emailSent === false) {
      toast({ title: 'Status saved, but the customer was not emailed', description: 'Tell the IT team so they can check the email service.', variant: 'destructive' });
    } else {
      toast({ title: `Marked as ${WORD[next]}` });
    }
    setSaving(false);
    setPending(null);
    setReason('');
    setReasonError(null);
  };

  return (
    <>
      <div role="group" aria-label="Set status" className="flex flex-wrap gap-2">
        {OPTIONS.map((option) => {
          const selected = current === option.value;
          return (
            <HeaderButton
              key={option.value}
              tone={selected ? option.tone : 'secondary'}
              aria-pressed={selected}
              disabled={saving}
              onClick={() => setPending(option.value)}
              className={selected ? SELECTED_CLASS[option.tone] : undefined}
            >
              {option.label}
            </HeaderButton>
          );
        })}
      </div>

      <Dialog open={pending !== null} onClose={close}>
        <DialogTitle>Change status to “{pending ? WORD[pending] : ''}”?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            The submission will show as {pending ? WORD[pending] : ''}
            {pending === 'approved' && ' (the customer sees “Accepted”)'}
            {pending === 'rejected' && ' (the customer sees “Not accepted”)'}.
            {hasEmail && (pending === 'approved' || pending === 'rejected') && ' The customer will get an email about it.'}
          </DialogContentText>
          {pending === 'rejected' && (
            <TextField
              autoFocus
              fullWidth
              required
              multiline
              minRows={3}
              margin="normal"
              label="Reason for rejecting"
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                if (reasonError) setReasonError(null);
              }}
              error={Boolean(reasonError)}
              helperText={reasonError || `The customer sees this on their submission${hasEmail ? ' and in the email' : ''}. ${reason.trim().length} of ${REASON_MAX} characters.`}
              inputProps={{ maxLength: REASON_MAX, 'data-testid': 'rejection-reason' }}
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={saving}>Cancel</Button>
          <Button onClick={confirm} variant="contained" disabled={saving}>
            {saving ? 'Saving…' : 'Change status'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

export default SubmissionStatusControls;
