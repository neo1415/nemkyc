import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { STEPS, type ClaimBlock } from '@/lib/claimLifecycle';

vi.mock('@/firebase/config', () => ({ db: {}, auth: { currentUser: null }, storage: {} }));

const api = vi.hoisted(() => ({
  fields: vi.fn(),
  create: vi.fn(),
  markSeen: vi.fn(),
  cancel: vi.fn(),
  remind: vi.fn(),
  downloadFile: vi.fn(),
  downloadPrevious: vi.fn(),
  mine: vi.fn(),
  open: vi.fn(),
  upload: vi.fn(),
  answer: vi.fn(),
}));

vi.mock('@/services/infoRequestsApi', () => {
  class InfoRequestError extends Error {
    constructor(message: string, readonly status: number, readonly reason?: string, readonly errors: { key: string | null; message: string }[] = []) {
      super(message);
    }
  }
  return { infoRequestsApi: api, InfoRequestError };
});

import RequestInfoDialog from '@/components/admin/infoRequests/RequestInfoDialog';
import InfoRequestsSection from '@/components/admin/infoRequests/InfoRequestsSection';
import InfoRequestResponse, { buildAnswers, checkAnswers } from '@/pages/public/InfoRequestResponse';
import ClaimStatusPanel, { nextStaffSteps } from '@/components/admin/ClaimStatusPanel';
import { RecordStatusPill, infoRequestBadge } from '@/components/common/StaffTablePage';
import { InfoRequestError } from '@/services/infoRequestsApi';

const DAY = 24 * 60 * 60 * 1000;

const fieldsResponse = (requests: unknown[] = []) => ({
  formTitle: 'Individual KYC',
  fields: [
    { key: 'dateOfBirth', label: 'Date of birth', type: 'date', section: 'Personal details', answered: true },
    { key: 'occupation', label: 'Occupation', type: 'text', section: 'Personal details', answered: true },
    { key: 'identification', label: 'Means of identification', type: 'file', section: 'Documents', answered: false },
  ],
  customTypes: [
    { value: 'text', label: 'Short answer' },
    { value: 'file', label: 'File upload' },
  ],
  recipientEmail: 'customer@example.test',
  expiryDays: 14,
  requests,
});

const answeredRequest = {
  id: 'req-1',
  state: 'answered',
  formTitle: 'Individual KYC',
  reference: 'IKYC-1',
  recipientEmail: 'customer@example.test',
  message: 'Please check your date of birth.',
  items: [{ key: 'dateOfBirth', label: 'Date of birth', kind: 'field', type: 'date', required: true, section: 'Personal details' }],
  createdAt: Date.UTC(2026, 10, 2, 9),
  createdBy: { uid: 'staff-1', name: 'Ada Compliance' },
  expiresAt: Date.UTC(2026, 10, 16, 9),
  emailSent: true,
  reminders: [],
  answeredAt: Date.UTC(2026, 10, 3, 9),
  answers: [{ key: 'dateOfBirth', label: 'Date of birth', kind: 'field', type: 'date', before: '1990-01-01', after: '1991-02-03', changed: true, files: [] }],
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
};

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.markSeen.mockResolvedValue({});
});

describe('RequestInfoDialog', () => {
  it('needs something to ask for and a message before it sends', async () => {
    api.fields.mockResolvedValue(fieldsResponse());
    render(<RequestInfoDialog open onClose={vi.fn()} collection="Individual-kyc-form" id="rec-1" onSent={vi.fn()} />);

    expect(await screen.findByText('customer@example.test')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Tick at least one question');

    fireEvent.click(screen.getByRole('checkbox', { name: /Date of birth/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('message to the customer of at least 10 characters');
    expect(api.create).not.toHaveBeenCalled();
  });

  it('sends the ticked questions, its own questions and the message', async () => {
    api.fields.mockResolvedValue(fieldsResponse());
    api.create.mockResolvedValue({ request: answeredRequest, requests: [answeredRequest], emailSent: true });
    const onSent = vi.fn();
    const onClose = vi.fn();
    render(<RequestInfoDialog open onClose={onClose} collection="Individual-kyc-form" id="rec-1" onSent={onSent} />);

    await screen.findByText('customer@example.test');
    fireEvent.click(screen.getByRole('checkbox', { name: /Means of identification/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Date of birth/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'Recent utility bill' } });
    fireEvent.change(screen.getByTestId('request-message'), { target: { value: 'Please correct your date of birth and send a bill.' } });
    expect(screen.getByText('3 things will be asked for')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));

    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    // Form questions keep the form's order, whatever order they were ticked in.
    expect(api.create).toHaveBeenCalledWith('Individual-kyc-form', 'rec-1', {
      fields: ['dateOfBirth', 'identification'],
      custom: [{ label: 'Recent utility bill', type: 'text', required: true }],
      message: 'Please correct your date of birth and send a bill.',
    });
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();
  });

  it('cannot send when the submission has no email address', async () => {
    api.fields.mockResolvedValue({ ...fieldsResponse(), recipientEmail: null });
    render(<RequestInfoDialog open onClose={vi.fn()} collection="motor-claims" id="c-1" onSent={vi.fn()} />);
    expect(await screen.findByText(/no email address/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
  });
});

describe('InfoRequestsSection', () => {
  it('shows each request with its state, who asked, and the value each answer replaced', async () => {
    api.fields.mockResolvedValue(fieldsResponse([answeredRequest]));
    render(<InfoRequestsSection collection="Individual-kyc-form" id="rec-1" record={{ infoRequest: { status: 'answered', seenAt: null } }} />);

    const row = await screen.findByTestId('info-request-answer');
    expect(screen.getByText('Answered')).toBeInTheDocument();
    expect(screen.getByText(/Ada Compliance/)).toBeInTheDocument();
    expect(screen.getByText('Please check your date of birth.')).toBeInTheDocument();
    expect(within(row).getByText(/01\/01\/1990|1 Jan(uary)? 1990|1990-01-01/)).toBeInTheDocument();
    expect(within(row).getByText(/03\/02\/1991|3 Feb(ruary)? 1991|1991-02-03/)).toBeInTheDocument();
    // Opening the viewer clears the "information received" badge in the table.
    await waitFor(() => expect(api.markSeen).toHaveBeenCalledWith('Individual-kyc-form', 'rec-1'));
  });

  it('cancels an open request after confirming', async () => {
    const waiting = { ...answeredRequest, state: 'waiting', answeredAt: null, answers: [] };
    api.fields.mockResolvedValue(fieldsResponse([waiting]));
    api.cancel.mockResolvedValue({ request: { ...waiting, state: 'cancelled' }, requests: [{ ...waiting, state: 'cancelled' }] });
    const onChanged = vi.fn();
    render(<InfoRequestsSection collection="Individual-kyc-form" id="rec-1" onChanged={onChanged} />);

    expect(await screen.findByText('Waiting for customer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel request' }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('req-1', undefined));
  });
});

describe('InfoRequestResponse', () => {
  const textField = { key: 'occupation', label: 'Occupation', type: 'text', required: true, validation: { maxLength: 20 } };
  const publicRequest = {
    formTitle: 'Individual KYC',
    reference: 'IKYC-1',
    message: 'Please check your occupation and add a bill.',
    expiresAt: Date.now() + 14 * DAY,
    state: 'waiting',
    items: [
      { key: 'occupation', label: 'Occupation', kind: 'field', type: 'text', required: true, field: textField, current: 'Teacher' },
      { key: 'custom_1', label: 'Utility bill', kind: 'custom', type: 'file', required: true, field: { key: 'custom_1', label: 'Utility bill', type: 'file', required: true }, current: null },
    ],
  };
  const renderAt = (path: string) => render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/respond/:token" element={<InfoRequestResponse />} />
      </Routes>
    </MemoryRouter>,
  );

  it('works out the answers to send and the problems to show', () => {
    const items = publicRequest.items as never;
    expect(checkAnswers(items, { occupation: '' }, { custom_1: { current: [], uploaded: [] } })).toEqual({
      occupation: expect.any(String),
      custom_1: 'Add utility bill',
    });
    expect(checkAnswers(items, { occupation: 'Engineer' }, { custom_1: { current: [], uploaded: [{ fileId: 'f1', name: 'bill.pdf', size: 1, type: 'application/pdf' }] } })).toEqual({});
    expect(buildAnswers(items, { occupation: 'Engineer' }, { custom_1: { current: [], uploaded: [{ fileId: 'f1', name: 'bill.pdf', size: 1, type: 'application/pdf' }] } }))
      .toEqual({ occupation: 'Engineer', custom_1: { files: ['f1'] } });
    // A file question left alone keeps the current file.
    expect(buildAnswers(items, { occupation: 'Engineer' }, { custom_1: { current: ['old.pdf'], uploaded: [] } }).custom_1).toBeNull();
  });

  it('shows only the asked-for questions, with the current answer filled in, and sends them once', async () => {
    api.open.mockResolvedValue(publicRequest);
    api.upload.mockResolvedValue({ fileId: 'f1', name: 'bill.pdf', size: 10, type: 'application/pdf' });
    api.answer.mockResolvedValue({ ok: true });
    const token = 'a'.repeat(43);
    renderAt(`/respond/${token}`);

    expect(await screen.findByText('Please check your occupation and add a bill.')).toBeInTheDocument();
    const occupation = screen.getByLabelText(/Occupation/) as HTMLInputElement;
    expect(occupation.value).toBe('Teacher');
    fireEvent.change(occupation, { target: { value: 'Engineer' } });

    fireEvent.click(screen.getByRole('button', { name: 'Send to NEM Insurance' }));
    expect(await screen.findByText('Check the answer marked below.')).toBeInTheDocument();
    expect(screen.getByText('Add utility bill')).toBeInTheDocument();
    expect(api.answer).not.toHaveBeenCalled();

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['%PDF-1.4'], 'bill.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(api.upload).toHaveBeenCalledWith({ token }, 'custom_1', expect.any(File)));
    expect((await screen.findAllByText('bill.pdf')).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Send to NEM Insurance' }));
    await waitFor(() => expect(api.answer).toHaveBeenCalledWith({ token }, { occupation: 'Engineer', custom_1: { files: ['f1'] } }));
    expect(await screen.findByText('Thank you. We have your answers.')).toBeInTheDocument();
  });

  it('says plainly when a link was already used or has expired', async () => {
    api.open.mockRejectedValueOnce(new InfoRequestError('Used', 410, 'used'));
    const { unmount } = renderAt(`/respond/${'b'.repeat(43)}`);
    expect(await screen.findByText('You have already sent this')).toBeInTheDocument();
    unmount();

    api.open.mockRejectedValueOnce(new InfoRequestError('Expired', 410, 'expired'));
    renderAt(`/respond/${'c'.repeat(43)}`);
    expect(await screen.findByText('This link has expired')).toBeInTheDocument();
  });
});

describe('ClaimStatusPanel', () => {
  const claim = (overrides: Partial<ClaimBlock> = {}): ClaimBlock => ({
    stage: 'review',
    step: 'assessed',
    waitingOn: 'nem',
    notifiedAt: Date.now() - 3 * DAY,
    targetDate: Date.now() + 57 * DAY,
    history: [
      { step: 'registered', at: Date.now() - 3 * DAY, byUid: null, byName: 'System', note: '' },
      { step: 'assessed', at: Date.now() - DAY, byUid: 's1', byName: 'Bola Claims', note: 'Loss adjuster report in.' },
    ],
    outstandingDocuments: [],
    offers: [],
    decision: null,
    payment: null,
    ...overrides,
  } as ClaimBlock);

  it('shows where the claim is, the steps it can move to, and every change with who made it', () => {
    const onChange = vi.fn();
    render(<ClaimStatusPanel claim={claim()} onChangeStatus={onChange} />);

    expect(screen.getByTestId('claim-current-step')).toHaveTextContent('Loss and quantum assessed');
    const next = within(screen.getByTestId('claim-next-steps')).getAllByRole('button').map((b) => b.textContent);
    expect(next).toEqual(nextStaffSteps('assessed').map((s) => STEPS[s].label));
    const history = within(screen.getByTestId('claim-status-history')).getAllByRole('listitem');
    expect(history[0]).toHaveTextContent('Bola Claims');
    expect(history[0]).toHaveTextContent('Loss adjuster report in.');

    fireEvent.click(within(screen.getByTestId('claim-next-steps')).getByRole('button', { name: /declined/i }));
    expect(onChange).toHaveBeenCalledWith('declined');
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    expect(onChange).toHaveBeenLastCalledWith();
  });

  it('shows the decline reason and offers no change once a claim is declined', () => {
    render(<ClaimStatusPanel
      claim={claim({
        stage: 'declined',
        step: 'declined',
        waitingOn: 'none',
        decision: { outcome: 'decline', reason: 'Not covered by the policy', at: Date.now(), byUid: 's1', byName: 'Bola Claims' },
        history: [{ step: 'declined', at: Date.now(), byUid: 's1', byName: 'Bola Claims', note: '' }],
      } as Partial<ClaimBlock>)}
      onChangeStatus={vi.fn()}
    />);
    expect(screen.getByText('Not covered by the policy')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change status' })).toBeNull();
    expect(screen.getByText(/cannot move any further/)).toBeInTheDocument();
  });
});

describe('table badge', () => {
  it('marks records waiting on the customer, and answers staff have not seen yet', () => {
    expect(infoRequestBadge({ status: 'waiting' })).toEqual({ label: 'Waiting for customer', tone: 'warning' });
    expect(infoRequestBadge({ status: 'answered', seenAt: null })).toEqual({ label: 'Information received', tone: 'info' });
    expect(infoRequestBadge({ status: 'answered', seenAt: 123 })).toBeNull();
    expect(infoRequestBadge({ status: 'cancelled' })).toBeNull();
    expect(infoRequestBadge(undefined)).toBeNull();

    render(<RecordStatusPill record={{ status: 'pending', infoRequest: { status: 'waiting' } }} />);
    expect(screen.getByText('Waiting for customer')).toBeInTheDocument();
  });
});
