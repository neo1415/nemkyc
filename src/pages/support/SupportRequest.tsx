import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { accountPath } from '@/components/layout/siteLinks';
import { ReplyBox, StatusPill, TicketConversation } from '@/components/support/TicketConversation';
import { supportApi, SupportApiError, type Ticket } from '@/services/supportApi';
import { CATEGORY_LABELS, whenInSentence } from '@/utils/supportTickets';

/** A signed-in person's own support request: the conversation with NEM and a box to answer. */
const SupportRequest: React.FC = () => {
  const { ref = '' } = useParams();
  const { isAdmin } = useAuth();
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [problem, setProblem] = useState<'missing' | 'failed' | null>(null);

  useEffect(() => {
    let live = true;
    setTicket(null);
    setProblem(null);
    supportApi.myTicket(ref)
      .then((data) => { if (live) setTicket(data.ticket); })
      .catch((err) => { if (live) setProblem(err instanceof SupportApiError && err.status === 404 ? 'missing' : 'failed'); });
    return () => { live = false; };
  }, [ref]);

  const answer = async (text: string, files: File[]) => setTicket((await supportApi.answer(ref, text, files)).ticket);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-2xl px-4 pb-16 pt-6 sm:px-6">
        <Link to={accountPath(isAdmin())} className="inline-flex min-h-[44px] items-center gap-1.5 text-[15px] font-medium text-muted-foreground hover:text-primary">
          <ArrowLeft className="h-4 w-4" aria-hidden /> My account
        </Link>

        {problem === 'missing' && (
          <div className="mt-4 rounded-2xl border border-border bg-white p-6">
            <h1 className="text-2xl font-semibold">We could not find that request</h1>
            <p className="mt-2 text-muted-foreground">
              It may belong to a different account. Requests sent without signing in are answered by email only.
            </p>
          </div>
        )}
        {problem === 'failed' && (
          <p role="alert" className="mt-4 rounded-2xl border border-destructive-line bg-destructive-soft p-5 text-[15px] text-destructive-strong">
            We could not load this request. Check your connection and refresh the page.
          </p>
        )}
        {!ticket && !problem && <div className="mt-4 h-40 animate-pulse rounded-2xl bg-sunken" aria-busy="true" aria-label="Loading" />}

        {ticket && (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Support request <span className="font-mono">{ticket.ref}</span></h1>
              <StatusPill status={ticket.status} viewer="customer" />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {CATEGORY_LABELS[ticket.category] ?? 'Other'} · sent {whenInSentence(ticket.createdAt)}{ticket.page ? ` · about ${ticket.page}` : ''}
            </p>

            <div className="mt-6"><TicketConversation messages={ticket.messages ?? []} viewer="customer" /></div>

            <div className="mt-8 rounded-2xl border border-border bg-white p-5">
              <ReplyBox
                viewer="customer"
                label="Write a reply"
                hint={ticket.status === 'resolved' ? 'This request is resolved. If it is not sorted, write to us here and we will open it again.' : undefined}
                buttonLabel="Send reply"
                onSend={answer}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default SupportRequest;
