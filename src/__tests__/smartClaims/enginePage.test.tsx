/**
 * Audit P-04 (pilot). What surrounds the questions on the engine-drawn Smart claim page must
 * behave as on the old page: saved drafts (shared with the old page, both ways), the success and
 * error windows, and the signed-out path.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SmartStudentsProtectionClaim from '../../pages/claims/SmartStudentsProtectionClaim';
import SmartProtectionClaimEngine from '../../pages/claims/smartEngine/SmartProtectionClaimEngine';
import { smartClaimSchema } from '../../pages/claims/smartEngine/smartClaimForms';
import { secureStorageGet } from '../../utils/secureStorage';
import { fillEngineStep, fillLegacyStep, heading, pressAndSeeIfMoved, submitEnginePage, submitLegacyPage, type SmartAnswers } from './drivers';

const testState = vi.hoisted(() => ({
  user: null as null | { uid: string; email: string },
  firebaseUser: null as null | { getIdToken: () => Promise<string> },
  requestGuestIdentity: vi.fn(),
  toast: vi.fn(),
}));

// Drafts go through the real encrypted browser storage, as in the app.
vi.mock('../../contexts/AuthContext', async () => {
  const storage = await import('../../utils/secureStorage');
  const { DRAFT_MAX_AGE_DAYS, formDraftStorageKey } = await import('../../utils/formDraft');
  const drafts = {
    saveFormDraft: (formType: string, data: unknown) => storage.secureStorageSet(formDraftStorageKey(formType), data, DRAFT_MAX_AGE_DAYS),
    getFormDraft: (formType: string) => storage.secureStorageGet(formDraftStorageKey(formType)),
    clearFormDraft: (formType: string) => storage.secureStorageRemove(formDraftStorageKey(formType)),
  };
  return { useAuth: () => ({ user: testState.user, firebaseUser: testState.firebaseUser, ...drafts }) };
});
vi.mock('../../contexts/GuestIdentityContext', () => {
  const setLastGuest = vi.fn();
  return { useGuestIdentity: () => ({ requestGuestIdentity: testState.requestGuestIdentity, setLastGuest, lastGuest: null }) };
});
// The page asks the Form CMS for a published schema first; these tests use the bundled one
// (the published path has its own test, publishedSchema.test.tsx).
vi.mock('../../pages/claims/smartEngine/publishedSchema', async () => {
  const forms = await vi.importActual<typeof import('../../pages/claims/smartEngine/smartClaimForms')>('../../pages/claims/smartEngine/smartClaimForms');
  return { loadSmartClaimSchema: async (id: import('../../pages/claims/smartEngine/smartClaimForms').SmartClaimFormId) => ({ schema: forms.smartClaimSchema(id), source: 'bundled', revision: null }) };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../../utils/csrfToken', () => ({ getCSRFToken: vi.fn().mockResolvedValue('csrf-token') }));
vi.mock('../../utils/guestSession', () => ({ getGuestSessionHeaders: vi.fn().mockResolvedValue({}), getStoredGuestSessionHeaders: vi.fn(() => ({})) }));
vi.mock('@/hooks/use-toast', () => ({ toast: testState.toast, useToast: () => ({ toast: testState.toast }) }));

const FORM_ID = 'smart-students-protection-claim';
const DRAFT_KEY = 'formDraft_smartStudentsProtectionClaim';
const schema = smartClaimSchema(FORM_ID);

const firstTwoSteps: SmartAnswers = {
  policyNumber: 'NEM/SP/2026/000123 (TEST)',
  periodOfCoverFrom: '2026-01-01',
  periodOfCoverTo: '2026-12-31',
  nameOfInsured: 'Adaeze Okafor (TEST)',
  address: '12 Marina Road, Lagos',
  phone: '08030000001',
  email: 'adaeze.test@example.com',
};
const theRest: SmartAnswers = {
  accidentDate: '2026-03-05',
  accidentTime: '14:30',
  accidentLocation: 'Ikorodu Road',
  accidentDescription: 'Fell',
  agreeToDataPrivacy: true,
  declarationTrue: true,
  signature: 'Adaeze Okafor',
};
const everything = { ...firstTwoSteps, ...theRest };

let fetchMock: ReturnType<typeof vi.fn>;
const ok = () => ({ ok: true, status: 201, json: async () => ({ success: true, ticketId: 'SSP-12345678' }) });
const postedFormData = () => JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body).formData as Record<string, unknown>;

const renderEngine = () => render(<MemoryRouter><SmartProtectionClaimEngine formId={FORM_ID} /></MemoryRouter>);
const renderLegacy = () => render(<MemoryRouter><SmartStudentsProtectionClaim /></MemoryRouter>);
// Signed in, the draft is kept in the account too (services/cloudDrafts.ts), and the line says so.
const draftSaved = () => waitFor(() => expect(screen.getByText(/Saved (on this device|to your account)/)).toBeInTheDocument(), { timeout: 5000 });
const engineValue = (key: string) => (document.querySelector(`[data-field="${key}"] input, [data-field="${key}"] textarea`) as HTMLInputElement).value;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  testState.user = { uid: 'user-1', email: 'customer@example.com' };
  testState.firebaseUser = { getIdToken: async () => 'firebase-token' };
  testState.requestGuestIdentity.mockReset();
  fetchMock = vi.fn().mockResolvedValue(ok());
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('saved drafts', () => {
  it('a form started on the old page continues on the engine page and is sent complete', async () => {
    renderLegacy();
    await waitFor(() => expect(document.getElementById('policyNumber')).toBeTruthy());
    await fillLegacyStep(schema, 0, firstTwoSteps);
    expect(await pressAndSeeIfMoved(screen.getByRole('button', { name: 'Continue' }))).toBe(true);
    await fillLegacyStep(schema, 1, firstTwoSteps);
    await draftSaved();
    cleanup();

    renderEngine();
    expect(await screen.findByText(/You have an unfinished form/)).toBeInTheDocument();
    expect(document.querySelector('[data-field="policyNumber"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(engineValue('policyNumber')).toBe('NEM/SP/2026/000123 (TEST)'));
    expect(engineValue('periodOfCoverFrom')).toBe('2026-01-01');
    expect(engineValue('periodOfCoverTo')).toBe('2026-12-31');

    expect(await submitEnginePage(schema, theRest)).toBe(true);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(postedFormData()).toMatchObject({
      ...everything,
      periodOfCoverFrom: new Date(2026, 0, 1).toString(),
      periodOfCoverTo: new Date(2026, 11, 31).toString(),
      accidentDate: new Date(2026, 2, 5).toString(),
    });
  });

  it('a form started on the engine page continues on the old page (the flag can be turned off again)', async () => {
    renderEngine();
    await waitFor(() => expect(document.querySelector('[data-field="policyNumber"] input')).toBeTruthy());
    await fillEngineStep(schema, 0, firstTwoSteps);
    expect(await pressAndSeeIfMoved(screen.getByRole('button', { name: 'Continue' }))).toBe(true);
    await fillEngineStep(schema, 1, firstTwoSteps);
    await draftSaved();
    cleanup();

    // Stored in the old page's shape: dates as dates, under the old page's name.
    const stored = await secureStorageGet<{ version: number; values: Record<string, unknown> }>(DRAFT_KEY);
    expect(stored?.version).toBe(2);
    expect(stored?.values.periodOfCoverFrom).toEqual({ __draftDate: new Date(2026, 0, 1).toISOString() });
    expect(stored?.values.phone).toBe('08030000001');

    renderLegacy();
    expect(await screen.findByText(/You have an unfinished form/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect((document.getElementById('policyNumber') as HTMLInputElement).value).toBe('NEM/SP/2026/000123 (TEST)'));
    expect((document.getElementById('periodOfCoverFrom') as HTMLInputElement).value).toBe('01/01/2026');

    expect(await submitLegacyPage(schema, theRest, testState.toast)).toBe(true);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(postedFormData()).toMatchObject({
      ...everything,
      periodOfCoverFrom: new Date(2026, 0, 1).toString(),
      periodOfCoverTo: new Date(2026, 11, 31).toString(),
      accidentDate: new Date(2026, 2, 5).toString(),
    });
  });

  it('"Start again" gives an empty form and removes the draft', async () => {
    renderEngine();
    await waitFor(() => expect(document.querySelector('[data-field="policyNumber"] input')).toBeTruthy());
    await fillEngineStep(schema, 0, firstTwoSteps);
    await draftSaved();
    cleanup();

    renderEngine();
    fireEvent.click(await screen.findByRole('button', { name: 'Start again' }));
    await waitFor(() => expect(engineValue('policyNumber')).toBe(''));
    expect(engineValue('periodOfCoverFrom')).toBe('');
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('is removed once the claim is sent', async () => {
    renderEngine();
    await waitFor(() => expect(document.querySelector('[data-field="policyNumber"] input')).toBeTruthy());
    await fillEngineStep(schema, 0, everything);
    await draftSaved();
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull();

    expect(await submitEnginePage(schema, { ...everything, policyNumber: undefined, periodOfCoverFrom: undefined, periodOfCoverTo: undefined })).toBe(true);
    expect(await screen.findByText('Claim Submitted Successfully!')).toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem(DRAFT_KEY)).toBeNull());
  });
});

describe('after pressing Submit Claim', () => {
  it('shows the old success window, with the old words', async () => {
    renderEngine();
    expect(await submitEnginePage(schema, everything)).toBe(true);
    expect(await screen.findByText('Claim Submitted Successfully!')).toBeInTheDocument();
    expect(screen.getByText('Your Smart Students Protection claim has been submitted and is being processed. You will receive a confirmation email shortly.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows the error window and keeps the answers when the server fails', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    renderEngine();
    expect(await submitEnginePage(schema, everything)).toBe(true);
    expect(await screen.findByText('Submission Error')).toBeInTheDocument();
    expect(screen.getByText(/temporarily unavailable/)).toBeInTheDocument();
    expect(screen.queryByText('Claim Submitted Successfully!')).toBeNull();
    // Still on the review step, answers shown, ready to try again.
    expect(heading()).toBe('Check your answers');
    expect(screen.getByText('NEM/SP/2026/000123 (TEST)')).toBeInTheDocument();
  });

  it('a signed-out customer who closes the "your details" window sends nothing, and can try again', async () => {
    testState.user = null;
    testState.firebaseUser = null;
    testState.requestGuestIdentity.mockResolvedValueOnce(null);
    renderEngine();
    expect(await submitEnginePage(schema, everything)).toBe(true);
    await waitFor(() => expect(testState.requestGuestIdentity).toHaveBeenCalledTimes(1));
    expect(testState.requestGuestIdentity).toHaveBeenCalledWith({ formLabel: 'Smart Students Protection Claim' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText('Claim Submitted Successfully!')).toBeNull();

    testState.requestGuestIdentity.mockResolvedValueOnce({ kind: 'guest', identity: { name: 'Ada Obi', email: 'ada.guest@example.com' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Submit Claim' })); });
    expect(await screen.findByText('Claim Submitted Successfully!')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a signed-out customer who signs in instead has the claim kept for sending after sign-in', async () => {
    testState.user = null;
    testState.firebaseUser = null;
    testState.requestGuestIdentity.mockResolvedValue({ kind: 'signed-in', email: 'customer@example.com' });
    renderEngine();
    expect(await submitEnginePage(schema, everything)).toBe(true);
    await waitFor(() => expect(sessionStorage.getItem('pendingSubmission')).not.toBeNull());
    expect(fetchMock).not.toHaveBeenCalled();
    const pending = JSON.parse(sessionStorage.getItem('pendingSubmission')!);
    expect(pending.formType).toBe('Smart Students Protection Claim');
    expect(pending.formData).toMatchObject({ policyNumber: 'NEM/SP/2026/000123 (TEST)', accidentDate: new Date(2026, 2, 5).toString(), status: 'processing' });
  });
});
