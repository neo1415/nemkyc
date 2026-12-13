import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { SubmissionCard as SubmissionCardType } from '../services/userSubmissionsService';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

const submissions: SubmissionCardType[] = [
  // Active claim (legacy status only) - newest
  { id: 'm1', ticketId: 'MC-001', formType: 'Motor Claim', submittedAt: new Date(now - 1 * DAY), status: 'processing', collection: 'motor-claims' },
  // Active claim with a lifecycle block at offer_issued
  {
    id: 'f1', ticketId: 'FC-001', formType: 'Fire Special Perils Claim', submittedAt: new Date(now - 5 * DAY), status: 'approved', collection: 'fire-special-perils-claims',
    claim: { step: 'offer_issued', stage: 'accept', waitingOn: 'customer', notifiedAt: now - DAY, history: [], outstandingDocuments: [], offers: [], decision: null, payment: null },
  },
  // Closed claim - excluded from the header
  {
    id: 'b1', ticketId: 'BC-001', formType: 'Burglary Claim', submittedAt: new Date(now - 20 * DAY), status: 'approved', collection: 'burglary-claims',
    claim: { step: 'closed', stage: 'closed', waitingOn: 'none', notifiedAt: now - 20 * DAY, history: [], outstandingDocuments: [], offers: [], decision: null, payment: null },
  },
  // Declined legacy claim - excluded from the header
  { id: 'a1', ticketId: 'AR-001', formType: 'All Risk Claim', submittedAt: new Date(now - 30 * DAY), status: 'rejected', collection: 'all-risk-claims' },
  // Compliance forms
  { id: 'k1', ticketId: 'KYC-001', formType: 'Individual KYC', submittedAt: new Date(now - 2 * DAY), status: 'approved', collection: 'Individual-kyc-form' },
  { id: 'c1', ticketId: 'CDD-001', formType: 'Agents CDD', submittedAt: new Date(now - 3 * DAY), status: 'pending', collection: 'agentsCDD' },
  { id: 'c2', ticketId: 'CDD-002', formType: 'Corporate CDD', submittedAt: new Date(now - 4 * DAY), status: 'processing', collection: 'corporate-kyc' },
  { id: 'n1', ticketId: 'NFIU-001', formType: 'Individual NFIU', submittedAt: new Date(now - 6 * DAY), status: 'processing', collection: 'individual-nfiu-form' },
];

vi.mock('../services/userSubmissionsService', () => ({
  getUserSubmissions: vi.fn(async () => submissions),
  subscribeToUserSubmissions: vi.fn((_email: string, callback: (items: SubmissionCardType[]) => void) => {
    callback(submissions);
    return () => {};
  }),
}));

vi.mock('firebase/auth', () => ({
  updatePassword: vi.fn(),
  EmailAuthProvider: { credential: vi.fn() },
  reauthenticateWithCredential: vi.fn(),
  getAuth: vi.fn(() => ({})),
  setPersistence: vi.fn().mockResolvedValue(undefined),
  browserSessionPersistence: {},
}));

vi.mock('../firebase/config', () => ({ db: {}, auth: {} }));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'u1', name: 'Ada Lovelace', email: 'ada@example.com', role: 'customer', createdAt: new Date() },
    firebaseUser: null,
  }),
}));

vi.mock('../pages/admin/IdentityListsDashboard', () => ({ default: () => null }));

import UserDashboard from '../pages/dashboard/UserDashboard';

const renderDashboard = () => render(
  <MemoryRouter>
    <UserDashboard />
  </MemoryRouter>,
);

describe('UserDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('greets by first name and says how many claims need the customer', async () => {
    renderDashboard();
    expect(await screen.findByRole('heading', { name: 'Hello, Ada' })).toBeInTheDocument();
    expect(screen.getByText('1 claim needs something from you.')).toBeInTheDocument();
  });

  it('puts the claim waiting on the customer first, with a clear action', async () => {
    renderDashboard();
    const attention = await screen.findByTestId('needs-attention');
    expect(attention).toHaveTextContent('Fire Special Perils claim');
    expect(within(attention).getByRole('link', { name: /Review offer/ })).toHaveAttribute('href', '/submission/fire-special-perils-claims/f1');
  });

  it('lists active claims with NEM, and folds finished claims away', async () => {
    renderDashboard();
    const active = await screen.findByTestId('claims-in-progress');
    expect(within(active).getAllByTestId('claim-row')).toHaveLength(1);
    expect(active).toHaveTextContent('Motor claim');
    const finished = screen.getByTestId('finished-claims');
    expect(finished).toHaveTextContent('Finished claims (2)');
    expect(finished).toHaveTextContent('Burglary claim');
    expect(finished).toHaveTextContent('All Risk claim');
  });

  it('lists KYC, CDD and NFIU forms with plain statuses', async () => {
    renderDashboard();
    const forms = await screen.findByTestId('compliance-forms');
    const rows = within(forms).getAllByTestId('form-row');
    expect(rows).toHaveLength(4);
    expect(forms).toHaveTextContent('Individual KYC');
    expect(forms).toHaveTextContent('Accepted');
    expect(forms).toHaveTextContent('Agents CDD');
    expect(forms).toHaveTextContent('Individual NFIU');
  });

  it('keeps an Account tab with details and password change', async () => {
    renderDashboard();
    fireEvent.click(await screen.findByRole('tab', { name: 'Account' }));
    expect(screen.getByRole('heading', { name: 'Your details' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Change your password' })).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toBeRequired();
    expect(screen.queryByRole('tab', { name: 'Identity collection' })).toBeNull();
  });
});
