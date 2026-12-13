import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLOUD_VALUES_MAX,
  fromDraftResponse,
  pickNewerDraft,
  titleFromDraftKey,
  toDraftRequest,
  toDraftSummary,
  type StoredDraft,
} from '../services/cloudDrafts';
import { buildStoredDraft } from '../utils/formDraft';

const mocks = vi.hoisted(() => ({
  auth: {
    saveFormDraft: vi.fn(),
    getFormDraft: vi.fn(),
    clearFormDraft: vi.fn(),
    firebaseUser: null as null | { uid: string; isAnonymous: boolean },
    loading: false,
  },
  listCloudDrafts: vi.fn(),
  firebaseAuth: { currentUser: null as null | { uid: string; isAnonymous: boolean; getIdToken: () => Promise<string> } },
}));

vi.mock('../firebase/app', () => ({ auth: mocks.firebaseAuth }));
vi.mock('../utils/csrfToken', () => ({ getCSRFToken: async () => 'csrf-1' }));

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/services/cloudDrafts', async importOriginal => ({
  ...(await importOriginal<typeof import('../services/cloudDrafts')>()),
  listCloudDrafts: mocks.listCloudDrafts,
}));

const cloud = await import('../services/cloudDrafts');
const { useFormDraft } = await import('../hooks/useFormDraft');
const { default: UnfinishedForms } = await import('../components/dashboard/customer/UnfinishedForms');

const stored = (savedAt: number, values: Record<string, unknown> = { firstName: 'Ada' }, ownerUid?: string): StoredDraft => ({
  version: 2,
  savedAt,
  hadFiles: false,
  values,
  meta: { title: 'Motor Insurance Claim', path: '/claims/motor', step: 2, steps: 5, ownerUid },
});

describe('what is sent to and read from /api/drafts', () => {
  it('sends the answers with the form name, page and step, and never a file', () => {
    const draft = { ...buildStoredDraft({ firstName: 'Ada', photo: new Blob(['x']), lossDate: new Date('2026-03-01') }, false, 1000), meta: stored(0).meta };
    const body = toDraftRequest('motorClaim', draft)!;
    expect(body).toMatchObject({ version: 2, savedAt: 1000, hadFiles: true, meta: { title: 'Motor Insurance Claim', path: '/claims/motor', step: 2, steps: 5 } });
    expect(body.values).toEqual({ firstName: 'Ada', lossDate: { __draftDate: '2026-03-01T00:00:00.000Z' } });
    // The owner is never sent: the backend takes it from the verified sign-in.
    expect(Object.keys(body).sort()).toEqual(['hadFiles', 'meta', 'savedAt', 'values', 'version']);
    expect(body.meta).not.toHaveProperty('ownerUid');
  });

  it('does not send keys or pages the backend would refuse, or answers too large to keep', () => {
    expect(toDraftRequest('motor_claim', stored(1))).toBeNull();
    expect(toDraftRequest('motorClaim', { ...stored(1), meta: { ...stored(1).meta!, path: 'https://evil.example/x' } })).toBeNull();
    expect(toDraftRequest('motorClaim', stored(1, { notes: 'x'.repeat(CLOUD_VALUES_MAX) }))).toBeNull();
  });

  it('reads back the decrypted draft, and ignores anything malformed', () => {
    const response = { version: 2, savedAt: 5, hadFiles: false, values: { a: 1 }, meta: { title: 'Motor', path: '/claims/motor', step: 2, steps: 5, ownerUid: 'uid1' } };
    expect(fromDraftResponse(response)).toMatchObject({ version: 2, savedAt: 5, values: { a: 1 }, meta: { path: '/claims/motor', step: 2, steps: 5, ownerUid: 'uid1' } });
    expect(fromDraftResponse({ ...response, values: '{"a":1}' })).toBeNull();
    expect(fromDraftResponse({ ...response, values: [1] })).toBeNull();
    expect(fromDraftResponse(null)).toBeNull();
  });

  it('keeps only well-formed dashboard rows', () => {
    expect(toDraftSummary({ draftKey: 'motorClaim', title: '', path: '//evil', savedAt: 1, step: 2, steps: 5, hadFiles: false }))
      .toEqual({ draftKey: 'motorClaim', title: 'Motor claim', path: '/dashboard', savedAt: 1, step: 2, steps: 5, hadFiles: false });
    expect(toDraftSummary({ draftKey: '../x', savedAt: 1 })).toBeNull();
  });

  it('keeps the newer copy, whichever side it is on', () => {
    expect(pickNewerDraft(stored(200), stored(100), 'uid1')).toMatchObject({ source: 'local' });
    expect(pickNewerDraft(stored(100), stored(200), 'uid1')).toMatchObject({ source: 'cloud' });
    expect(pickNewerDraft(null, stored(200), 'uid1')).toMatchObject({ source: 'cloud' });
    expect(pickNewerDraft(stored(100), null, 'uid1')).toMatchObject({ source: 'local' });
    // A draft from before version 2 has no date: the cloud copy wins.
    expect(pickNewerDraft({ firstName: 'old' }, stored(1), 'uid1')).toMatchObject({ source: 'cloud' });
  });

  it('never opens another signed-in user’s draft left on a shared device', () => {
    expect(pickNewerDraft(stored(300, {}, 'someone-else'), null, 'uid1')).toEqual({ draft: null, source: null });
    expect(pickNewerDraft(stored(300, {}, 'someone-else'), stored(100), 'uid1')).toMatchObject({ source: 'cloud' });
  });

  it('names a draft from its key when the page had no title', () => {
    expect(titleFromDraftKey('motorClaim')).toBe('Motor claim');
    expect(titleFromDraftKey('individual-cdd')).toBe('Individual cdd');
  });
});

describe('carrying on from the dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    window.history.replaceState(null, '');
    mocks.auth.firebaseUser = { uid: 'uid1', isAnonymous: false };
    mocks.auth.saveFormDraft.mockResolvedValue(true);
  });

  it('waits for the account copy when signed in, even with nothing on this device', async () => {
    mocks.auth.getFormDraft.mockResolvedValue(stored(Date.now() - 1000));
    const form = { setValue: vi.fn(), getValues: vi.fn(() => ({ firstName: '' })) };
    const { result } = renderHook(() => useFormDraft('motorClaim', form));
    expect(result.current.phase).toBe('checking');
    await waitFor(() => expect(result.current.phase).toBe('found'));
    expect(form.setValue).not.toHaveBeenCalled();
  });

  it('fills the form straight away when "Continue" on the dashboard opened it', async () => {
    window.history.replaceState({ usr: { resumeDraft: 'motorClaim' }, key: 'k', idx: 0 }, '');
    mocks.auth.getFormDraft.mockResolvedValue(stored(Date.now() - 1000));
    const form = { setValue: vi.fn(), getValues: vi.fn(() => ({ firstName: '' })) };
    const { result } = renderHook(() => useFormDraft('motorClaim', form));
    await waitFor(() => expect(result.current.phase).toBe('ready'));
    expect(form.setValue).toHaveBeenCalledWith('firstName', 'Ada', { shouldDirty: false });
  });

  it('a guest is not kept waiting and keeps the device-only draft', () => {
    mocks.auth.firebaseUser = null;
    mocks.auth.getFormDraft.mockResolvedValue(null);
    const form = { setValue: vi.fn(), getValues: vi.fn(() => ({ firstName: '' })) };
    const { result } = renderHook(() => useFormDraft('motorClaim', form));
    expect(result.current.phase).toBe('ready');
  });

  it('saves the page, title and step with the answers', async () => {
    vi.useFakeTimers();
    try {
      mocks.auth.getFormDraft.mockResolvedValue(null);
      document.body.innerHTML = '<main><h1>Motor Insurance Claim</h1></main>';
      const form = { setValue: vi.fn(), getValues: vi.fn(() => ({ firstName: '' })) };
      const { result } = renderHook(() => useFormDraft('motorClaim', form));
      await act(async () => { await Promise.resolve(); });
      expect(result.current.phase).toBe('ready');
      act(() => {
        result.current.noteStep(3, 6);
        result.current.saveDraft({ firstName: 'Ada' });
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
      expect(mocks.auth.saveFormDraft).toHaveBeenCalledWith('motorClaim', expect.objectContaining({
        values: { firstName: 'Ada' },
        meta: { title: 'Motor Insurance Claim', path: '/', step: 3, steps: 6 },
      }));
    } finally {
      vi.useRealTimers();
      document.body.innerHTML = '';
    }
  });

  it('lists unfinished forms with Continue and a two-step Discard, and says how long they are kept', async () => {
    mocks.listCloudDrafts.mockResolvedValue({ keptForDays: 30, drafts: [
      { draftKey: 'motorClaim', title: 'Motor Insurance Claim', path: '/claims/motor', savedAt: Date.now() - 5 * 60000, step: 2, steps: 5, hadFiles: true },
      { draftKey: 'individualKYC', title: 'Individual KYC', path: '/kyc/individual', savedAt: Date.now() - 60 * 60000, step: 0, steps: 0, hadFiles: false },
    ] });
    render(<MemoryRouter><UnfinishedForms /></MemoryRouter>);

    const rows = await screen.findAllByTestId('draft-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Motor Insurance Claim');
    expect(rows[0]).toHaveTextContent('Last saved 5 min ago · Step 2 of 5');
    expect(rows[0]).toHaveTextContent('Files are not saved');
    expect(screen.getAllByTestId('draft-continue')[0]).toHaveAttribute('href', '/claims/motor');
    expect(mocks.listCloudDrafts).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('drafts-retention')).toHaveTextContent('Unfinished forms are kept for 30 days.');

    fireEvent.click(screen.getAllByTestId('draft-discard')[0]);
    expect(mocks.auth.clearFormDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('draft-discard-confirm'));
    expect(mocks.auth.clearFormDraft).toHaveBeenCalledWith('motorClaim');
    expect(screen.getAllByTestId('draft-row')).toHaveLength(1);
  });

  it('shows nothing to a guest', () => {
    mocks.auth.firebaseUser = null;
    const { container } = render(<MemoryRouter><UnfinishedForms /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
    expect(mocks.listCloudDrafts).not.toHaveBeenCalled();
  });
});

describe('the account copy goes through the backend, never Firestore', () => {
  const user = (uid: string) => ({ uid, isAnonymous: false, getIdToken: async () => `token-${uid}` });
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    mocks.firebaseAuth.currentUser = user('uid1');
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('saves spaced out, as one PUT with the sign-in token and the CSRF token', async () => {
    await cloud.queueCloudDraftSave('motorClaim', stored(1, { NIN: '12345678901' }));
    await cloud.queueCloudDraftSave('motorClaim', stored(2, { NIN: '12345678901', firstName: 'Ada' }));
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(cloud.CLOUD_SAVE_DELAY_MS + 10);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/drafts\/motorClaim$/);
    expect(init.method).toBe('PUT');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token-uid1', 'CSRF-Token': 'csrf-1' });
    expect(JSON.parse(String(init.body))).toMatchObject({ savedAt: 2, values: { firstName: 'Ada' } });
  });

  it('never sends a save queued for one account after another signs in', async () => {
    await cloud.queueCloudDraftSave('motorClaim', stored(1));
    mocks.firebaseAuth.currentUser = user('uid2');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await vi.advanceTimersByTimeAsync(cloud.CLOUD_SAVE_DELAY_MS + 10);
    expect(fetchMock).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('reads with GET and keeps the newer copy; deletes with DELETE', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ draft: { version: 2, savedAt: 500, hadFiles: false, values: { a: 'cloud' }, meta: { title: 't', path: '/claims/motor', step: 1, steps: 2 } } }), { status: 200 }));
    const draft = await cloud.resolveDraft('motorClaim', stored(100, { a: 'device' }, 'uid1')) as StoredDraft;
    expect(draft.values).toEqual({ a: 'cloud' });
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].method).toBe('GET');
    await cloud.removeCloudDraft('motorClaim');
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toMatch(/\/api\/drafts\/motorClaim$/);
    expect(init.method).toBe('DELETE');
    // The backend refuses a change without a JSON content type (contentTypePolicy.cjs).
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json', 'CSRF-Token': 'csrf-1' });
  });

  it('uses the device copy when the account copy cannot be reached', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 500 }));
    const draft = await cloud.resolveDraft('motorClaim', stored(100, { a: 'device' }, 'uid1')) as StoredDraft;
    expect(draft.values).toEqual({ a: 'device' });
  });

  it('a guest never calls the backend', async () => {
    mocks.firebaseAuth.currentUser = null;
    const local = stored(100);
    expect(await cloud.resolveDraft('motorClaim', local)).toBe(local);
    await cloud.queueCloudDraftSave('motorClaim', local);
    await vi.advanceTimersByTimeAsync(cloud.CLOUD_SAVE_DELAY_MS + 10);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
