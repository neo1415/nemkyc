import React, { useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material';
import { db } from '../../firebase/config';
import { useAuth } from '../../contexts/AuthContext';
import { canOpen } from '../../config/staffAccess';
import { useToast } from '../../hooks/use-toast';
import { sendDecisionEmail } from '../../services/emailService';
import { HeaderButton } from '../common/SubmissionView';

/**
 * The Processing / Approved / Rejected buttons for a KYC, CDD or NFIU submission, with the
 * confirmation dialog. Saving writes `status` on the submission (firestore.rules lets compliance
 * and admins update these collections); approving or rejecting then asks the server to email the
 * customer (POST /send-claim-approval-email, which reads the address from the saved record).
 *
 * Shared by the generic viewer and every special KYC/CDD/NFIU viewer, so the decision works the
 * same everywhere. Shown only to roles that may open the KYC/CDD area (`kycCdd`).
 */

export type SubmissionDecision = 'processing' | 'approved' | 'rejected';

const OPTIONS: { value: SubmissionDecision; label: string; tone: 'warning' | 'success' | 'danger' }[] = [
  { value: 'processing', label: 'Processing', tone: 'warning' },
  { value: 'approved', label: 'Approved', tone: 'success' },
  { value: 'rejected', label: 'Rejected', tone: 'danger' },
];

const SELECTED_CLASS = {
  warning: 'bg-[#fffaeb]',
  success: 'bg-[#ecfdf3]',
  danger: 'bg-[#fef3f2]',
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
  /** Called after the new status is saved. */
  onChange?: (status: SubmissionDecision) => void;
}

const SubmissionStatusControls: React.FC<SubmissionStatusControlsProps> = ({ collection, id, status, hasEmail = false, onChange }) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [pending, setPending] = useState<SubmissionDecision | null>(null);
  const [saving, setSaving] = useState(false);
  const current = String(status || '').toLowerCase();

  if (!canOpen(user?.role, 'kycCdd')) return null;

  const close = () => {
    if (!saving) setPending(null);
  };

  const confirm = async () => {
    if (!pending) return;
    const next = pending;
    setSaving(true);
    try {
      await updateDoc(doc(db, collection, id), { status: next, updatedAt: new Date() });
    } catch (error) {
      console.error('Error updating status:', error);
      toast({ title: 'The status was not saved', description: 'Try again. If it keeps failing, tell the IT team.', variant: 'destructive' });
      setSaving(false);
      return;
    }
    onChange?.(next);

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
