import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Columns3, List, Paperclip, RefreshCw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { StatusPill } from '@/components/support/TicketConversation';
import { supportApi, type StaffTicket } from '@/services/supportApi';
import {
  CATEGORY_LABELS, EMPTY_FILTERS, STATUS_LABELS, TICKET_CATEGORIES, TICKET_STATUSES, filterTickets, isTicketCategory,
  loadSupportView, saveSupportView, ticketsSummary, whenText,
  type SupportView, type TicketFilters, type TicketStatus,
} from '@/utils/supportTickets';

const isStatus = (value: string | null): value is TicketStatus => TICKET_STATUSES.includes(value as TicketStatus);
const control = 'h-10 w-full rounded-lg border border-input bg-white px-3 text-[15px] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';
const label = 'mb-1 block text-sm font-medium text-muted-foreground';

/**
 * Support desk: the tickets people send from the website, as a list or as a board with one column
 * per status. Staff drag a card to another column, or use its status menu (keyboard friendly).
 * Filters work on both views; the chosen view is remembered per member of staff in this browser.
 */
const AdminSupportTickets: React.FC = () => {
  const { user } = useAuth();
  const uid = user?.uid ?? '';
  const [tickets, setTickets] = useState<StaffTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [moveError, setMoveError] = useState('');
  const [view, setViewState] = useState<SupportView>(() => loadSupportView(uid));
  const [params, setParams] = useSearchParams();
  const [filters, setFilters] = useState<TicketFilters>(() => ({
    ...EMPTY_FILTERS,
    status: isStatus(params.get('status')) ? (params.get('status') as TicketStatus) : 'all',
    category: isTicketCategory(params.get('category')) ? (params.get('category') as TicketFilters['category']) : 'all',
  }));

  useEffect(() => { setViewState(loadSupportView(uid)); }, [uid]);
  const setView = (next: SupportView) => { setViewState(next); saveSupportView(uid, next); };

  const update = (patch: Partial<TicketFilters>) => {
    setFilters((current) => {
      const next = { ...current, ...patch };
      const query: Record<string, string> = {};
      if (next.status !== 'all') query.status = next.status;
      if (next.category !== 'all') query.category = next.category;
      setParams(query, { replace: true });
      return next;
    });
  };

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

  /** Moves a ticket at once and puts it back if the server refuses. */
  const move = async (ref: string, status: TicketStatus) => {
    const before = tickets.find((t) => t.ref === ref);
    if (!before || before.status === status) return;
    setMoveError('');
    setTickets((list) => list.map((t) => (t.ref === ref ? { ...t, status } : t)));
    try {
      const { ticket } = await supportApi.setStatus(ref, status);
      setTickets((list) => list.map((t) => (t.ref === ref ? { ...t, status: ticket.status, waitingOn: ticket.waitingOn } : t)));
      window.dispatchEvent(new Event('support-tickets-changed'));
    } catch {
      setTickets((list) => list.map((t) => (t.ref === ref ? before : t)));
      setMoveError(`${ref} was not moved. Refresh the page and try again.`);
    }
  };

  const counts = useMemo(
    () => Object.fromEntries(TICKET_STATUSES.map((s) => [s, tickets.filter((t) => t.status === s).length])) as Record<TicketStatus, number>,
    [tickets],
  );
  const shown = useMemo(() => filterTickets(tickets, filters, { ignoreStatus: view === 'board' }), [tickets, filters, view]);
  const filtered = filters.search.trim() !== '' || filters.category !== 'all' || filters.from !== '' || filters.to !== ''
    || (view === 'list' && filters.status !== 'all');

  return (
    <div className="mx-auto max-w-[1400px] text-foreground sm:p-2">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[1.6rem] font-semibold sm:text-[2rem]">Support</h1>
          <p className="mt-1 max-w-2xl text-muted-foreground">
            Problems and questions people send from the website. Each new ticket is emailed to the super admins. Your reply is emailed to the customer.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="View" className="inline-flex rounded-lg border border-input bg-white p-0.5" data-testid="view-switch">
            {([['list', 'List', List], ['board', 'Board', Columns3]] as const).map(([value, text, Icon]) => (
              <button
                key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 text-sm font-semibold ${view === value ? 'bg-accent text-primary' : 'text-muted-foreground hover:text-foreground'}`}
              >
                <Icon className="h-4 w-4" aria-hidden /> {text}
              </button>
            ))}
          </div>
          <button
            type="button" onClick={load} disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2 text-sm text-muted-foreground hover:text-primary disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden />
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>

      <div className="mt-5 grid gap-3 rounded-lg border border-border bg-white p-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.6fr)_minmax(200px,1fr)_minmax(180px,1fr)_minmax(150px,0.8fr)_minmax(150px,0.8fr)]" data-testid="ticket-filters">
        <div>
          <label htmlFor="support-search" className={label}>Search</label>
          <input
            id="support-search" type="search" value={filters.search} onChange={(e) => update({ search: e.target.value })}
            placeholder="Reference, name, email or words" className={control}
          />
        </div>
        <div>
          <label htmlFor="support-category" className={label}>Category</label>
          <select id="support-category" value={filters.category} onChange={(e) => update({ category: e.target.value as TicketFilters['category'] })} className={control}>
            <option value="all">All categories</option>
            {TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
        </div>
        {view === 'list' ? (
          <div>
            <label htmlFor="support-status" className={label}>Status</label>
            <select id="support-status" value={filters.status} onChange={(e) => update({ status: e.target.value as TicketFilters['status'] })} className={control}>
              <option value="all">All statuses</option>
              <option value="unresolved">Not resolved</option>
              {TICKET_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]} ({counts[s]})</option>)}
            </select>
          </div>
        ) : (
          <div className="hidden lg:block" aria-hidden />
        )}
        <div>
          <label htmlFor="support-from" className={label}>Sent from</label>
          <input id="support-from" type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => update({ from: e.target.value })} className={control} />
        </div>
        <div>
          <label htmlFor="support-to" className={label}>Sent until</label>
          <input id="support-to" type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => update({ to: e.target.value })} className={control} />
        </div>
      </div>

      <div className="mt-3 flex min-h-[28px] flex-wrap items-center gap-x-4 gap-y-1 text-[15px] text-muted-foreground">
        {tickets.length > 0 && <span data-testid="tickets-summary">{ticketsSummary(counts)}</span>}
        {filtered && (
          <>
            <span data-testid="tickets-shown">{shown.length} of {tickets.length} shown</span>
            <button type="button" onClick={() => update({ ...EMPTY_FILTERS })} className="font-semibold text-primary hover:underline">Clear filters</button>
          </>
        )}
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg border border-destructive-line bg-destructive-soft p-3 text-[15px] text-destructive-strong">{error}</p>}
      {moveError && <p role="alert" className="mt-3 rounded-lg border border-destructive-line bg-destructive-soft p-3 text-[15px] text-destructive-strong">{moveError}</p>}

      <div className="mt-3">
        {loading && tickets.length === 0 ? (
          <div className="h-32 animate-pulse rounded-lg bg-sunken" aria-busy="true" aria-label="Loading" />
        ) : tickets.length === 0 && !error ? (
          <div className="rounded-lg border border-dashed border-input p-6 text-center sm:p-10" data-testid="tickets-empty">
            <h2 className="text-lg font-semibold">No tickets yet</h2>
            <p className="mx-auto mt-2 max-w-md text-muted-foreground">
              When someone uses Help or "Report a problem" on the website, their ticket appears here and the super admins get an email.
            </p>
          </div>
        ) : view === 'board' ? (
          <TicketBoard tickets={shown} onMove={move} />
        ) : shown.length === 0 ? (
          <div className="rounded-lg border border-dashed border-input p-6 text-center" data-testid="tickets-empty">
            <p className="text-muted-foreground">No tickets match these filters.</p>
          </div>
        ) : (
          <TicketList tickets={shown} />
        )}
      </div>
    </div>
  );
};

const Meta: React.FC<{ ticket: StaffTicket }> = ({ ticket }) => (
  <span className="mt-0.5 block text-sm text-muted-foreground [overflow-wrap:anywhere]">
    <span className="font-mono">{ticket.ref}</span> · {ticket.name || ticket.email}{ticket.hasAccount ? '' : ' (guest)'} · {whenText(ticket.createdAt)}
  </span>
);

const CategoryTag: React.FC<{ ticket: StaffTicket }> = ({ ticket }) => (
  <span className="whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">{CATEGORY_LABELS[ticket.category] ?? 'Other'}</span>
);

export const TicketList: React.FC<{ tickets: StaffTicket[] }> = ({ tickets }) => (
  <ul className="overflow-hidden rounded-lg border border-border bg-white" data-testid="tickets-list">
    {tickets.map((ticket, i) => (
      <li key={ticket.ref} className={i === 0 ? '' : 'border-t border-border'} data-testid="ticket-row" data-ref={ticket.ref}>
        <Link to={`/admin/support/${ticket.ref}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 hover:bg-background">
          <span className="min-w-0 flex-[1_1_300px]">
            <span className="line-clamp-2 font-semibold [overflow-wrap:anywhere]">{ticket.summary}</span>
            <Meta ticket={ticket} />
          </span>
          <span className="flex flex-wrap items-center gap-2 text-sm">
            <CategoryTag ticket={ticket} />
            {ticket.attachmentCount > 0 && (
              <span className="inline-flex items-center gap-1 text-muted-foreground" title={`${ticket.attachmentCount} attached`}>
                <Paperclip className="h-3.5 w-3.5" aria-hidden />{ticket.attachmentCount}<span className="sr-only"> files</span>
              </span>
            )}
            {ticket.assignee && <span className="text-muted-foreground">{ticket.assignee.name}</span>}
            {ticket.waitingOn === 'staff' && <span className="text-warning">Needs a reply</span>}
            <StatusPill status={ticket.status} />
          </span>
        </Link>
      </li>
    ))}
  </ul>
);

/**
 * One column per status. Cards can be dragged to another column, or moved with their status menu.
 * The board scrolls sideways inside its own box on a phone, never the page.
 */
export const TicketBoard: React.FC<{ tickets: StaffTicket[]; onMove: (ref: string, status: TicketStatus) => void }> = ({ tickets, onMove }) => {
  const [over, setOver] = useState<TicketStatus | null>(null);
  return (
    <div className="relative -mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0" data-testid="tickets-board">
      <div className="flex min-w-max gap-3 lg:grid lg:min-w-0 lg:grid-cols-4">
        {TICKET_STATUSES.map((status) => {
          const column = tickets.filter((t) => t.status === status);
          return (
            <section
              key={status} aria-labelledby={`col-${status}`} data-testid={`board-column-${status}`}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(status); }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
              onDrop={(e) => { e.preventDefault(); setOver(null); const ref = e.dataTransfer.getData(DRAG_TYPE) || e.dataTransfer.getData('text/plain'); if (/^NEM-T-\d+$/.test(ref)) onMove(ref, status); }}
              className={`flex w-[78vw] max-w-[300px] shrink-0 flex-col rounded-lg border bg-muted lg:w-auto lg:max-w-none ${over === status ? 'border-primary' : 'border-border'}`}
            >
              <h2 id={`col-${status}`} className="flex items-center justify-between px-3 py-2.5 text-sm font-semibold">
                {STATUS_LABELS[status]}
                <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-muted-foreground">{column.length}</span>
              </h2>
              <ul className="flex min-h-[120px] flex-col gap-2 px-2 pb-2">
                {column.map((ticket) => <BoardCard key={ticket.ref} ticket={ticket} onMove={onMove} />)}
                {column.length === 0 && <li className="rounded-md border border-dashed border-input p-3 text-center text-sm text-subtle">No tickets</li>}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
};

const DRAG_TYPE = 'application/x-nem-support-ticket';

const BoardCard: React.FC<{ ticket: StaffTicket; onMove: (ref: string, status: TicketStatus) => void }> = ({ ticket, onMove }) => (
  <li
    draggable
    onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, ticket.ref); e.dataTransfer.setData('text/plain', ticket.ref); e.dataTransfer.effectAllowed = 'move'; }}
    className="relative cursor-grab rounded-md border border-border bg-white p-3 shadow-[0_1px_0_rgba(26,26,26,0.04)] active:cursor-grabbing"
    data-testid="board-card" data-ref={ticket.ref}
  >
    <Link to={`/admin/support/${ticket.ref}`} draggable={false} className="block rounded hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
      <span className="line-clamp-3 text-[15px] font-semibold [overflow-wrap:anywhere]">{ticket.summary}</span>
      <Meta ticket={ticket} />
    </Link>
    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
      <CategoryTag ticket={ticket} />
      {ticket.attachmentCount > 0 && (
        <span className="inline-flex items-center gap-1 text-muted-foreground"><Paperclip className="h-3.5 w-3.5" aria-hidden />{ticket.attachmentCount}<span className="sr-only"> files</span></span>
      )}
      {ticket.waitingOn === 'staff' && <span className="text-warning">Needs a reply</span>}
    </div>
    {ticket.assignee && <p className="mt-1 text-sm text-muted-foreground">Assigned to {ticket.assignee.name}</p>}
    <label className="mt-2 block">
      <span className="sr-only">Status of {ticket.ref}</span>
      <select
        value={ticket.status} onChange={(e) => onMove(ticket.ref, e.target.value as TicketStatus)}
        className="h-9 w-full rounded-md border border-input bg-white px-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
        data-testid="card-status"
      >
        {TICKET_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
      </select>
    </label>
  </li>
);

export default AdminSupportTickets;
