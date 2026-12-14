import React, { useCallback, useEffect, useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, TextField } from '@mui/material';
import { MessageSquarePlus } from 'lucide-react';
import { StatusPill } from '@/components/common/States';
import { AnswerSection, HeaderButton, NotAnswered } from '@/components/common/SubmissionView';
import { useToast } from '@/hooks/use-toast';
import { formatDisplayDate, formatDisplayDateTime } from '@/utils/dateFormatter';
import {
  infoRequestsApi,
  type InfoRequest,
  type InfoRequestAnswer,
  type InfoRequestState,
} from '@/services/infoRequestsApi';
import RequestInfoDialog from './RequestInfoDialog';

/**
 * The "Requests" section of a staff submission viewer: who asked the customer for what and when,
 * the message, the state, the answers with the value each one replaced, and the files. Staff can
 * ask again, send a reminder (a new link) or cancel a request that is still open.
 */

export const STATE_PILL: Record<InfoRequestState, { label: string; tone: 'warning' | 'success' | 'neutral' | 'danger' }> = {
  waiting: { label: 'Waiting for customer', tone: 'warning' },
  expired: { label: 'Link expired', tone: 'danger' },
  answered: { label: 'Answered', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** One stored answer as text. */
export function answerText(value: unknown, type?: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length ? value.map((v) => answerText(v) ?? '').filter(Boolean).join(', ') : null;
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).map(([k, v]) => `${k}: ${answerText(v) ?? ''}`).join(', ') || null;
  }
  if (type === 'date' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return formatDisplayDate(value, value);
  return String(value);
}

const linkCls = 'font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded';

export interface InfoRequestsSectionProps {
  collection: string;
  id: string;
  /** The submission, to clear the "information received" badge once a staff member has seen it. */
  record?: { infoRequest?: { status?: string | null; seenAt?: number | null } | null } | null;
  /** Called after a request is sent, cancelled or answered, so the viewer can reload the record. */
  onChanged?: () => void;
}

const InfoRequestsSection: React.FC<InfoRequestsSectionProps> = ({ collection, id, record, onChanged }) => {
  const { toast } = useToast();
  const [requests, setRequests] = useState<InfoRequest[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [cancelling, setCancelling] = useState<InfoRequest | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const data = await infoRequestsApi.fields(collection, id);
      setRequests(data.requests);
    } catch {
      setLoadFailed(true);
    }
  }, [collection, id]);

  useEffect(() => { void load(); }, [load]);

  const unseen = record?.infoRequest?.status === 'answered' && !record?.infoRequest?.seenAt;
  useEffect(() => {
    if (unseen) infoRequestsApi.markSeen(collection, id).catch(() => {});
  }, [unseen, collection, id]);

  const remind = async (request: InfoRequest) => {
    setBusy(request.id);
    try {
      const result = await infoRequestsApi.remind(request.id);
      setRequests(result.requests);
      toast(result.emailSent
        ? { title: 'Reminder sent', description: `A new link went to ${request.recipientEmail}. The old link no longer works.` }
        : { title: 'The reminder email did not go', description: 'The link was renewed. Try again later, or tell the IT team.', variant: 'destructive' });
    } catch (e) {
      toast({ title: 'No reminder was sent', description: e instanceof Error ? e.message : 'Try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const confirmCancel = async () => {
    if (!cancelling) return;
    const request = cancelling;
    setBusy(request.id);
    try {
      const result = await infoRequestsApi.cancel(request.id, cancelReason.trim() || undefined);
      setRequests(result.requests);
      setCancelling(null);
      setCancelReason('');
      toast({ title: 'Request cancelled', description: 'The link in the customer’s email no longer works.' });
      onChanged?.();
    } catch (e) {
      toast({ title: 'The request was not cancelled', description: e instanceof Error ? e.message : 'Try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const download = (fn: () => Promise<void>) => {
    fn().catch(() => toast({ title: 'The file did not download', description: 'Try again. If it keeps failing, the file may be missing.', variant: 'destructive' }));
  };

  return (
    <AnswerSection
      id="info-requests"
      title="Requests"
      description="Information asked for from the person who sent this submission."
      actions={(
        <HeaderButton tone="primary" onClick={() => setDialogOpen(true)} icon={<MessageSquarePlus className="h-4 w-4" aria-hidden />}>
          Request information
        </HeaderButton>
      )}
    >
      <div data-testid="info-requests">
        {loadFailed && (
          <p className="text-sm text-destructive">
            The requests could not be loaded. <button type="button" className={linkCls} onClick={() => void load()}>Try again</button>
          </p>
        )}
        {!loadFailed && requests === null && <p className="text-sm text-muted-foreground">Loading requests…</p>}
        {requests && requests.length === 0 && (
          <p className="text-[15px] text-muted-foreground">Nothing has been asked for yet. Use “Request information” to ask the customer to correct an answer or send something new.</p>
        )}
        {requests && requests.length > 0 && (
          <ol className="space-y-4">
            {requests.map((request) => (
              <li key={request.id} className="rounded-xl border border-border p-4" data-testid="info-request">
                <RequestCard
                  request={request}
                  busy={busy === request.id}
                  onRemind={() => void remind(request)}
                  onCancel={() => { setCancelling(request); setCancelReason(''); }}
                  onDownload={download}
                />
              </li>
            ))}
          </ol>
        )}
      </div>

      <RequestInfoDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        collection={collection}
        id={id}
        onSent={({ requests: next, emailSent, request }) => {
          setRequests(next);
          toast(emailSent
            ? { title: 'Request sent', description: `${request.recipientEmail} has been emailed a link to answer.` }
            : { title: 'Request saved, but the email did not go', description: 'Use “Send reminder” to try again, or tell the IT team.', variant: 'destructive' });
          onChanged?.();
        }}
      />

      <Dialog open={cancelling !== null} onClose={busy ? undefined : () => setCancelling(null)} aria-labelledby="cancel-request-title">
        <DialogTitle id="cancel-request-title">Cancel this request?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            The link in the customer’s email will stop working. What they were asked for stays in the history.
          </DialogContentText>
          <TextField
            fullWidth
            multiline
            minRows={2}
            margin="normal"
            label="Reason (optional, for staff)"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            inputProps={{ maxLength: 1000 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelling(null)} disabled={Boolean(busy)}>Keep it open</Button>
          <Button onClick={() => void confirmCancel()} color="error" variant="contained" disabled={Boolean(busy)}>
            {busy ? 'Cancelling…' : 'Cancel request'}
          </Button>
        </DialogActions>
      </Dialog>
    </AnswerSection>
  );
};

const RequestCard: React.FC<{
  request: InfoRequest;
  busy: boolean;
  onRemind: () => void;
  onCancel: () => void;
  onDownload: (fn: () => Promise<void>) => void;
}> = ({ request, busy, onRemind, onCancel, onDownload }) => {
  const pill = STATE_PILL[request.state];
  const open = request.state === 'waiting' || request.state === 'expired';
  const lastReminder = request.reminders[request.reminders.length - 1];
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
        <span className="text-foreground">
          Asked by <strong>{request.createdBy?.name || 'staff'}</strong> on {formatDisplayDateTime(request.createdAt)}
        </span>
      </div>
      <p className="text-[13px] text-muted-foreground">
        Sent to {request.recipientEmail}
        {open && ` · link ${request.state === 'expired' ? 'expired' : 'expires'} ${formatDisplayDate(request.expiresAt)}`}
        {lastReminder && ` · reminder sent ${formatDisplayDateTime(lastReminder.at)} by ${lastReminder.byName}`}
      </p>
      {(request.emailSent === false || lastReminder?.emailSent === false) && open && (
        <p className="text-[13px] font-medium text-destructive" role="status">The email did not go. Send a reminder to try again.</p>
      )}
      <blockquote className="whitespace-pre-wrap break-words border-l-2 border-primary bg-background px-3 py-2 text-foreground">{request.message}</blockquote>

      {request.state !== 'answered' && (
        <div>
          <p className="mb-1 font-medium text-foreground">Asked for</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {request.items.map((item) => (
              <li key={item.key}>
                {item.label}
                {item.kind === 'custom' && <span className="text-muted-foreground"> (new question{item.required ? '' : ', optional'})</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {request.state === 'answered' && (
        <div>
          <p className="mb-2 font-medium text-foreground">Answered on {formatDisplayDateTime(request.answeredAt)}</p>
          <div>
            {/* A table from tablet width up; on a phone each answer is stacked, Before above Now. */}
            <table className="block w-full border-collapse text-left text-sm sm:table">
              <thead className="sr-only sm:not-sr-only sm:table-header-group">
                <tr className="border-b border-border text-[13px] text-muted-foreground">
                  <th scope="col" className="py-2 pr-3 font-medium">Question</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Before</th>
                  <th scope="col" className="py-2 font-medium">Now</th>
                </tr>
              </thead>
              <tbody className="block sm:table-row-group">
                {request.answers.map((answer) => (
                  <AnswerRow key={answer.key} requestId={request.id} answer={answer} onDownload={onDownload} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {request.state === 'cancelled' && (
        <p className="text-[13px] text-muted-foreground">
          Cancelled by {request.cancelledBy?.name || 'staff'} on {formatDisplayDateTime(request.cancelledAt)}{request.cancelReason ? `: ${request.cancelReason}` : '.'}
        </p>
      )}

      {open && (
        <div className="flex flex-wrap gap-2 pt-1">
          <HeaderButton onClick={onRemind} disabled={busy}>{busy ? 'Working…' : 'Send reminder'}</HeaderButton>
          <HeaderButton tone="danger" onClick={onCancel} disabled={busy}>Cancel request</HeaderButton>
        </div>
      )}
    </div>
  );
};

const AnswerRow: React.FC<{ requestId: string; answer: InfoRequestAnswer; onDownload: (fn: () => Promise<void>) => void }> = ({ requestId, answer, onDownload }) => {
  const isFile = answer.type === 'file' || answer.type === 'files';
  const beforeNames = isFile && Array.isArray(answer.before) ? (answer.before as string[]) : [];
  const before = answer.kind === 'custom'
    ? <span className="text-subtle">New question</span>
    : isFile
      ? (beforeNames.length ? beforeNames.map((name, i) => (
        <button key={`${name}-${i}`} type="button" className={`${linkCls} mr-2 block text-left`} onClick={() => onDownload(() => infoRequestsApi.downloadPrevious(requestId, answer.key, i, name))}>{name}</button>
      )) : <NotAnswered />)
      : (answerText(answer.before, answer.type) ?? <NotAnswered />);
  const now = isFile
    ? (answer.files.length
      ? answer.files.map((file) => (
        <button key={file.fileId} type="button" className={`${linkCls} mr-2 block text-left`} onClick={() => onDownload(() => infoRequestsApi.downloadFile(requestId, file))}>{file.name}</button>
      ))
      : <span className="text-muted-foreground">{beforeNames.length ? 'Kept the current file' : <NotAnswered />}</span>)
    : (answerText(answer.after, answer.type) ?? <NotAnswered />);
  return (
    <tr className="block border-b border-border py-2 align-top last:border-b-0 sm:table-row sm:py-0" data-testid="info-request-answer">
      <th scope="row" className="block pb-1 pr-3 font-medium text-foreground sm:table-cell sm:py-2">
        {answer.label}
        {answer.kind === 'field' && !answer.changed && <span className="block text-[12px] font-normal text-muted-foreground">Not changed</span>}
        {answer.kind === 'field' && answer.changed && <span className="block text-[12px] font-normal text-success">Changed</span>}
      </th>
      <td className="block pb-1 pr-3 text-muted-foreground break-words sm:table-cell sm:py-2">
        <span className="mr-1 text-[12px] font-medium text-muted-foreground sm:hidden">Before:</span>{before}
      </td>
      <td className="block text-foreground break-words sm:table-cell sm:py-2">
        <span className="mr-1 text-[12px] font-medium text-muted-foreground sm:hidden">Now:</span>{now}
      </td>
    </tr>
  );
};

export default InfoRequestsSection;
