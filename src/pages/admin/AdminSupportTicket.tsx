import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { ReplyBox, StatusPill, TicketConversation } from '@/components/support/TicketConversation';
import { supportApi, SupportApiError, type StaffMember, type StaffTicket } from '@/services/supportApi';
import {
  CATEGORY_LABELS, STATUS_LABELS, TICKET_STATUSES, historyText, whenInSentence, whenText, type TicketStatus,
} from '@/utils/supportTickets';

const select = 'h-10 w-full rounded-lg border border-input bg-white px-3 text-[15px] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-60';

/**
 * One support ticket for staff: the conversation and a reply box; beside it the status, who it is
 * assigned to, who sent it, and the history of every change with who made it and when.
 */
const AdminSupportTicket: React.FC = () => {
  const { ref = '' } = useParams();
  const [ticket, setTicket] = useState<StaffTicket | null>(null);
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [problem, setProblem] = useState<'missing' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    let live = true;
    setTicket(null);
    setProblem(null);
    supportApi.get(ref)
      .then((data) => { if (live) setTicket(data.ticket); })
      .catch((err) => { if (live) setProblem(err instanceof SupportApiError && err.status === 404 ? 'missing' : 'failed'); });
    supportApi.staffMembers().then((data) => { if (live) setMembers(data.members); }).catch(() => {});
    return () => { live = false; };
  }, [ref]);

  const changed = (next: StaffTicket) => {
    setTicket(next);
    window.dispatchEvent(new Event('support-tickets-changed'));
  };

  const reply = async (text: string, files: File[]) => changed((await supportApi.reply(ref, text, files)).ticket);

  const run = async (action: () => Promise<{ ticket: StaffTicket }>, failure: string) => {
    setBusy(true);
    setActionError('');
    try {
      changed((await action()).ticket);
    } catch {
      setActionError(failure);
    } finally {
      setBusy(false);
    }
  };
  const changeStatus = (status: TicketStatus) => run(() => supportApi.setStatus(ref, status), 'The status was not changed. Refresh the page and try again.');
  const assign = (uid: string) => run(() => supportApi.assign(ref, uid || null), 'The ticket was not assigned. Refresh the page and try again.');

  const assigneeMissing = ticket?.assignee && !members.some((m) => m.uid === ticket.assignee?.uid);

  return (
    <div className="mx-auto max-w-[1100px] text-foreground sm:p-2">
      <Link to="/admin/support" className="inline-flex min-h-[40px] items-center gap-1.5 text-[15px] text-muted-foreground hover:text-primary">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Support
      </Link>

      {problem === 'missing' && <p className="mt-3 rounded-lg border border-dashed border-input p-6 text-muted-foreground">There is no ticket {ref}.</p>}
      {problem === 'failed' && (
        <p role="alert" className="mt-3 rounded-lg border border-destructive-line bg-destructive-soft p-3 text-[15px] text-destructive-strong">
          Could not load this ticket. Check your connection and refresh the page.
        </p>
      )}
      {!ticket && !problem && <div className="mt-3 h-40 animate-pulse rounded-lg bg-sunken" aria-busy="true" aria-label="Loading" />}

      {ticket && (
        <>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="font-mono text-[1.5rem] font-semibold sm:text-[2rem]">{ticket.ref}</h1>
            <StatusPill status={ticket.status} />
            {ticket.waitingOn === 'staff' && <span className="text-sm text-warning">Needs a reply</span>}
          </div>
          <p className="mt-1 text-muted-foreground">{CATEGORY_LABELS[ticket.category] ?? 'Other'} · sent {whenInSentence(ticket.createdAt)}</p>

          <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0">
              <TicketConversation messages={ticket.messages ?? []} viewer="staff" />
              <div className="mt-6 rounded-lg border border-border bg-white p-4">
                <ReplyBox
                  viewer="staff"
                  label="Reply to the customer"
                  hint={`Your reply is emailed to ${ticket.email}. The customer sees it as from "NEM Insurance support", not your name.`}
                  buttonLabel="Send reply"
                  onSend={reply}
                />
              </div>
            </div>

            <aside className="flex flex-col gap-4 lg:order-none">
              <section className="rounded-lg border border-border bg-white p-4" aria-labelledby="ticket-manage">
                <h2 id="ticket-manage" className="sr-only">Manage ticket</h2>
                <label htmlFor="ticket-status" className="mb-1 block text-sm font-medium text-muted-foreground">Status</label>
                <select id="ticket-status" value={ticket.status} disabled={busy} onChange={(e) => changeStatus(e.target.value as TicketStatus)} className={select}>
                  {TICKET_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                </select>
                {ticket.status !== 'resolved' && (
                  <button
                    type="button" disabled={busy} onClick={() => changeStatus('resolved')}
                    className="mt-2 min-h-[40px] w-full rounded-lg border border-primary bg-primary px-4 text-[15px] font-semibold text-white hover:bg-primary-dark disabled:opacity-60"
                  >
                    Mark resolved
                  </button>
                )}

                <label htmlFor="ticket-assignee" className="mb-1 mt-4 block text-sm font-medium text-muted-foreground">Assigned to</label>
                <select id="ticket-assignee" value={ticket.assignee?.uid ?? ''} disabled={busy} onChange={(e) => assign(e.target.value)} className={select}>
                  <option value="">Nobody</option>
                  {assigneeMissing && ticket.assignee && <option value={ticket.assignee.uid}>{ticket.assignee.name}</option>}
                  {members.map((m) => <option key={m.uid} value={m.uid}>{m.name}</option>)}
                </select>
                {actionError && <p role="alert" className="mt-2 text-sm text-destructive-strong">{actionError}</p>}
              </section>

              <section className="rounded-lg border border-border bg-white p-4" aria-labelledby="ticket-from">
                <h2 id="ticket-from" className="text-sm font-semibold">Sent by</h2>
                <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[15px]">
                  <dt className="text-muted-foreground">Name</dt><dd className="[overflow-wrap:anywhere]">{ticket.name || 'Not given'}</dd>
                  <dt className="text-muted-foreground">Email</dt><dd className="[overflow-wrap:anywhere]"><a href={`mailto:${ticket.email}`} className="underline">{ticket.email}</a></dd>
                  <dt className="text-muted-foreground">Account</dt><dd>{ticket.hasAccount ? 'Signed in' : 'Guest (not signed in)'}</dd>
                  <dt className="text-muted-foreground">Page</dt><dd className="[overflow-wrap:anywhere]">{ticket.page || 'Not given'}</dd>
                </dl>
              </section>

              <section className="rounded-lg border border-border bg-white p-4" aria-labelledby="ticket-history" data-testid="ticket-history">
                <h2 id="ticket-history" className="text-sm font-semibold">History</h2>
                <ol className="mt-2 flex flex-col gap-2.5 border-l border-border pl-3">
                  {[...(ticket.history ?? [])].reverse().map((entry, i) => (
                    <li key={i} className="text-sm" data-testid="history-entry" data-type={entry.type}>
                      <span className="block text-foreground">{historyText(entry)}</span>
                      <span className="block text-muted-foreground">{whenText(entry.at)}</span>
                    </li>
                  ))}
                </ol>
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
};

export default AdminSupportTicket;
