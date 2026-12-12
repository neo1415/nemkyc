/**
 * Form CMS "Publish" reaches customers: the Smart claim engine page draws the latest published
 * schema, and falls back to the bundled one when nothing is published, the request fails or is
 * slow, or the published schema fails the engine's checks or would change the stored answer keys.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormSchema } from '../../formEngine';
import SmartProtectionClaimEngine from '../../pages/claims/smartEngine/SmartProtectionClaimEngine';
import { loadSmartClaimSchema, publishedSchemaProblem } from '../../pages/claims/smartEngine/publishedSchema';
import { smartClaimSchema } from '../../pages/claims/smartEngine/smartClaimForms';

vi.mock('../../contexts/AuthContext', () => {
  const auth = { user: null, firebaseUser: null, saveFormDraft: async () => {}, getFormDraft: async () => null, clearFormDraft: async () => {} };
  return { useAuth: () => auth };
});
vi.mock('../../contexts/GuestIdentityContext', () => ({ useGuestIdentity: () => ({ requestGuestIdentity: vi.fn(), setLastGuest: vi.fn(), lastGuest: null }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn(), useToast: () => ({ toast: vi.fn() }) }));

const FORM_ID = 'smart-students-protection-claim';
const clone = (s: FormSchema): FormSchema => JSON.parse(JSON.stringify(s));
const relabelled = () => {
  const s = clone(smartClaimSchema(FORM_ID));
  s.sections[0].fields[0].label = 'Policy number (published)';
  return s;
};
const respond = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('loadSmartClaimSchema', () => {
  it('uses the published schema from the public Form CMS route', async () => {
    fetchMock.mockResolvedValue(respond(200, { formId: FORM_ID, revision: 3, schema: relabelled() }));
    const loaded = await loadSmartClaimSchema(FORM_ID);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/form-cms\/public\/smart-students-protection-claim$/);
    expect(loaded.source).toBe('published');
    expect(loaded.revision).toBe(3);
    expect(loaded.schema.sections[0].fields[0].label).toBe('Policy number (published)');
  });

  it('falls back to the bundled schema when nothing is published or the server fails', async () => {
    fetchMock.mockResolvedValueOnce(respond(404, { error: 'Form not found' }));
    expect((await loadSmartClaimSchema(FORM_ID)).source).toBe('bundled');
    fetchMock.mockResolvedValueOnce(respond(500, {}));
    expect((await loadSmartClaimSchema(FORM_ID)).source).toBe('bundled');
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const loaded = await loadSmartClaimSchema(FORM_ID);
    expect(loaded.source).toBe('bundled');
    expect(loaded.schema).toBe(smartClaimSchema(FORM_ID));
  });

  it('falls back when the server is slow', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const pending = loadSmartClaimSchema(FORM_ID, 4000);
    await vi.advanceTimersByTimeAsync(4000);
    expect((await pending).source).toBe('bundled');
  });

  it('falls back when the published schema is broken or changes the stored keys', async () => {
    const renamed = relabelled();
    renamed.sections[0].fields[0].key = 'policyNo';
    const dangling = relabelled();
    dangling.sections[0].fields[0].showWhen = { field: 'nowhere', op: 'truthy' };
    for (const schema of [renamed, dangling, { ...relabelled(), id: 'smart-motorist-protection-claim' }, { title: 'x' }, null]) {
      fetchMock.mockResolvedValueOnce(respond(200, { formId: FORM_ID, revision: 2, schema }));
      expect((await loadSmartClaimSchema(FORM_ID)).source).toBe('bundled');
    }
    expect(publishedSchemaProblem(FORM_ID, renamed)).toMatch(/policyNumber/);
    expect(publishedSchemaProblem(FORM_ID, relabelled())).toBeNull();
  });
});

describe('the engine page', () => {
  it('shows a loading state, then the published wording', async () => {
    let answer: (v: unknown) => void = () => {};
    fetchMock.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
    render(<MemoryRouter><SmartProtectionClaimEngine formId={FORM_ID} /></MemoryRouter>);
    expect(screen.getByRole('status')).toHaveTextContent('Loading the form');
    answer(respond(200, { formId: FORM_ID, revision: 4, schema: relabelled() }));
    expect(await screen.findByText(/Policy number \(published\)/)).toBeInTheDocument();
  });

  it('shows the bundled form when the Form CMS is unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<MemoryRouter><SmartProtectionClaimEngine formId={FORM_ID} /></MemoryRouter>);
    expect(await screen.findByText(/^Policy Number/)).toBeInTheDocument();
  });
});
