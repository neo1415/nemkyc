import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { FormSchema } from '@/formEngine';

const api = {
  submission: vi.fn(),
  revisionSchema: vi.fn(),
  setSubmissionStatus: vi.fn(),
};
const downloadDynamicPDF = vi.fn();
let role = 'claims';
const users: Record<string, object> = {};
const userFor = (r: string) => (users[r] ??= { uid: 'u1', email: 'staff@example.com', role: r });

vi.mock('@/firebase/config', () => ({ db: {}, auth: { currentUser: null } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: userFor(role) }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/services/formCmsApi', () => ({
  FormCmsError: class FormCmsError extends Error { constructor(m: string, readonly status: number) { super(m); } },
  formCmsApi: {
    submission: (...a: unknown[]) => api.submission(...a),
    revisionSchema: (...a: unknown[]) => api.revisionSchema(...a),
    setSubmissionStatus: (...a: unknown[]) => api.setSubmissionStatus(...a),
  },
}));
vi.mock('@/services/dynamicPdfService', () => ({ downloadDynamicPDF: (...a: unknown[]) => downloadDynamicPDF(...a) }));
vi.mock('@/services/secureDocumentService', () => ({ downloadSubmissionDocument: vi.fn() }));
vi.mock('@/services/infoRequestsApi', () => ({
  InfoRequestError: class InfoRequestError extends Error {},
  infoRequestsApi: { fields: vi.fn(() => new Promise(() => {})), markSeen: vi.fn(() => Promise.resolve({})) },
}));

import CmsSubmissionViewer from '../CmsSubmissionViewer';

const schema: FormSchema = {
  id: 'motor-claim-1a2b3c', title: 'Motor claim', category: 'claims', audience: 'any', route: '/forms/motor-claim-1a2b3c',
  collection: 'cms-claim-submissions', authRequired: false,
  postSubmit: { emailToCustomer: false, emailToAdmins: false, pdfGenerated: true },
  sections: [{ id: 's1', title: 'About you', fields: [
    { key: 'fullName', label: 'Full name', type: 'text', required: true },
    { key: 'email', label: 'Email', type: 'email', required: true },
    { key: 'photo', label: 'Photo of the damage', type: 'file', required: false },
  ] }],
};
const record = {
  id: 'r1', formId: schema.id, formTitle: 'Motor claim', cmsRevision: 2, ticketId: 'FRM-11112222', status: 'pending',
  email: 'ada@example.com', submittedBy: null,
  answers: { fullName: 'Ada Obi', email: 'ada@example.com', photo: { name: 'car.jpg', url: 'gs://b/cms-forms/x/car.jpg' } },
};

const show = (mode: 'staff' | 'customer', collection = 'cms-claim-submissions') => render(
  <MemoryRouter initialEntries={[`/x/${collection}/r1`]}>
    <Routes><Route path="/x/:collection/:id" element={<CmsSubmissionViewer mode={mode} />} /></Routes>
  </MemoryRouter>,
);

describe('Form CMS record viewer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    role = 'claims';
    api.submission.mockResolvedValue(record);
    api.revisionSchema.mockResolvedValue({ formId: schema.id, revision: 2, schema });
  });

  it('shows the answers against the revision the customer answered', async () => {
    show('staff');
    expect(await screen.findByText('Ada Obi')).toBeInTheDocument();
    expect(api.submission).toHaveBeenCalledWith('cms-claim-submissions', 'r1');
    expect(api.revisionSchema).toHaveBeenCalledWith(schema.id, 2);
    expect(screen.getByTestId('ticket-id-value')).toHaveTextContent('FRM-11112222');
    // Once as the answer, once in the documents list with its download.
    expect(screen.getAllByText('car.jpg')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
  });

  it('moves a claim through the claim steps, not approve or reject', async () => {
    show('staff');
    expect(await screen.findByTestId('claim-status-panel')).toBeInTheDocument();
    expect(screen.getByTestId('claim-current-step')).toHaveTextContent('Claim registered');
    expect(screen.queryByRole('button', { name: 'Approved' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    expect(await screen.findByRole('dialog', { name: 'Change claim status' })).toBeInTheDocument();
    expect(api.setSubmissionStatus).not.toHaveBeenCalled();
  });

  it('lets compliance decide a CMS KYC form; the server saves it and emails the customer', async () => {
    role = 'compliance';
    api.setSubmissionStatus.mockResolvedValue({ success: true, emailSent: true });
    show('staff', 'cms-compliance-submissions');
    fireEvent.click(await screen.findByRole('button', { name: 'Approved' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    await waitFor(() => expect(api.setSubmissionStatus).toHaveBeenCalledWith('cms-compliance-submissions', 'r1', 'approved', undefined));
    await waitFor(() => expect(screen.getByTestId('submission-status')).toHaveTextContent('approved'));
  });

  it('needs a reason to reject and sends it to the server', async () => {
    role = 'compliance';
    api.setSubmissionStatus.mockResolvedValue({ success: true, emailSent: true });
    show('staff', 'cms-compliance-submissions');
    fireEvent.click(await screen.findByRole('button', { name: 'Rejected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    expect(api.setSubmissionStatus).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Reason for rejecting/), { target: { value: 'The photos do not show the damaged car.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));
    await waitFor(() => expect(api.setSubmissionStatus).toHaveBeenCalledWith('cms-compliance-submissions', 'r1', 'rejected', 'The photos do not show the damaged car.'));
  });

  it('prints the PDF from the schema', async () => {
    show('staff');
    fireEvent.click(await screen.findByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(downloadDynamicPDF).toHaveBeenCalled());
    const [data, fileName, blueprint] = downloadDynamicPDF.mock.calls[0];
    expect(fileName).toBe('Motor-claim-FRM-11112222.pdf');
    expect(data).toMatchObject({ ticketId: 'FRM-11112222', collection: 'cms-claim-submissions', id: 'r1' });
    expect(blueprint.sections[0].fields.map((f: { label: string }) => f.label)).toEqual(['Full name', 'Email', 'Photo of the damage']);
  });

  it('gives the customer no status buttons', async () => {
    role = 'default';
    show('customer');
    expect(await screen.findByText('Ada Obi')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approved' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change status' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    // A claim shows the customer its progress and history.
    expect(screen.getByTestId('claim-tracker')).toBeInTheDocument();
  });

  it('says so when the account may not open the record', async () => {
    const { FormCmsError } = await import('@/services/formCmsApi');
    api.submission.mockRejectedValue(new (FormCmsError as unknown as new (m: string, s: number) => Error)('no', 403));
    show('staff');
    expect(await screen.findByText('You don’t have access to this submission')).toBeInTheDocument();
  });
});
