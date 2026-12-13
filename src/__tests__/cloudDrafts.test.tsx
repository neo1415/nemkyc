import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLOUD_VALUES_MAX,
  fromCloudDocument,
  pickNewerDraft,
  titleFromDraftKey,
  toCloudDocument,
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
}));

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/services/cloudDrafts', async importOriginal => ({
  ...(await importOriginal<typeof import('../services/cloudDrafts')>()),
  listCloudDrafts: mocks.listCloudDrafts,
}));

const { useFormDraft } = await import('../hooks/useFormDraft');
const { default: UnfinishedForms } = await import('../components/dashboard/customer/UnfinishedForms');

const stored = (savedAt: number, values: Record<string, unknown> = { firstName: 'Ada' }, ownerUid?: string): StoredDraft => ({
  version: 2,
  savedAt,
  hadFiles: false,
  values,
  meta: { title: 'Motor Insurance Claim', path: '/claims/motor', step: 2, steps: 5, ownerUid },
});

describe('cloud draft documents', () => {
  it('stores the answers as JSON with the form name, page and step, and never a file', () => {
    const draft = { ...buildStoredDraft({ firstName: 'Ada', photo: new Blob(['x']), lossDate: new Date('2026-03-01') }, false, 1000), meta: stored(0).meta };
    const doc = toCloudDocument('uid1', 'motorClaim', draft)!;
    expect(doc).toMatchObject({ ownerUid: 'uid1', draftKey: 'motorClaim', title: 'Motor Insurance Claim', path: '/claims/motor', savedAt: 1000, step: 2, steps: 5, hadFiles: true, version: 2 });
    expect(JSON.parse(doc.values as string)).toEqual({ firstName: 'Ada', lossDate: { __draftDate: '2026-03-01T00:00:00.000Z' } });
    expect(Object.keys(doc).sort()).toEqual(['draftKey', 'hadFiles', 'ownerUid', 'path', 'savedAt', 'step', 'steps', 'title', 'values', 'version']);
  });

  it('refuses keys and paths the rules would refuse, and answers too large to store', () => {
    expect(toCloudDocument('uid1', 'motor_claim', stored(1))).toBeNull();
    expect(toCloudDocument('uid1', 'motorClaim', { ...stored(1), meta: { ...stored(1).meta!, path: 'https://evil.example/x' } })).toBeNull();
    expect(toCloudDocument('uid1', 'motorClaim', stored(1, { notes: 'x'.repeat(CLOUD_VALUES_MAX) }))).toBeNull();
    expect(toCloudDocument('', 'motorClaim', stored(1))).toBeNull();
  });

  it('reads back what it stored, and ignores anything malformed', () => {
    const doc = toCloudDocument('uid1', 'motorClaim', stored(5, { a: 1 }))!;
    expect(fromCloudDocument(doc)).toMatchObject({ version: 2, savedAt: 5, values: { a: 1 }, meta: { path: '/claims/motor', step: 2, steps: 5, ownerUid: 'uid1' } });
    expect(fromCloudDocument({ ...doc, values: '{not json' })).toBeNull();
    expect(fromCloudDocument({ ...doc, values: '[1]' })).toBeNull();
    expect(fromCloudDocument(null)).toBeNull();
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

  it('lists unfinished forms with Continue and a two-step Discard', async () => {
    mocks.listCloudDrafts.mockResolvedValue([
      { draftKey: 'motorClaim', title: 'Motor Insurance Claim', path: '/claims/motor', savedAt: Date.now() - 5 * 60000, step: 2, steps: 5, hadFiles: true },
      { draftKey: 'individualKYC', title: 'Individual KYC', path: '/kyc/individual', savedAt: Date.now() - 60 * 60000, step: 0, steps: 0, hadFiles: false },
    ]);
    render(<MemoryRouter><UnfinishedForms /></MemoryRouter>);

    const rows = await screen.findAllByTestId('draft-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Motor Insurance Claim');
    expect(rows[0]).toHaveTextContent('Last saved 5 min ago · Step 2 of 5');
    expect(rows[0]).toHaveTextContent('Files are not saved');
    expect(screen.getAllByTestId('draft-continue')[0]).toHaveAttribute('href', '/claims/motor');
    expect(mocks.listCloudDrafts).toHaveBeenCalledWith('uid1');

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
