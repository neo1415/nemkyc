/**
 * QA: when Document AI is down or not configured (the backend answers 503), the upload said
 * "Could not extract text from document. Please ensure the document is clear and readable",
 * blaming the customer. An outage now reaches the upload section as API_UNAVAILABLE; only a real
 * "could not read this document" answer stays OCR_FAILED.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../firebase/config', () => ({ auth: { currentUser: null }, db: {}, storage: {} }));
vi.mock('../../utils/guestSession', () => ({ getGuestSessionHeaders: vi.fn().mockResolvedValue({}), getStoredGuestSessionHeaders: vi.fn(() => ({})) }));

import { DocumentAIOCREngine, isDocumentServiceFailure, DocumentAITransientError } from '../../services/documentAIOCREngine';
import type { ProcessedDocument } from '../../types/geminiDocumentVerification';

const doc = {
  id: 'd1',
  processedContent: new Uint8Array([1, 2, 3]),
  metadata: { fileName: 'cac.pdf', mimeType: 'application/pdf' },
} as unknown as ProcessedDocument;

const reply = (status: number, body: unknown) => ({
  ok: status < 300, status, statusText: String(status), json: async () => body,
});

describe('Document AI outage', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const run = async (fetchImpl: () => Promise<unknown>) => {
    vi.stubGlobal('fetch', vi.fn(fetchImpl));
    const pending = new DocumentAIOCREngine().extractCACData(doc);
    await vi.runAllTimersAsync();
    return pending;
  };

  it('marks a 503 (service not configured) as the service being unavailable', async () => {
    const result = await run(async () => reply(503, { message: 'Document verification is not configured.' }));
    expect(result.success).toBe(false);
    expect(result.serviceUnavailable).toBe(true);
  });

  it('marks a network failure as the service being unavailable', async () => {
    const result = await run(async () => { throw new TypeError('Failed to fetch'); });
    expect(result.serviceUnavailable).toBe(true);
  });

  it('does not mark a document the service could not read', async () => {
    const result = await run(async () => reply(200, { success: false, confidence: 0, error: 'No text found' }));
    expect(result.success).toBe(false);
    expect(result.serviceUnavailable).toBe(false);
  });

  it('sees a service failure through the retry helper wrapping', () => {
    const wrapped = { code: 'UNKNOWN_ERROR', details: new DocumentAITransientError('down', 503) };
    expect(isDocumentServiceFailure(wrapped)).toBe(true);
    expect(isDocumentServiceFailure(new Error('bad file'))).toBe(false);
  });
});
