import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { parseEngineForms, publishReach } from '@/config/formEngineForms';
import { REACH_COPY } from '../publishReachCopy';

const importDocument = vi.fn();
vi.mock('@/services/formCmsApi', () => ({ formCmsApi: { importDocument: (...a: unknown[]) => importDocument(...a) } }));

import ImportDocumentDialog, { importFileProblem } from '../ImportDocumentDialog';

const file = (name: string, size = 1000) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });

describe('Form CMS: start a form from a document', () => {
  it('checks the picked file before sending it', () => {
    expect(importFileProblem(null)).toBe('Choose a file.');
    expect(importFileProblem(file('form.exe'))).toMatch(/PDF, Word/);
    expect(importFileProblem(file('form.doc'))).toMatch(/PDF, Word/);
    expect(importFileProblem(file('big.pdf', 10 * 1024 * 1024 + 1))).toMatch(/larger than 10 MB/);
    for (const ok of ['a.pdf', 'b.DOCX', 'c.jpg', 'd.jpeg', 'e.png']) expect(importFileProblem(file(ok))).toBeNull();
  });

  it('a form made in the CMS has its own page, so publishing reaches customers', () => {
    const all = parseEngineForms(undefined);
    expect(publishReach('motor-accident-claim-form-1a2b3c', all, true)).toBe('standalone');
    expect(publishReach('motor-accident-claim-form-1a2b3c', all)).toBe('not-on-engine');
    // A legacy engine form never becomes stand-alone.
    expect(publishReach('smart-students-protection-claim', all, true)).toBe('live');
    expect(REACH_COPY.standalone.publishLabel).toBe('Publish now');
    expect(REACH_COPY.standalone.published(1)).toMatch(/page is live/);
  });

  it('sends the file with the chosen area and opens the new draft', async () => {
    importDocument.mockResolvedValueOnce({ formId: 'motor-claim-abc123', revision: 1 });
    const onImported = vi.fn();
    const { container } = render(<ImportDocumentDialog onClose={() => {}} onImported={onImported} />);
    const picked = file('motor.pdf');
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [picked] } });
    fireEvent.change(screen.getByLabelText('Form area'), { target: { value: 'kyc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read document' }));
    await waitFor(() => expect(onImported).toHaveBeenCalledWith('motor-claim-abc123'));
    expect(importDocument).toHaveBeenCalledWith(picked, 'kyc');
  });

  it('shows the server’s reason when a document can’t be read', async () => {
    importDocument.mockRejectedValueOnce(new Error('This PDF looks scanned (it has no text to copy).'));
    const { container } = render(<ImportDocumentDialog onClose={() => {}} onImported={() => {}} />);
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file('scan.pdf')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Read document' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This PDF looks scanned');
    expect(screen.getByRole('button', { name: 'Read document' })).toBeEnabled();
  });
});
