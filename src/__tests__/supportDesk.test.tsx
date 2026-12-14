import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffTicket } from '@/services/supportApi';

const authState = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: authState.user }) }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: authState.user }) }));

const api = vi.hoisted(() => ({
  list: vi.fn(),
  setStatus: vi.fn(),
  report: vi.fn(),
  summary: vi.fn(),
}));
vi.mock('@/services/supportApi', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/services/supportApi')>();
  return { ...real, supportApi: { ...real.supportApi, ...api } };
});

import AdminSupportTickets, { TicketBoard } from '@/pages/admin/AdminSupportTickets';
import HelpButton from '@/components/support/HelpButton';
import AdminSidebar from '@/components/layout/AdminSidebar';

const ticket = (ref: string, status: StaffTicket['status'], category: StaffTicket['category'], extra: Partial<StaffTicket> = {}): StaffTicket => ({
  ref, status, category, summary: `Problem ${ref}`, page: '', createdAt: '2026-12-10T09:00:00.000Z', updatedAt: null,
  email: 'ada@example.com', name: 'Ada Okafor', hasAccount: false, waitingOn: 'staff', assignee: null, attachmentCount: 0, description: '',
  ...extra,
});

const TICKETS = [
  ticket('NEM-T-1001', 'open', 'technical', { attachmentCount: 2 }),
  ticket('NEM-T-1002', 'in_progress', 'account', { name: 'Kemi Bankole', email: 'kemi@example.com', assignee: { uid: 's1', name: 'Tunde' } }),
  ticket('NEM-T-1003', 'waiting', 'inquiry'),
  ticket('NEM-T-1004', 'resolved', 'technical'),
];

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  authState.user = { uid: 'staff-1', email: 'admin@nem-insurance.com', name: 'Ifeoma', role: 'admin' };
  api.list.mockResolvedValue({ tickets: TICKETS, counts: { open: 1, in_progress: 1, waiting: 1, resolved: 1 } });
  api.summary.mockResolvedValue({ counts: { open: 1, in_progress: 1, waiting: 1, resolved: 1 }, unresolved: 3 });
});

const renderDesk = () => render(<MemoryRouter initialEntries={['/admin/support']}><AdminSupportTickets /></MemoryRouter>);

describe('support desk: list and board', () => {
  it('lists every ticket and filters by category and search', async () => {
    renderDesk();
    expect(await screen.findAllByTestId('ticket-row')).toHaveLength(4);
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'technical' } });
    expect(screen.getAllByTestId('ticket-row').map((r) => r.dataset.ref)).toEqual(['NEM-T-1001', 'NEM-T-1004']);
    expect(screen.getByTestId('tickets-shown')).toHaveTextContent('2 of 4 shown');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'kemi' } });
    expect(screen.getByTestId('tickets-empty')).toHaveTextContent('No tickets match these filters.');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getAllByTestId('ticket-row')).toHaveLength(4);
  });

  it('remembers the board per member of staff', async () => {
    const { unmount } = renderDesk();
    await screen.findAllByTestId('ticket-row');
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    expect(screen.getByTestId('tickets-board')).toBeInTheDocument();
    expect(screen.queryByLabelText('Status')).toBeNull();
    unmount();
    renderDesk();
    expect(await screen.findByTestId('tickets-board')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Board' })).toHaveAttribute('aria-pressed', 'true');
    authState.user = { uid: 'staff-2', role: 'admin' };
    unmount();
  });

  it('moves a card with its status menu, and puts it back if the server refuses', async () => {
    window.localStorage.setItem('nem.support.view.staff-1', 'board');
    api.setStatus.mockResolvedValueOnce({ ticket: { ...TICKETS[0], status: 'waiting', waitingOn: 'customer' } });
    renderDesk();
    const board = await screen.findByTestId('tickets-board');
    const column = (status: string) => within(within(board).getByTestId(`board-column-${status}`));
    expect(column('open').getAllByTestId('board-card')).toHaveLength(1);
    fireEvent.change(column('open').getByLabelText('Status of NEM-T-1001'), { target: { value: 'waiting' } });
    expect(api.setStatus).toHaveBeenCalledWith('NEM-T-1001', 'waiting');
    await waitFor(() => expect(column('waiting').getAllByTestId('board-card').map((c) => c.dataset.ref)).toEqual(['NEM-T-1001', 'NEM-T-1003']));
    expect(column('open').queryAllByTestId('board-card')).toHaveLength(0);

    api.setStatus.mockRejectedValueOnce(new Error('nope'));
    fireEvent.change(column('waiting').getByLabelText('Status of NEM-T-1003'), { target: { value: 'resolved' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('NEM-T-1003 was not moved');
    expect(column('waiting').getAllByTestId('board-card').map((c) => c.dataset.ref)).toContain('NEM-T-1003');
  });

  it('moves a card dropped on another column', () => {
    const onMove = vi.fn();
    render(<MemoryRouter><TicketBoard tickets={TICKETS} onMove={onMove} /></MemoryRouter>);
    const store: Record<string, string> = {};
    const dataTransfer = { setData: (k: string, v: string) => { store[k] = v; }, getData: (k: string) => store[k], effectAllowed: '', dropEffect: '' };
    const card = screen.getAllByTestId('board-card').find((c) => c.dataset.ref === 'NEM-T-1002')!;
    const fire = (el: Element, type: 'dragStart' | 'dragOver' | 'drop') => {
      const event = createEvent[type](el);
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      fireEvent(el, event);
    };
    fire(card, 'dragStart');
    fire(screen.getByTestId('board-column-resolved'), 'dragOver');
    fire(screen.getByTestId('board-column-resolved'), 'drop');
    expect(onMove).toHaveBeenCalledWith('NEM-T-1002', 'resolved');
  });
});

describe('Help button', () => {
  it('opens the support form with the category choices and the page filled in', async () => {
    authState.user = null;
    render(<MemoryRouter initialEntries={['/claims/motor']}><HelpButton /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Support' }));
    const dialog = await screen.findByTestId('help-dialog');
    expect(within(dialog).getByRole('heading', { name: 'Get help' })).toBeInTheDocument();
    await within(dialog).findByTestId('support-form');
    expect(within(dialog).getByLabelText(/Account \/ sign-in/)).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue('/claims/motor')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('open-support-desk')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Send to support' }));
    expect(await within(dialog).findByText('Choose what your message is about.')).toBeInTheDocument();
    expect(api.report).not.toHaveBeenCalled();
  });

  it('sends the report with the category and the screenshots, then shows the reference', async () => {
    authState.user = null;
    api.report.mockResolvedValue({ ref: 'NEM-T-1042' });
    render(<MemoryRouter initialEntries={['/dashboard']}><HelpButton variant="inline" category="technical" /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: /Get help/ }));
    const dialog = await screen.findByTestId('help-dialog');
    await within(dialog).findByTestId('support-form');
    expect(within(dialog).getByLabelText(/Technical problem/)).toBeChecked();
    fireEvent.change(within(dialog).getByTestId('report-description'), { target: { value: 'The Submit button does nothing on step 4.' } });
    fireEvent.change(within(dialog).getByTestId('report-email'), { target: { value: 'guest@example.com' } });
    const shot = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'step-4.png', { type: 'image/png' });
    await act(async () => { fireEvent.change(within(dialog).getByTestId('attachment-input'), { target: { files: [shot] } }); });
    expect(within(dialog).getByText('step-4.png')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send to support' }));
    expect(await within(dialog).findByTestId('ticket-ref')).toHaveTextContent('NEM-T-1042');
    expect(api.report).toHaveBeenCalledWith(expect.objectContaining({
      category: 'technical', email: 'guest@example.com', page: '/dashboard', files: [shot],
    }));
  });

  it('floats in the bottom-right corner, clear of the phone Back/Next bar', async () => {
    authState.user = null;
    render(<MemoryRouter initialEntries={['/kyc/individual']}><HelpButton variant="floating" /></MemoryRouter>);
    const button = screen.getByRole('button', { name: 'Help' });
    expect(button.className).toMatch(/\bfixed\b/);
    expect(button.className).toMatch(/\bright-4\b/);
    expect(button.className).toMatch(/sm:bottom-6/);
    fireEvent.click(button);
    const dialog = await screen.findByTestId('help-dialog');
    await within(dialog).findByTestId('support-form');
    expect(within(dialog).getByDisplayValue('/kyc/individual')).toBeInTheDocument();
  });

  it('gives staff who run the desk a way to it', async () => {
    render(<MemoryRouter initialEntries={['/admin']}><HelpButton variant="staff" /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    expect(await screen.findByTestId('open-support-desk')).toHaveAttribute('href', '/admin/support');
  });
});

describe('admin sidebar', () => {
  it('shows how many support tickets are not resolved', async () => {
    render(<MemoryRouter><AdminSidebar open onClose={() => {}} /></MemoryRouter>);
    expect(await screen.findByTestId('support-badge')).toHaveTextContent('3 open tickets');
  });

  it('does not ask for the count when the role cannot open support', () => {
    authState.user = { uid: 'c1', role: 'claims' };
    render(<MemoryRouter><AdminSidebar open onClose={() => {}} /></MemoryRouter>);
    expect(api.summary).not.toHaveBeenCalled();
    expect(screen.queryByText('Support')).toBeNull();
  });
});
