import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { ReplyBox, StatusPill, TicketConversation } from '@/components/support/TicketConversation';
import { supportApi, SupportApiError, type StaffTicket } from '@/services/supportApi';
import { whenInSentence, type TicketStatus } from '@/utils/supportTickets';

// What staff can do next from each status (the backend enforces the same moves).
const ACTIONS: Record<TicketStatus, Array<{ to: TicketStatus; label: string; main?: boolean }>> = {
  open: [{ to: 'resolved', label: 'Mark resolved', main: true }, { to: 'in_progress', label: 'Mark in progress' }],
  in_progress: [{ to: 'resolved', label: 'Mark resolved', main: true }, { to: 'open', label: 'Move back to open' }],
  resolved: [{ to: 'open', label: 'Reopen' }],
};

/** One support ticket for staff: who reported it, the conversation, a reply box and the status buttons. */
const AdminSupportTicket: React.FC = () => {
  const { ref = '' } = useParams();
  const [ticket, setTicket] = useState<StaffTicket | null>(null);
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
    return () => { live = false; };
  }, [ref]);

  const reply = async (text: string) => setTicket((await supportApi.reply(ref, text)).ticket);

  const changeStatus = async (status: TicketStatus) => {
    setBusy(true);
    setActionError('');
    try {
      setTicket((await supportApi.setStatus(ref, status)).ticket);
    } catch {
      setActionError('The ticket was not changed. Refresh the page and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[820px] text-[#1f1a1a] sm:p-2">
      <Link to="/admin/support" className="inline-flex min-h-[40px] items-center gap-1.5 text-[15px] text-[#5b5150] hover:text-[#9e3234]">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Support
      </Link>

      {problem === 'missing' && <p className="mt-3 rounded-lg border border-dashed border-[#d9cfcb] p-6 text-[#5b5150]">There is no ticket {ref}.</p>}
      {problem === 'failed' && (
        <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-[15px] text-red-800">
          Could not load this ticket. Check your connection and refresh the page.
        </p>
      )}
      {!ticket && !problem && <div className="mt-3 h-40 animate-pulse rounded-lg bg-[#efe7e3]" aria-busy="true" aria-label="Loading" />}

      {ticket && (
        <>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="font-mono text-[1.5rem] font-semibold sm:text-[2rem]">{ticket.ref}</h1>
            <StatusPill status={ticket.status} />
            {ticket.waitingOn === 'staff' && <span className="text-sm text-[#b54708]">Needs a reply</span>}
          </div>
          <p className="mt-1 text-[#5b5150] [overflow-wrap:anywhere]">
            {[
              ticket.name ? `${ticket.name} (${ticket.email})` : ticket.email,
              ticket.hasAccount ? null : 'no account',
              ticket.page ? `about ${ticket.page}` : null,
              `sent ${whenInSentence(ticket.createdAt)}`,
            ].filter(Boolean).join(' · ')}
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            {ACTIONS[ticket.status].map((action) => (
              <button
                key={action.to} type="button" disabled={busy} onClick={() => changeStatus(action.to)}
                className={`min-h-[40px] rounded-lg border px-4 text-[15px] font-semibold disabled:opacity-60 ${
                  action.main ? 'border-[#9e3234] bg-[#9e3234] text-white hover:bg-[#7f2729]' : 'border-[#9e3234] bg-white text-[#9e3234] hover:bg-[#f8e9e9]'}`}
              >
                {action.label}
              </button>
            ))}
          </div>
          {actionError && <p role="alert" className="mt-2 text-sm text-red-700">{actionError}</p>}

          <div className="mt-6"><TicketConversation messages={ticket.messages ?? []} viewer="staff" /></div>

          <div className="mt-6 rounded-lg border border-[#ece3df] bg-white p-4">
            <ReplyBox
              viewer="staff"
              label="Reply to the customer"
              hint={`Your reply is emailed to ${ticket.email}. The customer sees it as from "NEM Insurance support", not your name.`}
              buttonLabel="Send reply"
              onSend={reply}
            />
          </div>
        </>
      )}
    </div>
  );
};

export default AdminSupportTicket;
