import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusPill } from './TicketConversation';
import { supportApi, type Ticket } from '@/services/supportApi';
import { reportProblemPath, whenInSentence } from '@/utils/supportTickets';

/**
 * Customer dashboard: the problems this person reported and whether NEM has answered, plus the
 * link to report one. With no requests (or if they cannot be loaded) only the link shows.
 */
const YourSupportRequests: React.FC = () => {
  const [tickets, setTickets] = useState<Ticket[]>([]);

  useEffect(() => {
    let live = true;
    supportApi.mine().then((data) => { if (live) setTickets(data.tickets); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const reportLink = (
    <Link to={reportProblemPath('/dashboard')} className="font-semibold text-primary underline-offset-2 hover:underline">Report a problem</Link>
  );

  if (tickets.length === 0) {
    return <p className="text-[15px] text-muted-foreground" data-testid="support-requests">Something on this website not working? {reportLink}</p>;
  }

  return (
    <section aria-labelledby="support-heading" data-testid="support-requests">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="support-heading" className="text-xl font-semibold">Your support requests</h2>
        <span className="text-[15px]">{reportLink}</span>
      </div>
      <ul className="mt-4 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-white">
        {tickets.map((ticket) => {
          const last = ticket.messages?.[ticket.messages.length - 1];
          const answered = ticket.status !== 'resolved' && last?.kind === 'staff';
          return (
            <li key={ticket.ref}>
              <Link to={`/support/requests/${ticket.ref}`} className="flex flex-col gap-1 px-5 py-4 hover:bg-background sm:flex-row sm:items-center sm:gap-6">
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-semibold [overflow-wrap:anywhere]">{ticket.summary}</span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">
                    <span className="font-mono">{ticket.ref}</span> · sent {whenInSentence(ticket.createdAt)}
                    {answered && <> · <span className="font-medium text-warning-strong">NEM replied {whenInSentence(last?.at)}</span></>}
                  </span>
                </span>
                <span><StatusPill status={ticket.status} viewer="customer" /></span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export default YourSupportRequests;
