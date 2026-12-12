/**
 * A refusal from our own service (a rate limit, the daily document cap of audit S-23, an outage)
 * reaches the upload section as an UNKNOWN_ERROR or API_* code with retryable: false. That is not
 * the customer's document being rejected: the file is kept and the customer may continue, the
 * same as any other problem on our side. Only codes that judge the document block.
 */
import React from 'react';
import { render, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DocumentUploadSection } from '../../components/gemini/DocumentUploadSection';
import { documentProcessor } from '../../services/geminiDocumentProcessor';
import type { ProcessingResult } from '../../types/geminiDocumentVerification';

vi.mock('../../services/geminiDocumentProcessor', () => ({ documentProcessor: { processDocument: vi.fn() } }));
vi.mock('../../services/geminiFormSubmissionController', () => ({
  formSubmissionController: { hasFormSession: vi.fn(() => false), updateDocumentVerification: vi.fn() },
}));
vi.mock('../../services/geminiMismatchAnalyzer', () => ({ mismatchAnalyzer: { analyzeMismatches: vi.fn() } }));

async function upload(error: Record<string, unknown>) {
  vi.mocked(documentProcessor.processDocument).mockResolvedValue({ success: false, processingId: 'p1', error } as unknown as ProcessingResult);
  const onStatusChange = vi.fn();
  const onFileSelect = vi.fn();
  const { container } = render(
    <DocumentUploadSection formId="f" documentType="cac" formData={{ companyName: 'A Ltd' }} onStatusChange={onStatusChange} onFileSelect={onFileSelect} />,
  );
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['x'], 'cert.pdf', { type: 'application/pdf' })] } });
  await waitFor(() => expect(onStatusChange).toHaveBeenLastCalledWith(expect.stringMatching(/failed|inconclusive/)), { timeout: 5000 });
  return { status: onStatusChange.mock.calls.at(-1)?.[0], kept: onFileSelect.mock.calls.length > 0, text: container.textContent || '' };
}

describe('a service refusal is not a rejected document', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['the daily cap (429)', { code: 'UNKNOWN_ERROR', message: 'Automatic document checks are paused for today.', retryable: false }],
    ['a rate limit', { code: 'API_RATE_LIMITED', message: 'API rate limit exceeded', retryable: false }],
    ['an outage', { code: 'API_UNAVAILABLE', message: 'API error: 502', retryable: false }],
  ])('%s keeps the file and lets the customer continue', async (_name, error) => {
    const outcome = await upload(error);
    expect(outcome).toMatchObject({ status: 'inconclusive', kept: true });
  });

  it('an outage (503, service not configured) is described neutrally, never as an unreadable document', async () => {
    const outcome = await upload({ code: 'API_UNAVAILABLE', message: 'Document verification is not configured.', retryable: true });
    expect(outcome).toMatchObject({ status: 'inconclusive', kept: true });
    expect(outcome.text).toContain("We couldn't check this document automatically right now. You can still continue; our team will check it.");
    expect(outcome.text).not.toMatch(/clear and readable|Could not extract text/);
  });

  it('a document the service really could not read keeps the "clear and readable" advice', async () => {
    const outcome = await upload({ code: 'OCR_FAILED', message: 'No text found', retryable: false });
    expect(outcome.status).toBe('failed');
    expect(outcome.text).toContain('Please ensure the document is clear and readable');
  });

  it('a document the service judged wrong still blocks', async () => {
    const outcome = await upload({ code: 'UNSUPPORTED_FORMAT', message: 'Wrong kind of file', retryable: false });
    expect(outcome.status).toBe('failed');
  });

  it('a non-retryable reading failure still blocks', async () => {
    const outcome = await upload({ code: 'TOO_MANY_PAGES', message: 'Too many pages', retryable: false });
    expect(outcome.status).toBe('failed');
  });
});
