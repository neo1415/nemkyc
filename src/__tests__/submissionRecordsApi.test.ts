import { afterEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase/firestore';

vi.mock('@/firebase/config', () => ({ auth: { currentUser: { uid: 'staff-1', getIdToken: async () => 'id-token' } } }));
vi.mock('@/utils/csrfToken', () => ({ getCSRFToken: async () => 'csrf' }));

import {
  editSubmissionAnswer, getSubmissionDoc, listSubmissionDocs, reviveTimestamps, SubmissionApiError,
} from '../services/submissionRecordsApi';
import { maskSensitiveRecord } from '../utils/sensitiveDataMasking';

const respond = (status: number, body: unknown) => vi.fn(async () => ({ ok: status < 400, status, json: async () => body }));

afterEach(() => vi.unstubAllGlobals());

describe('submission records through the backend', () => {
  it('turns Firestore timestamps sent as JSON back into Timestamps', () => {
    const out = reviveTimestamps({ submittedAt: { _seconds: 100, _nanoseconds: 5 }, directors: [{ at: { _seconds: 1, _nanoseconds: 0 } }], other: { _seconds: 1 } });
    expect(out.submittedAt).toBeInstanceOf(Timestamp);
    expect(out.submittedAt.seconds).toBe(100);
    expect(out.submittedAt.nanoseconds).toBe(5);
    expect(out.directors[0].at).toBeInstanceOf(Timestamp);
    expect(out.other).toEqual({ _seconds: 1 });
  });

  it('lists through POST /api/forms/multiple as a snapshot the tables already read', async () => {
    const fetch = respond(200, { data: [{ id: 'a', collection: 'corporate-kyc', NIN: '*******8901', timestamp: { _seconds: 2, _nanoseconds: 0 } }] });
    vi.stubGlobal('fetch', fetch);
    const snap = await listSubmissionDocs('corporate-kyc');
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/forms\/multiple$/);
    expect(JSON.parse(String(init.body))).toEqual({ collections: ['corporate-kyc'] });
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer id-token');
    expect(snap.empty).toBe(false);
    expect(snap.docs[0].id).toBe('a');
    expect(snap.docs[0].data()).toEqual({ NIN: '*******8901', timestamp: new Timestamp(2, 0) });
  });

  it('a missing record reads as exists() false; a refused one throws with status 403', async () => {
    vi.stubGlobal('fetch', respond(404, { error: 'Document not found' }));
    expect((await getSubmissionDoc('corporate-kyc', 'x')).exists()).toBe(false);
    vi.stubGlobal('fetch', respond(403, { error: 'You do not have access to this submission' }));
    await expect(getSubmissionDoc('corporate-kyc', 'x')).rejects.toMatchObject({ status: 403 });
    await expect(getSubmissionDoc('corporate-kyc', 'x')).rejects.toBeInstanceOf(SubmissionApiError);
  });

  it('edits go to the server with the field and the new value', async () => {
    const fetch = respond(200, { success: true });
    vi.stubGlobal('fetch', fetch);
    await editSubmissionAnswer('agentsCDD', 'id 1', 'BVNNumber', '22211133344');
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/forms\/agentsCDD\/id%201\/answers$/);
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ field: 'BVNNumber', value: '22211133344' });
  });

  it('tables show the server mask as it is instead of masking it again', () => {
    expect(maskSensitiveRecord({ NIN: '*******8901', BVN: '22211133344' })).toEqual({ NIN: '*******8901', BVN: '2221*******' });
  });
});
