/**
 * Audit P-04 (pilot). The five Smart claim forms can be drawn by the form engine instead of
 * their hand-written pages. Staff tables, the record viewer, PDFs and emails read what those
 * pages send, so this file proves the engine page sends the same thing:
 *
 *  - both pages are driven like a customer would, with the same answers, and the bodies of
 *    POST /api/submit-form are compared key by key, value by value and type by type;
 *  - both pages refuse to go on without each required answer, and neither needs an optional one
 *    (all optional answers given, and none of them given);
 *  - both pages accept and refuse the same phone numbers, emails and dates.
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import type { ComponentType } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allFields } from '../../formEngine';
import SmartArtisanProtectionClaim from '../../pages/claims/SmartArtisanProtectionClaim';
import SmartGenerationZProtectionClaim from '../../pages/claims/SmartGenerationZProtectionClaim';
import SmartMotoristProtectionClaim from '../../pages/claims/SmartMotoristProtectionClaim';
import SmartStudentsProtectionClaim from '../../pages/claims/SmartStudentsProtectionClaim';
import SmartTravellerProtectionClaim from '../../pages/claims/SmartTravellerProtectionClaim';
import SmartProtectionClaimEngine from '../../pages/claims/smartEngine/SmartProtectionClaimEngine';
import { SMART_CLAIM_FORMS, SMART_CLAIM_FORM_IDS, smartClaimSchema, type SmartClaimFormId } from '../../pages/claims/smartEngine/smartClaimForms';
import { daysFromToday, submitEnginePage, submitLegacyPage, type SmartAnswers } from './drivers';

const testState = vi.hoisted(() => ({
  user: null as null | { uid: string; email: string },
  firebaseUser: null as null | { getIdToken: () => Promise<string> },
  requestGuestIdentity: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../contexts/AuthContext', () => {
  const drafts = { saveFormDraft: async () => true, getFormDraft: async () => null, clearFormDraft: () => {} };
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
// The old pages say "Please review the form" in a toast when an answer is missing.
vi.mock('@/hooks/use-toast', () => ({ toast: testState.toast, useToast: () => ({ toast: testState.toast }) }));

const LEGACY_PAGES: Record<SmartClaimFormId, ComponentType> = {
  'smart-motorist-protection-claim': SmartMotoristProtectionClaim,
  'smart-students-protection-claim': SmartStudentsProtectionClaim,
  'smart-traveller-protection-claim': SmartTravellerProtectionClaim,
  'smart-artisan-protection-claim': SmartArtisanProtectionClaim,
  'smart-generation-z-protection-claim': SmartGenerationZProtectionClaim,
};

type Sent = { url: string; authorization: string | undefined; body: Record<string, unknown> & { formData: Record<string, unknown> } };

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  testState.user = { uid: 'user-1', email: 'customer@example.com' };
  testState.firebaseUser = { getIdToken: async () => 'firebase-token' };
  testState.requestGuestIdentity.mockReset();
  testState.toast.mockReset();
  fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201, json: async () => ({ success: true, ticketId: 'SSP-12345678' }) });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  // jsdom has no scrollIntoView; the old pages scroll to the first problem.
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Fills one page and returns what it posted, or null when the page refused to submit. */
async function send(page: 'legacy' | 'engine', formId: SmartClaimFormId, answers: SmartAnswers): Promise<Sent | null> {
  sessionStorage.clear();
  fetchMock.mockClear();
  const schema = smartClaimSchema(formId);
  const Legacy = LEGACY_PAGES[formId];
  render(<MemoryRouter>{page === 'legacy' ? <Legacy /> : <SmartProtectionClaimEngine formId={formId} />}</MemoryRouter>);
  const accepted = page === 'legacy'
    ? await submitLegacyPage(schema, answers, testState.toast)
    : await submitEnginePage(schema, answers);
  let sent: Sent | null = null;
  if (accepted) {
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string>; body: string }];
    sent = { url, authorization: init.headers.Authorization, body: JSON.parse(init.body) };
  }
  expect(fetchMock.mock.calls.length).toBe(accepted ? 1 : 0);
  cleanup();
  return sent;
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** The two things that differ between any two submissions: the retry key and the moment of signing. */
function withoutPerSubmissionValues(sent: Sent) {
  expect(sent.body.idempotencyKey).toMatch(/^idemp_\d+_[a-z0-9]+$/);
  expect(sent.body.formData.signatureDate).toMatch(ISO_INSTANT);
  const { idempotencyKey: _key, formData, ...rest } = sent.body;
  const { signatureDate: _signed, ...answers } = formData;
  return { url: sent.url, authorization: sent.authorization, ...rest, formData: answers };
}

function expectSamePayload(legacy: Sent | null, engine: Sent | null) {
  expect(legacy).not.toBeNull();
  expect(engine).not.toBeNull();
  const a = withoutPerSubmissionValues(legacy!);
  const b = withoutPerSubmissionValues(engine!);
  // Key by key, so a failure names the answer that differs.
  expect(Object.keys(b.formData).sort()).toEqual(Object.keys(a.formData).sort());
  for (const key of Object.keys(a.formData)) {
    expect({ key, type: typeof b.formData[key], value: b.formData[key] })
      .toEqual({ key, type: typeof a.formData[key], value: a.formData[key] });
  }
  expect(b).toEqual(a);
}

/** The name question is `companyName` on the Traveller form and `nameOfInsured` on the others. */
const nameKey = (formId: SmartClaimFormId) => (formId === 'smart-traveller-protection-claim' ? 'companyName' : 'nameOfInsured');

const requiredOnly = (formId: SmartClaimFormId): SmartAnswers => ({
  policyNumber: 'NEM/SP/2026/000123 (TEST)',
  periodOfCoverFrom: '2026-01-01',
  periodOfCoverTo: '2026-12-31',
  [nameKey(formId)]: "Adaeze O'Kafor-Bello (TEST)",
  address: '12 Marina Road,\nLagos Island',
  phone: '+234 803 000 0001',
  email: 'adaeze.test@example.com',
  accidentDate: '2026-03-05',
  accidentTime: '14:30',
  accidentLocation: 'Ikorodu Road, Lagos',
  accidentDescription: 'Slipped on a wet floor & fell; "left wrist" hurt. ₦5,000 paid at the clinic.',
  agreeToDataPrivacy: true,
  declarationTrue: true,
  signature: 'Adaeze Okafor',
});

const everything = (formId: SmartClaimFormId): SmartAnswers => ({
  ...requiredOnly(formId),
  injuryDescription: 'Fractured left wrist',
  witnesses: [
    { name: 'Tunde Bakare (TEST)', address: '4 Allen Avenue, Ikeja' },
    { name: 'Ngozi Adeyemi (TEST)', address: '9 Aba Road,\nPort Harcourt' },
  ],
  doctorNameAddress: 'Dr Bello, General Hospital, Marina',
  isUsualDoctor: 'no',
  totalIncapacityFrom: '2026-03-05',
  totalIncapacityTo: '2026-03-19',
  partialIncapacityFrom: '2026-03-20',
  partialIncapacityTo: daysFromToday(30),
  otherInsurerName: 'Other Insurer Plc (TEST)',
  otherInsurerAddress: '1 Broad Street, Lagos',
  otherInsurerPolicyNumber: 'OI-778',
});

describe.each(SMART_CLAIM_FORM_IDS)('%s: engine page sends what the old page sends', formId => {
  const schema = smartClaimSchema(formId);
  const fields = allFields(schema).filter(entry => !entry.parent && entry.field.type !== 'static').map(entry => entry.field);

  it('every question answered, including the choice that appears once a doctor is named and two witnesses', async () => {
    const legacy = await send('legacy', formId, everything(formId));
    const engine = await send('engine', formId, everything(formId));
    expectSamePayload(legacy, engine);

    // What staff screens and emails rely on, spelled out once.
    const { formData } = engine!.body;
    expect(engine!.url).toMatch(/\/api\/submit-form$/);
    expect(engine!.authorization).toBe('Bearer firebase-token');
    expect(engine!.body.formType).toBe(SMART_CLAIM_FORMS[formId].formType);
    expect(engine!.body.userEmail).toBe('customer@example.com');
    expect(engine!.body.userUid).toBe('user-1');
    expect(formData.formType).toBe(SMART_CLAIM_FORMS[formId].formType);
    expect(formData.status).toBe('processing');
    expect(formData.isUsualDoctor).toBe('no');
    expect(formData.accidentTime).toBe('14:30');
    expect(formData.agreeToDataPrivacy).toBe(true);
    expect(formData.witnesses).toEqual(everything(formId).witnesses);
    // Dates go as the old date picker's local midnight, turned to text by yup.
    expect(formData.accidentDate).toBe(new Date(2026, 2, 5).toString());
    // Every question is in the payload.
    expect(Object.keys(formData).sort()).toEqual([...fields.map(f => f.key), 'formType', 'signatureDate', 'status'].sort());
  });

  it('only the required questions answered', async () => {
    const legacy = await send('legacy', formId, requiredOnly(formId));
    const engine = await send('engine', formId, requiredOnly(formId));
    expectSamePayload(legacy, engine);

    const { formData } = engine!.body;
    // Untouched text boxes go as "", untouched dates and the unseen choice are left out.
    expect(formData.injuryDescription).toBe('');
    expect(formData.witnesses).toEqual([]);
    for (const key of ['isUsualDoctor', 'totalIncapacityFrom', 'totalIncapacityTo', 'partialIncapacityFrom', 'partialIncapacityTo']) {
      expect(formData).not.toHaveProperty(key);
    }
  });

  it('a choice made and then hidden again (doctor named, "usual doctor" chosen, doctor removed) is still sent', async () => {
    const answers = { ...requiredOnly(formId), doctorNameAddress: '', isUsualDoctor: 'yes' };
    const legacy = await send('legacy', formId, answers);
    const engine = await send('engine', formId, answers);
    expectSamePayload(legacy, engine);
    expect(engine!.body.formData.isUsualDoctor).toBe('yes');
    expect(engine!.body.formData.doctorNameAddress).toBe('');
  });

  it('a signed-out customer: same payload, with the name and email they give', async () => {
    testState.user = null;
    testState.firebaseUser = null;
    testState.requestGuestIdentity.mockResolvedValue({ kind: 'guest', identity: { name: 'Ada Obi', email: 'ada.guest@example.com' } });
    const legacy = await send('legacy', formId, everything(formId));
    const engine = await send('engine', formId, everything(formId));
    expectSamePayload(legacy, engine);
    expect(engine!.authorization).toBeUndefined();
    expect(engine!.body.guest).toEqual({ name: 'Ada Obi', email: 'ada.guest@example.com' });
    expect(engine!.body.userEmail).toBe('ada.guest@example.com');
    expect(testState.requestGuestIdentity).toHaveBeenLastCalledWith({ formLabel: SMART_CLAIM_FORMS[formId].formType });
  });

  const required = fields.filter(f => f.required);
  const optional = fields.filter(f => !f.required);

  it('asks for the same 14 answers and leaves the same 11 optional', () => {
    expect(required.map(f => f.key)).toEqual([
      'policyNumber', 'periodOfCoverFrom', 'periodOfCoverTo', nameKey(formId), 'address', 'phone', 'email',
      'accidentDate', 'accidentTime', 'accidentLocation', 'accidentDescription',
      'agreeToDataPrivacy', 'declarationTrue', 'signature',
    ]);
    expect(optional.map(f => f.key)).toEqual([
      'injuryDescription', 'witnesses', 'doctorNameAddress', 'isUsualDoctor',
      'totalIncapacityFrom', 'totalIncapacityTo', 'partialIncapacityFrom', 'partialIncapacityTo',
      'otherInsurerName', 'otherInsurerAddress', 'otherInsurerPolicyNumber',
    ]);
  });

  it.each(required.map(f => f.key))('neither page submits without %s', async key => {
    const answers = everything(formId);
    delete answers[key];
    expect(await send('legacy', formId, answers)).toBeNull();
    expect(await send('engine', formId, answers)).toBeNull();
  });
});

describe('both pages accept and refuse the same values', () => {
  const formId: SmartClaimFormId = 'smart-students-protection-claim';
  const today = daysFromToday(0);
  const tomorrow = daysFromToday(1);

  const cases: [string, SmartAnswers, 'accepted' | 'refused'][] = [
    ['a local phone number', { phone: '08030000001' }, 'accepted'],
    ['a phone number with brackets and dashes', { phone: '0(803) 000-0001' }, 'accepted'],
    ['a phone number with too few digits', { phone: '0803 123' }, 'refused'],
    ['a phone number that starts with neither + nor 0', { phone: '8030000001234' }, 'refused'],
    ['a phone number with letters', { phone: '0803000000a' }, 'refused'],
    ['an email without a dot after the @', { email: 'adaeze@example' }, 'refused'],
    ['an email without an @', { email: 'adaeze.example.com' }, 'refused'],
    ['a cover period that starts today', { periodOfCoverFrom: today }, 'accepted'],
    ['a cover period that starts tomorrow', { periodOfCoverFrom: tomorrow }, 'refused'],
    ['a cover period that already ended', { periodOfCoverTo: '2026-02-01' }, 'accepted'],
    ['an accident today', { accidentDate: today }, 'accepted'],
    ['an accident tomorrow', { accidentDate: tomorrow }, 'refused'],
    ['total incapacity starting tomorrow', { totalIncapacityFrom: tomorrow }, 'refused'],
    ['partial incapacity starting tomorrow', { partialIncapacityFrom: tomorrow }, 'refused'],
    ['incapacity ending in the future', { totalIncapacityTo: daysFromToday(60), partialIncapacityTo: daysFromToday(90) }, 'accepted'],
    ['a witness with no name', { witnesses: [{ name: '', address: '4 Allen Avenue' }] }, 'refused'],
    ['a witness with no address', { witnesses: [{ name: 'Tunde Bakare', address: '' }] }, 'refused'],
    ['the data privacy box left unticked', { agreeToDataPrivacy: false }, 'refused'],
    ['the declaration box left unticked', { declarationTrue: false }, 'refused'],
  ];

  it.each(cases)('%s', async (_name, change, outcome) => {
    const answers = { ...everything(formId), ...change };
    const legacy = await send('legacy', formId, answers);
    const engine = await send('engine', formId, answers);
    expect({ legacy: legacy ? 'accepted' : 'refused', engine: engine ? 'accepted' : 'refused' })
      .toEqual({ legacy: outcome, engine: outcome });
    if (outcome === 'accepted') expectSamePayload(legacy, engine);
  });
});

/**
 * Where the two pages do NOT behave the same. Both are about spaces at the edge of an answer and
 * neither changes what is stored for an answer both pages take. Recorded in redesign/HANDOFF.md.
 */
describe('known differences', () => {
  const formId: SmartClaimFormId = 'smart-students-protection-claim';

  it('an answer of only spaces: the old page took it as an answer, the engine asks for one', async () => {
    const answers = { ...everything(formId), policyNumber: '   ' };
    expect((await send('legacy', formId, answers))?.body.formData.policyNumber).toBe('   ');
    expect(await send('engine', formId, answers)).toBeNull();
  });

  it('a phone number typed after a space: the old page refused it, the engine takes it as typed', async () => {
    const answers = { ...everything(formId), phone: ' 08030000001' };
    expect(await send('legacy', formId, answers)).toBeNull();
    expect((await send('engine', formId, answers))?.body.formData.phone).toBe(' 08030000001');
  });
});
