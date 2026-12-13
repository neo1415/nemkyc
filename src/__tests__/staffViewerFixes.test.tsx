import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import type { GridColDef } from '@mui/x-data-grid';

const mocks = vi.hoisted(() => ({
  updateDoc: vi.fn(),
  saveSubmissionDecision: vi.fn(),
  sendDecisionEmail: vi.fn(),
  toast: vi.fn(),
  user: { role: 'compliance', email: 'fatima.bello.compliance@example.com' } as { role: string; email: string } | null,
}));

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return { ...actual, doc: vi.fn((_db: unknown, collection: string, id: string) => ({ path: `${collection}/${id}` })), updateDoc: mocks.updateDoc };
});
vi.mock('../firebase/config', () => ({ db: {}, auth: { currentUser: null } }));
vi.mock('../services/emailService', () => ({ sendDecisionEmail: mocks.sendDecisionEmail }));
vi.mock('../services/decisionApi', () => ({ saveSubmissionDecision: mocks.saveSubmissionDecision }));
vi.mock('../hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));

import SubmissionStatusControls, { recordHasEmail } from '../components/admin/SubmissionStatusControls';
import { RecordStatusPill, recordStatus } from '../components/common/StaffTablePage';
import { SubmissionHeader } from '../components/common/SubmissionView';
import { phoneColumns } from '../components/common/staffColumns';
import { lifecycleStatus } from '../lib/claimLifecycle';
import { toSubmissionCard } from '../services/userSubmissionsService';

afterEach(cleanup);

describe('Approve / reject for KYC, CDD and NFIU (shared controls)', () => {
  beforeEach(() => {
    mocks.updateDoc.mockReset().mockResolvedValue(undefined);
    mocks.saveSubmissionDecision.mockReset().mockImplementation(async (_c: string, _i: string, status: string, reason?: string) => {
      const decision = { status, reason: reason ?? null, byUid: 'u1', byName: 'Fatima Bello', byRole: 'compliance', at: '2026-12-13T10:00:00.000Z' };
      return { status, decision, decisionHistory: [decision] };
    });
    mocks.sendDecisionEmail.mockReset().mockResolvedValue(undefined);
    mocks.toast.mockReset();
    mocks.user = { role: 'compliance', email: 'fatima.bello.compliance@example.com' };
  });

  it('lets compliance approve, saves the status, then emails the customer', async () => {
    const onChange = vi.fn();
    render(<SubmissionStatusControls collection="individual-nfiu-form" id="n1" status="pending" hasEmail onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approved' }));
    expect(screen.getByText(/the customer sees “Accepted”/)).toBeInTheDocument();
    expect(screen.getByText(/will get an email/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('approved', expect.objectContaining({ status: 'approved' })));
    // Saved through the server, which records who decided; never straight to Firestore.
    expect(mocks.saveSubmissionDecision).toHaveBeenCalledWith('individual-nfiu-form', 'n1', 'approved', undefined);
    expect(mocks.updateDoc).not.toHaveBeenCalled();
    expect(mocks.sendDecisionEmail).toHaveBeenCalledWith('individual-nfiu-form', 'n1', 'approved');
    expect(mocks.toast).toHaveBeenCalledWith({ title: 'Marked as approved' });
  });

  it('rejecting keeps the saved status when the email fails, and says so', async () => {
    mocks.sendDecisionEmail.mockRejectedValue(new Error('This submission has no email address to write to'));
    const onChange = vi.fn();
    render(<SubmissionStatusControls collection="corporate-kyc-form" id="c1" status="approved" onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Approved' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Rejected' }));
    fireEvent.change(screen.getByLabelText(/Reason for rejecting/), { target: { value: '  The director list is missing a signature.  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('rejected', expect.objectContaining({ status: 'rejected' })));
    expect(mocks.saveSubmissionDecision).toHaveBeenCalledWith('corporate-kyc-form', 'c1', 'rejected', 'The director list is missing a signature.');
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Status saved, but the customer was not emailed', variant: 'destructive' }));
  });

  it('does not report a change when saving fails', async () => {
    mocks.saveSubmissionDecision.mockRejectedValue(new Error('You do not have access to this form type'));
    const onChange = vi.fn();
    render(<SubmissionStatusControls collection="agentsCDD" id="a1" status="pending" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rejected' }));
    fireEvent.change(screen.getByLabelText(/Reason for rejecting/), { target: { value: 'Proof of address is out of date.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The status was not saved' })));
    expect(onChange).not.toHaveBeenCalled();
    expect(mocks.sendDecisionEmail).not.toHaveBeenCalled();
  });

  it('a rejection needs a reason of at least 10 characters before anything is saved', async () => {
    const onChange = vi.fn();
    render(<SubmissionStatusControls collection="agentsCDD" id="a1" status="pending" hasEmail onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rejected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    expect(await screen.findByText(/at least 10 characters/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Reason for rejecting/), { target: { value: 'Too short' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    expect(mocks.saveSubmissionDecision).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('is hidden from roles outside the KYC/CDD area', () => {
    mocks.user = { role: 'claims', email: 'officer@example.com' };
    render(<SubmissionStatusControls collection="agentsCDD" id="a1" status="pending" />);
    expect(screen.queryByRole('group', { name: 'Set status' })).toBeNull();
  });

  it('knows when the decision email has an address to go to', () => {
    expect(recordHasEmail({ submittedBy: 'ada@example.com' })).toBe(true);
    expect(recordHasEmail({ email: 'not an email' })).toBe(false);
    expect(recordHasEmail(null)).toBe(false);
  });
});

describe('claim status shows the lifecycle step, not the old status field', () => {
  it('labels a queried offer as "Accept · Offer queried" even when status says approved', () => {
    expect(lifecycleStatus({ claim: { step: 'offer_queried' } })).toEqual({ label: 'Accept · Offer queried', tone: 'info' });
    expect(recordStatus({ status: 'approved', claim: { step: 'offer_queried' } }).label).toBe('Accept · Offer queried');
    expect(recordStatus({ status: 'approved' })).toEqual({ label: 'Approved', tone: 'success' });
    expect(lifecycleStatus({ claim: { step: 'closed' } })).toEqual({ label: 'Claim closed', tone: 'success' });
    expect(lifecycleStatus({ claim: { step: 'docs_requested' } })?.tone).toBe('warning');
    expect(lifecycleStatus({ claim: null })).toBeNull();
  });

  it('shows the lifecycle label in tables and in the header', () => {
    render(<RecordStatusPill record={{ status: 'approved', claim: { step: 'offer_queried' } }} />);
    expect(screen.getByText('Accept · Offer queried')).toBeInTheDocument();
    cleanup();
    render(
      <MemoryRouter>
        <SubmissionHeader title="Motor claim" status="approved" claim={{ step: 'offer_queried' }} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Accept · Offer queried')).toBeInTheDocument();
    expect(screen.queryByText('Approved')).toBeNull();
  });
});

describe('staff tables on a phone', () => {
  const col = (field: string, extra: Partial<GridColDef> = {}): GridColDef => ({ field, headerName: field, width: 200, ...extra });

  it('puts ticket, name and date first, then status and actions', () => {
    const cols = [col('actions', { type: 'actions' }), col('status'), col('createdAt'), col('policyNumber'), col('nameOfInsured'), col('ticketId')];
    expect(phoneColumns(cols).map((c) => c.field)).toEqual(['ticketId', 'nameOfInsured', 'createdAt', 'status', 'actions', 'policyNumber']);
    expect(phoneColumns(cols)[0].width).toBe(130);
  });

  it('adds a Ticket column when the table has none', () => {
    const cols = phoneColumns([col('actions', { type: 'actions' }), col('companyName'), col('timestamp')]);
    expect(cols.map((c) => c.field)).toEqual(['ticketId', 'companyName', 'timestamp', 'actions']);
    expect(cols[0].headerName).toBe('Ticket');
  });
});

describe('customer dashboard dates', () => {
  it('reads the day-first dates older submissions stored', () => {
    const ymd = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];
    expect(ymd(toSubmissionCard('motor-claims', 'a', { submittedAt: '10/12/2026' }).submittedAt)).toEqual([2026, 12, 10]);
    expect(ymd(toSubmissionCard('motor-claims', 'b', { createdAt: '25/09/2026' }).submittedAt)).toEqual([2026, 9, 25]);
    expect(ymd(toSubmissionCard('motor-claims', 'c', { timestamp: Timestamp.fromDate(new Date(2026, 11, 3, 12)) }).submittedAt)).toEqual([2026, 12, 3]);
    expect(ymd(toSubmissionCard('motor-claims', 'd', { submittedAt: '2026-12-04T10:00:00.000Z' }).submittedAt)).toEqual([2026, 12, 4]);
  });
});

describe('customer opening a submission they cannot read', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('says "not found" when the server has no such submission, "different account" only on a real refusal', async () => {
    const { whyUnreadable } = await import('../services/secureDocumentService');
    const fetchMock = vi.fn().mockResolvedValueOnce({ status: 404 }).mockResolvedValueOnce({ status: 403 }).mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    expect(await whyUnreadable('motor-claims', 'doesnotexist123')).toBe('missing');
    expect(await whyUnreadable('motor-claims', 'someoneelses')).toBe('denied');
    expect(await whyUnreadable('motor-claims', 'x')).toBe('denied');
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/forms\/motor-claims\/doesnotexist123$/);
  });
});
