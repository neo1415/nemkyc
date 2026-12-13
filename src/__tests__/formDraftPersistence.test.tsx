import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DRAFT_SAVE_INTERVAL_MS, useFormDraft } from '../hooks/useFormDraft';
import {
  DRAFT_MAX_AGE_DAYS,
  buildStoredDraft,
  describeSavedAt,
  notifyFormDraftCleared,
} from '../utils/formDraft';

const draftMocks = vi.hoisted(() => ({
  saveFormDraft: vi.fn(),
  getFormDraft: vi.fn(),
  clearFormDraft: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => draftMocks,
}));

const DAY = 24 * 60 * 60 * 1000;

const makeForm = (initial: Record<string, unknown> = { firstName: '', lastName: '' }) => ({
  setValue: vi.fn(),
  getValues: vi.fn(() => initial),
});

describe('shared form draft persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    draftMocks.saveFormDraft.mockResolvedValue(true);
    draftMocks.getFormDraft.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses a stable fallback salt so encrypted drafts survive page reloads', () => {
    const source = readFileSync(join(process.cwd(), 'src', 'utils', 'secureStorage.ts'), 'utf8');
    const saltFallback = source.slice(source.indexOf('const SALT'), source.indexOf('async function getDerivedKey'));
    expect(saltFallback).toContain('nem-forms-secure-storage-v1');
    expect(saltFallback).not.toContain('Date.now()');
    expect(saltFallback).not.toContain('Math.random()');
  });

  it('asks before restoring, then restores every saved field on Continue', async () => {
    const savedAt = Date.now() - 2 * DAY;
    localStorage.setItem('formDraft_individualKYC', 'encrypted');
    draftMocks.getFormDraft.mockResolvedValue(buildStoredDraft({
      firstName: 'Daniel',
      lastName: 'Oyeniyi',
      companyName: 'NEM Insurance PLC',
    }, false, savedAt));
    const formMethods = makeForm();

    const { result } = renderHook(() => useFormDraft('individualKYC', formMethods));
    expect(result.current.phase).toBe('checking');

    await waitFor(() => expect(result.current.phase).toBe('found'));
    expect(formMethods.setValue).not.toHaveBeenCalled();

    act(() => result.current.continueDraft());

    expect(result.current.phase).toBe('ready');
    expect(formMethods.setValue).toHaveBeenCalledTimes(3);
    expect(formMethods.setValue).toHaveBeenCalledWith('firstName', 'Daniel', { shouldDirty: false });
    expect(result.current.savedAt).toBe(savedAt);
    // Putting the values back is not a change, so it does not count as a new save.
    expect(draftMocks.saveFormDraft).not.toHaveBeenCalled();
  });

  it('Start again clears the draft and restores nothing', async () => {
    draftMocks.getFormDraft.mockResolvedValue(buildStoredDraft({ firstName: 'Daniel' }, true));
    const formMethods = makeForm();
    const { result } = renderHook(() => useFormDraft('motorClaim', formMethods));
    await waitFor(() => expect(result.current.phase).toBe('found'));

    act(() => result.current.startAgain());

    expect(draftMocks.clearFormDraft).toHaveBeenCalledWith('motorClaim');
    expect(formMethods.setValue).not.toHaveBeenCalled();
    expect(result.current.phase).toBe('ready');
  });

  it('drops drafts older than the expiry and opens drafts saved before the date was kept', async () => {
    draftMocks.getFormDraft.mockResolvedValue(
      buildStoredDraft({ firstName: 'Old' }, false, Date.now() - (DRAFT_MAX_AGE_DAYS + 1) * DAY),
    );
    const form = makeForm();
    const expired = renderHook(() => useFormDraft('motorClaim', form));
    await waitFor(() => expect(draftMocks.clearFormDraft).toHaveBeenCalledWith('motorClaim'));
    expect(expired.result.current.phase).toBe('ready');

    draftMocks.getFormDraft.mockResolvedValue({ firstName: 'Legacy' });
    const legacy = renderHook(() => useFormDraft('motorClaim', form));
    await waitFor(() => expect(legacy.result.current.phase).toBe('found'));
    act(() => legacy.result.current.continueDraft());
    expect(legacy.result.current.savedAt).toBeNull();
  });

  it('writes at most once per interval while typing, with the latest values', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useFormDraft('corporateCDD', makeForm({ companyName: '' })));
    await act(async () => {});

    act(() => {
      for (let i = 1; i <= 20; i += 1) result.current.saveDraft({ companyName: 'Example Limited'.slice(0, i) });
    });
    expect(draftMocks.saveFormDraft).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(DRAFT_SAVE_INTERVAL_MS); });

    expect(draftMocks.saveFormDraft).toHaveBeenCalledTimes(1);
    const [formType, stored] = draftMocks.saveFormDraft.mock.calls[0];
    expect(formType).toBe('corporateCDD');
    expect(stored).toMatchObject({ version: 2, hadFiles: false, values: { companyName: 'Example Limited' } });
    expect(result.current.savedAt).toBe(stored.savedAt);
  });

  it('keeps no draft when nothing was typed', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useFormDraft('corporateCDD', makeForm({ companyName: '' })));
    await act(async () => {});

    act(() => result.current.saveDraft({ companyName: '' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(DRAFT_SAVE_INTERVAL_MS); });

    expect(draftMocks.saveFormDraft).not.toHaveBeenCalled();
    expect(result.current.savedAt).toBeNull();
  });

  it('clearing after submit cancels a waiting save and removes one still being written', async () => {
    vi.useFakeTimers();
    let finishWrite: (ok: boolean) => void = () => {};
    draftMocks.saveFormDraft.mockImplementation(() => new Promise(resolve => { finishWrite = resolve; }));
    const form = makeForm();
    const { result } = renderHook(() => useFormDraft('motorClaim', form));
    await act(async () => {});

    // A save is being encrypted when the submission succeeds.
    act(() => result.current.saveDraft({ firstName: 'Ada' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(DRAFT_SAVE_INTERVAL_MS); });
    expect(draftMocks.saveFormDraft).toHaveBeenCalledTimes(1);
    act(() => result.current.clearDraft());
    await act(async () => finishWrite(true));
    expect(draftMocks.clearFormDraft).toHaveBeenCalledTimes(2);

    // A save waiting for its turn is dropped.
    act(() => result.current.saveDraft({ firstName: 'Ada' }));
    act(() => result.current.clearDraft());
    await act(async () => { await vi.advanceTimersByTimeAsync(DRAFT_SAVE_INTERVAL_MS * 2); });
    expect(draftMocks.saveFormDraft).toHaveBeenCalledTimes(1);
    expect(result.current.savedAt).toBeNull();
  });

  it('closes the banner when a resumed submission clears the draft elsewhere', async () => {
    draftMocks.getFormDraft.mockResolvedValue(buildStoredDraft({ firstName: 'Ada' }, false));
    const form = makeForm();
    const { result } = renderHook(() => useFormDraft('rentAssuranceClaim', form));
    await waitFor(() => expect(result.current.phase).toBe('found'));

    act(() => notifyFormDraftCleared('rentAssuranceClaim'));

    expect(result.current.phase).toBe('ready');
  });

  it('says so when the browser would not store the draft', async () => {
    vi.useFakeTimers();
    draftMocks.saveFormDraft.mockResolvedValue(false);
    const form = makeForm();
    const { result } = renderHook(() => useFormDraft('motorClaim', form));
    await act(async () => {});

    act(() => result.current.saveDraft({ firstName: 'Ada' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(DRAFT_SAVE_INTERVAL_MS); });

    expect(result.current.saveFailed).toBe(true);
    expect(result.current.savedAt).toBeNull();
  });

  it('describes the save time in plain words', () => {
    const now = new Date(2026, 11, 8, 15, 0).getTime();
    expect(describeSavedAt(now - 20_000, now)).toBe('just now');
    expect(describeSavedAt(now - 2 * 60_000, now)).toBe('2 min ago');
    expect(describeSavedAt(new Date(2026, 11, 8, 9, 5).getTime(), now)).toBe('at 09:05');
    expect(describeSavedAt(new Date(2026, 11, 3, 9, 5).getTime(), now)).toBe('on 3 December 2026 at 09:05');
  });
});

describe('every form clears its draft after a successful submit', () => {
  const pagesDir = join(process.cwd(), 'src', 'pages');
  const pages = ['claims', 'kyc', 'cdd', 'nfiu']
    .flatMap(dir => readdirSync(join(pagesDir, dir)).filter(name => name.endsWith('.tsx')).map(name => join(pagesDir, dir, name)))
    .filter(path => readFileSync(path, 'utf8').includes('useFormDraft('));
  const resumeSource = readFileSync(join(process.cwd(), 'src', 'hooks', 'useAuthRequiredSubmit.ts'), 'utf8');

  it('finds all 37 form pages', () => {
    expect(pages).toHaveLength(37);
  });

  it.each(pages.map(path => [path.split('/pages/')[1], path]))('%s', (_name, path) => {
    const source = readFileSync(path, 'utf8');
    const draftKey = source.match(/useFormDraft\('([^']+)'/)?.[1];
    expect(draftKey).toBeTruthy();

    // useEnhancedFormSubmit calls onSuccess on every successful path, including a resumed one.
    const viaEnhancedSubmit = /onSuccess: \(\) => (\{\s*)?clearDraft\(\)/.test(source);
    const viaAuthSubmit = source.match(
      /const submitted = await handleSubmitWithAuth\([^,]+, '([^']+)'\);\s*if \(submitted\) clearDraft\(\);/,
    );
    expect(viaEnhancedSubmit || viaAuthSubmit).toBeTruthy();

    if (viaAuthSubmit) {
      // A submission resumed after sign-in clears the draft by form name.
      expect(resumeSource).toContain(`'${viaAuthSubmit[1]}': '${draftKey}'`);
    }
  });
});
