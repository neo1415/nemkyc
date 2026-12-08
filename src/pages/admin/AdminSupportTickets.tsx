import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { StatusPill } from '@/components/support/TicketConversation';
import { supportApi, type StaffTicket } from '@/services/supportApi';
import { STATUS_LABELS, TICKET_STATUSES, ticketsSummary, whenText, type TicketStatus } from '@/utils/supportTickets';

type Filter = TicketStatus | 'all';
const isStatus = (value: string | null): value is TicketStatus => TICKET_STATUSES.includes(value as TicketStatus);

/**
 * Support: the problems people report from the website, newest first, one line per ticket.
 * Admins and super admins see it; every new ticket is also emailed to the super admins.
 */
const AdminSupportTickets: React.FC = () => {
  const [tickets, setTickets] = useState<StaffTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [params, setParams] = useSearchParams();
  const requested = params.get('status');
  const filter: Filter = isStatus(requested) ? requested : 'all';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setTickets((await supportApi.list()).tickets);
    } catch {
      setError('Could not load the tickets. Check your connection and press Refresh.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const counts = Object.fromEntries(TICKET_STATUSES.map((s) => [s, tickets.filter((t) => t.status === s).length])) as Record<TicketStatus, number>;
  const shown = filter === 'all' ? tickets : tickets.filter((t) => t.status === filter);
  const chips: Array<[Filter, string, number]> = [
    ['all', 'All', tickets.length],
    ...TICKET_STATUSES.map((s): [Filter, string, number] => [s, STATUS_LABELS[s], counts[s]]),
  ];

  return (
    <div className="mx-auto max-w-[1100px] text-[#1f1a1a] sm:p-2">
      <h1 className="text-[1.6rem] font-semibold sm:text-[2rem]">Support</h1>
      <p className="mt-1 max-w-2xl text-[#5b5150]">
        Problems people report from the website. Each new ticket is emailed to the super admins. Your reply is emailed to the customer.
      </p>

      {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-[15px] text-red-800">{error}</p>}

      {tickets.length > 0 && <p className="mt-5 text-[#5b5150]" data-testid="tickets-summary">{ticketsSummary(counts)}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Show" className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          {chips.map(([value, label, count]) => {
            const selected = filter === value;
            return (
              <button
                key={value} type="button" aria-pressed={selected}
                onClick={() => setParams(value === 'all' ? {} : { status: value }, { replace: true })}
                className={`rounded-full border px-3 py-1 text-sm ${selected ? 'border-[#800020] bg-[#f8eef0] text-[#800020]' : 'border-[#e0e0e0] bg-white'}`}
              >
                {label} {count}
              </button>
            );
          })}
        </div>
        <button type="button" onClick={load} disabled={loading} className="rounded-lg px-2 py-1 text-sm text-[#5b5150] hover:text-[#800020] disabled:opacity-60">
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      <div className="mt-4">
        {loading && tickets.length === 0 ? (
          <div className="h-32 animate-pulse rounded-lg bg-[#efe7e3]" aria-busy="true" aria-label="Loading" />
        ) : shown.length === 0 && !error ? (
          <div className="rounded-lg border border-dashed border-[#d9cfcb] p-6 text-center sm:p-10" data-testid="tickets-empty">
            {tickets.length === 0 ? (
              <>
                <h2 className="text-lg font-semibold">No tickets yet</h2>
                <p className="mx-auto mt-2 max-w-md text-[#5b5150]">
                  When someone uses "Report a problem" on the website, their ticket appears here and the super admins get an email.
                </p>
              </>
            ) : (
              <p className="text-[#5b5150]">No {STATUS_LABELS[filter as TicketStatus].toLowerCase()} tickets. Choose All to see every ticket.</p>
            )}
          </div>
        ) : (
          <ul className="overflow-hidden rounded-lg border border-[#e0e0e0] bg-white" data-testid="tickets-list">
            {shown.map((ticket, i) => (
              <li key={ticket.ref} className={i === 0 ? '' : 'border-t border-[#e0e0e0]'}>
                <Link to={`/admin/support/${ticket.ref}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-[#fbf8f6]">
                  <span className="min-w-0 flex-[1_1_260px]">
                    <span className="line-clamp-2 font-semibold [overflow-wrap:anywhere]">{ticket.summary}</span>
                    <span className="mt-0.5 block text-sm text-[#5b5150] [overflow-wrap:anywhere]">
                      <span className="font-mono">{ticket.ref}</span> · {ticket.name || ticket.email} · {whenText(ticket.createdAt)}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    {ticket.waitingOn === 'staff' && <span className="text-sm text-[#b54708]">Needs a reply</span>}
                    <StatusPill status={ticket.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export default AdminSupportTickets;
