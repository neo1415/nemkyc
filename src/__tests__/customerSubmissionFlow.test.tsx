import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEnhancedFormSubmit } from '../hooks/useEnhancedFormSubmit';

const testState = vi.hoisted(() => ({
  user: null as null | { uid: string; email: string; displayName: string },
  firebaseUser: null as null | { getIdToken: ReturnType<typeof vi.fn> },
  navigate: vi.fn(),
  requestGuestIdentity: vi.fn(),
  setLastGuest: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: testState.user, firebaseUser: testState.firebaseUser }),
}));

vi.mock('../contexts/GuestIdentityContext', () => ({
  useGuestIdentity: () => ({ requestGuestIdentity: testState.requestGuestIdentity, setLastGuest: testState.setLastGuest }),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => testState.navigate };
});

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const successResponse = (body: unknown) => ({
  ok: true,
  status: 200,
  json: async () => body,
});

const ACCOUNT_BOUND_FORM_TYPES = [
  'Individual KYC',
  'Corporate KYC',
  'Individual NFIU',
  'Corporate NFIU',
  'Individual CDD',
  'Corporate CDD',
  'NAICOM Corporate CDD',
  'Partners CDD',
  'NAICOM Partners CDD',
  'Agents CDD',
  'Brokers CDD',
  'Motor Claim',
  'Farm Property and Produce Insurance Claim',
  'Fishery and Fish Farm Insurance Claim',
  'Livestock Insurance Claim',
  'Multi-Perils Crop Insurance Claim',
  'Poultry Claim',
  'Yield Index Insurance Claim',
  'Smart Artisan Protection Claim',
  'Smart Generation Z Protection Claim',
  'Smart Motorist Protection Claim',
  'Smart Students Protection Claim',
  'Smart Traveller Protection Claim',
  'NEM Home Protection Claim',
] as const;

const CDD_VERIFIED_DOCUMENT_FIELDS: Record<string, string[]> = {
  'Individual CDD': ['identification'],
  'Corporate CDD': ['cac', 'identification'],
  'NAICOM Corporate CDD': ['cac', 'identification', 'cacForm'],
  'Partners CDD': ['certificateOfIncorporation', 'directorId1', 'cacStatusReport'],
  'NAICOM Partners CDD': ['certificateOfIncorporation', 'directorId1', 'cacStatusReport', 'naicomLicenseCertificate'],
  'Agents CDD': ['agentId', 'naicomCertificate'],
  'Brokers CDD': ['Incorporation', 'identification'],
};

const verifiedDocumentState = (fields: readonly string[] = []) => Object.fromEntries(fields.flatMap(field => [
  [`${field}VerificationStatus`, 'verified'],
  [`${field}Verification`, { isMatch: true }],
]));

const authenticate = () => {
  testState.user = { uid: 'user-123', email: 'customer@example.com', displayName: 'Test Customer' };
  testState.firebaseUser = { getIdToken: vi.fn().mockResolvedValue('fresh-firebase-token') };
};

const ENHANCED_CLAIM_TYPES = ACCOUNT_BOUND_FORM_TYPES.filter(formType => formType.includes('Claim'));

describe('account-bound customer submission flow', () => {
  beforeEach(() => {
    sessionStorage.clear();
    testState.user = null;
    testState.firebaseUser = null;
    testState.navigate.mockReset();
    testState.requestGuestIdentity.mockReset();
    testState.requestGuestIdentity.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each(ACCOUNT_BOUND_FORM_TYPES)(
    'asks a guest for their identity on %s and submits nothing when they dismiss the dialog',
    async formType => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const requiredDocuments = CDD_VERIFIED_DOCUMENT_FIELDS[formType];
      const submittedData = {
        emailAddress: 'customer@example.com',
        verified: true,
        ...verifiedDocumentState(requiredDocuments),
      };

      const { result } = renderHook(() => useEnhancedFormSubmit({
        formType,
        verificationData: { isVerified: true },
      }));

      await act(async () => { await result.current.handleSubmit(submittedData); });
      expect(result.current.showSummary).toBe(true);
      await act(async () => { await result.current.confirmSubmit(); });

      expect(testState.requestGuestIdentity).toHaveBeenCalledWith({ formLabel: formType });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(result.current.showSuccess).toBe(false);
      expect(testState.navigate).not.toHaveBeenCalledWith('/auth/signin');
    },
  );

  it('submits as a guest with the captured identity and no bearer token', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => (
      String(url).includes('/csrf-token')
        ? successResponse({ csrfToken: 'csrf-token' })
        : successResponse({ success: true, ticketId: 'CDD-1' })
    ));
    vi.stubGlobal('fetch', fetchMock);
    testState.requestGuestIdentity.mockResolvedValue({
      kind: 'guest',
      identity: { name: 'Ada Obi', email: 'ada@example.com' },
    });
    const formType = 'Individual CDD';
    const submittedData = {
      emailAddress: 'ada@example.com',
      verified: true,
      ...verifiedDocumentState(CDD_VERIFIED_DOCUMENT_FIELDS[formType]),
    };

    const { result } = renderHook(() => useEnhancedFormSubmit({
      formType,
      verificationData: { isVerified: true },
    }));
    await act(async () => { await result.current.handleSubmit(submittedData); });
    await act(async () => { await result.current.confirmSubmit(); });

    const submitCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/submit-form'));
    expect(submitCalls).toHaveLength(1);
    const [, init] = submitCalls[0];
    expect((init!.headers as Record<string, string>).Authorization).toBeUndefined();
    const body = JSON.parse(init!.body as string);
    expect(body.guest).toEqual({ name: 'Ada Obi', email: 'ada@example.com' });
    expect(body.userEmail).toBe('ada@example.com');
    expect(body.userUid).toBeUndefined();
    expect(result.current.showSuccess).toBe(true);
    // The "form sent" screen offers this guest an optional account.
    expect(testState.setLastGuest).toHaveBeenCalledWith({ name: 'Ada Obi', email: 'ada@example.com' });
    expect(sessionStorage.getItem('pendingSubmission')).toBeNull();
  });

  // Audit L-01: the registration wall. The same email can submit as a guest again and again;
  // nothing asks for a password, and the dialog is shown once per submission.
  it('lets the same guest email submit a second time without signing in', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => (
      String(url).includes('/csrf-token')
        ? successResponse({ csrfToken: 'csrf-token' })
        : successResponse({ success: true, ticketId: 'CDD-2' })
    ));
    vi.stubGlobal('fetch', fetchMock);
    testState.requestGuestIdentity.mockResolvedValue({
      kind: 'guest',
      identity: { name: 'Ada Obi', email: 'ada@example.com' },
    });
    const formType = 'Individual CDD';
    const submittedData = {
      emailAddress: 'ada@example.com',
      verified: true,
      ...verifiedDocumentState(CDD_VERIFIED_DOCUMENT_FIELDS[formType]),
    };

    for (const attempt of [1, 2]) {
      const { result, unmount } = renderHook(() => useEnhancedFormSubmit({
        formType,
        verificationData: { isVerified: true },
      }));
      await act(async () => { await result.current.handleSubmit(submittedData); });
      await act(async () => { await result.current.confirmSubmit(); });

      expect(result.current.showSuccess).toBe(true);
      expect(result.current.showError).toBe(false);
      expect(testState.requestGuestIdentity).toHaveBeenCalledTimes(attempt);
      expect(testState.requestGuestIdentity).toHaveBeenLastCalledWith({ formLabel: formType });
      unmount();
    }
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/submit-form'))).toHaveLength(2);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('account-status'))).toBe(false);
  });

  it('automatically resumes a pending submission after authentication', async () => {
    sessionStorage.setItem('pendingSubmission', JSON.stringify({
      formType: 'Corporate CDD',
      formData: { companyName: 'Example Limited', emailAddress: 'form@example.com' },
      timestamp: Date.now(),
    }));
    testState.user = {
      uid: 'firebase-user-123',
      email: 'account@example.com',
      displayName: 'Account Owner',
    };
    testState.firebaseUser = { getIdToken: vi.fn().mockResolvedValue('fresh-firebase-token') };

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(successResponse({ csrfToken: 'csrf-token' }))
      .mockResolvedValueOnce(successResponse({ success: true, ticketId: 'CDD-123' }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Corporate CDD' }));

    await waitFor(() => expect(result.current.showSuccess).toBe(true), { timeout: 5000 });
    expect(result.current.ticketId).toBe('CDD-123');
    expect(sessionStorage.getItem('pendingSubmission')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const submittedBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(submittedBody).toMatchObject({
      formType: 'Corporate CDD',
      userEmail: 'account@example.com',
      userUid: 'firebase-user-123',
    });
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer fresh-firebase-token');
  });

  it.each(ENHANCED_CLAIM_TYPES)(
    'submits authenticated %s end to end through the shared endpoint',
    async formType => {
      authenticate();
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(successResponse({ csrfToken: 'csrf-token' }))
        .mockResolvedValueOnce(successResponse({ success: true, ticketId: 'CLM-123' }));
      vi.stubGlobal('fetch', fetchMock);
      const { result } = renderHook(() => useEnhancedFormSubmit({ formType }));

      await act(async () => { await result.current.handleSubmit({ policyNumber: 'POL-123' }); });
      expect(result.current.showSummary).toBe(true);
      await act(async () => { await result.current.confirmSubmit(); });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][0]).toContain('/api/submit-form');
      expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer fresh-firebase-token');
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ formType });
      expect(result.current.showSuccess).toBe(true);
      // The success window shows the reference the server gave the submission.
      expect(result.current.ticketId).toBe('CLM-123');
    },
  );

  it('blocks an Individual CDD summary when the identity document definitively mismatches', async () => {
    const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Individual CDD' }));

    await act(async () => {
      await result.current.handleSubmit({
        NINNumber: '12345678901',
        identification: { name: 'nin.pdf' },
        identificationVerificationStatus: 'failed',
        identificationVerification: {
          isMatch: false,
          mismatches: [{ field: 'lastName', reason: 'Surname on the document is OKAFOR, form says OBI', isCritical: true }],
        },
      });
    });

    expect(result.current.showSummary).toBe(false);
    expect(result.current.showError).toBe(true);
    expect(result.current.errorMessage).toContain('does not match');
    expect(result.current.errorMessage).toContain('OKAFOR');
  });

  it('waits while the identity document is still being checked', async () => {
    const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Individual CDD' }));

    await act(async () => {
      await result.current.handleSubmit({
        NINNumber: '12345678901',
        identification: { name: 'nin.pdf' },
        identificationVerificationStatus: 'processing',
      });
    });

    expect(result.current.showSummary).toBe(false);
    expect(result.current.errorMessage).toContain('still checking');
  });

  it('still requires the document itself to be attached', async () => {
    const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Individual CDD' }));

    await act(async () => {
      await result.current.handleSubmit({ NINNumber: '12345678901' });
    });

    expect(result.current.showSummary).toBe(false);
    expect(result.current.errorMessage).toContain('Please upload');
  });

  it.each(['inconclusive', undefined])(
    'never blocks the customer when verification could not complete (status %s): flags for review instead',
    async status => {
      const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Individual CDD' }));

      await act(async () => {
        await result.current.handleSubmit({
          NINNumber: '12345678901',
          identification: { name: 'nin.pdf' },
          ...(status ? { identificationVerificationStatus: status } : {}),
        });
      });

      expect(result.current.showError).toBe(false);
      expect(result.current.showSummary).toBe(true);
      expect(result.current.formData.reviewRequired).toBe(true);
      expect(result.current.formData.identificationReviewRequired).toBe(true);
      expect(result.current.formData.reviewReasons[0]).toMatch(/means of identification: automatic check/);
    },
  );

  const CDD_VERIFICATION_CASES = [
    { formType: 'Individual CDD', documents: ['identification'], identityType: 'NIN', data: { NINNumber: '12345678901', firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '1990-05-15', gender: 'Female' } },
    { formType: 'Agents CDD', documents: ['agentId', 'naicomCertificate'], identityType: 'NIN', data: { NINNumber: '12345678901', firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '1990-05-15', gender: 'Female' } },
    { formType: 'Corporate CDD', documents: ['cac', 'identification'], identityType: 'CAC', data: { cacNumber: 'RC123456', companyName: 'Example Limited', dateOfIncorporationRegistration: '2020-01-15', registeredCompanyAddress: '1 Marina Road Lagos' } },
    { formType: 'NAICOM Corporate CDD', documents: ['cac', 'identification', 'cacForm'], identityType: 'CAC', data: { cacNumber: 'RC123456', companyName: 'Example Limited', dateOfIncorporationRegistration: '2020-01-15', registeredCompanyAddress: '1 Marina Road Lagos' } },
    { formType: 'Partners CDD', documents: ['certificateOfIncorporation', 'directorId1', 'cacStatusReport'], identityType: 'CAC', data: { incorporationNumber: 'RC123456', companyName: 'Example Limited', incorporationDate: '2020-01-15', registeredAddress: '1 Marina Road Lagos' } },
    { formType: 'NAICOM Partners CDD', documents: ['certificateOfIncorporation', 'directorId1', 'cacStatusReport', 'naicomLicenseCertificate'], identityType: 'CAC', data: { incorporationNumber: 'RC123456', companyName: 'Example Limited', incorporationDate: '2020-01-15', registeredAddress: '1 Marina Road Lagos' } },
    { formType: 'Brokers CDD', documents: ['Incorporation', 'identification'], identityType: 'CAC', data: { incorporationNumber: 'RC123456', companyName: 'Example Limited', dateOfIncorporationRegistration: '2020-01-15', companyAddress: '1 Marina Road Lagos' } },
  ] as const;

  it.each(CDD_VERIFICATION_CASES)(
    'verifies identity before submitting $formType',
    async ({ formType, documents, identityType, data }) => {
      authenticate();
      const verificationResponse = identityType === 'NIN'
        ? { status: true, data: { firstName: 'Ada', surname: 'Okafor', birthdate: '1990-05-15', gender: 'Female' } }
        : { status: true, data: { name: 'Example Limited', registrationDate: '2020-01-15', address: '1 Marina Road Lagos' } };
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(successResponse(verificationResponse))
        .mockResolvedValueOnce(successResponse({ csrfToken: 'csrf-token' }))
        .mockResolvedValueOnce(successResponse({ success: true, ticketId: 'CDD-123' }));
      vi.stubGlobal('fetch', fetchMock);

      const { result } = renderHook(() => useEnhancedFormSubmit({ formType }));
      await act(async () => {
        await result.current.handleSubmit({
          ...data,
          ...verifiedDocumentState(documents),
        });
      });
      expect(result.current.showSummary).toBe(true);

      await act(async () => { await result.current.confirmSubmit(); });

      expect(fetchMock.mock.calls[0][0]).toContain(identityType === 'NIN' ? '/api/autofill/verify-nin' : '/api/autofill/verify-cac');
      expect(fetchMock.mock.calls[2][0]).toContain('/api/submit-form');
      expect(result.current.showSuccess).toBe(true);
    },
  );

  const individualCdd = {
    NINNumber: '12345678901', firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '1990-05-15', gender: 'Female',
    ...verifiedDocumentState(['identification']),
  };

  it('sends what the customer typed and relies on the server verdict (no registry data needed)', async () => {
    authenticate();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(successResponse({ status: true, match: { matches: true, mismatches: [], warnings: [] } }))
      .mockResolvedValueOnce(successResponse({ csrfToken: 'csrf-token' }))
      .mockResolvedValueOnce(successResponse({ success: true, ticketId: 'ICD-1' }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Individual CDD' }));
    await act(async () => { await result.current.handleSubmit({ ...individualCdd }); });
    await act(async () => { await result.current.confirmSubmit(); });

    const checkBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(checkBody.match).toEqual({ firstName: 'Ada', lastName: 'Okafor', dateOfBirth: '1990-05-15', gender: 'Female' });
    const submitted = JSON.parse(fetchMock.mock.calls[2][1].body).formData;
    // Audit S-08: the browser claims nothing about verification; the server decides and records it.
    expect(submitted.verified).toBeUndefined();
    expect(submitted.verificationData).toBeUndefined();
    expect(result.current.showSuccess).toBe(true);
  });

  it('submits for manual review when a detail could not be compared (nothing for the customer to fix)', async () => {
    authenticate();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(successResponse({
        status: true,
        match: { matches: false, mismatches: [], warnings: [], fields: [], inconclusive: ['The NIN record has no readable date of birth.'] },
      }))
      .mockResolvedValueOnce(successResponse({ csrfToken: 'csrf-token' }))
      .mockResolvedValueOnce(successResponse({ success: true, ticketId: 'ICD-3' }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Individual CDD' }));
    await act(async () => { await result.current.handleSubmit({ ...individualCdd }); });
    await act(async () => { await result.current.confirmSubmit(); });

    const submitted = JSON.parse(fetchMock.mock.calls[2][1].body).formData;
    expect(submitted.reviewRequired).toBe(true);
    expect(submitted.verified).toBeUndefined();
    expect(result.current.showVerificationMismatch).toBe(false);
    expect(result.current.showSuccess).toBe(true);
  });

  it('stops on a server-reported mismatch and submits nothing', async () => {
    authenticate();
    const fetchMock = vi.fn().mockResolvedValueOnce(successResponse({
      status: true,
      match: { matches: false, mismatches: ['The first name you entered does not match'], warnings: [] },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Individual CDD' }));
    await act(async () => { await result.current.handleSubmit({ ...individualCdd }); });
    await act(async () => { await result.current.confirmSubmit(); });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.showVerificationMismatch).toBe(true);
    expect(result.current.showSuccess).toBe(false);
  });

  it.each([
    ['a provider outage', { ok: false, status: 502, json: async () => ({ status: false }) }],
    ['a rate limit', { ok: false, status: 429, json: async () => ({ code: 'RATE_LIMITED' }) }],
  ])('still saves the submission, flagged for review, after %s', async (_label, failedCheck) => {
    authenticate();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(failedCheck)
      .mockResolvedValueOnce(successResponse({ csrfToken: 'csrf-token' }))
      .mockResolvedValueOnce(successResponse({ success: true, ticketId: 'ICD-2' }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Individual CDD' }));
    await act(async () => { await result.current.handleSubmit({ ...individualCdd }); });
    await act(async () => { await result.current.confirmSubmit(); });

    expect(fetchMock.mock.calls[2][0]).toContain('/api/submit-form');
    const submitted = JSON.parse(fetchMock.mock.calls[2][1].body).formData;
    expect(submitted.reviewRequired).toBe(true);
    expect(submitted.verified).toBeUndefined();
    expect(submitted.reviewReasons.join(' ')).toMatch(/NIN check not completed/);
    expect(result.current.showError).toBe(false);
    expect(result.current.showSuccess).toBe(true);
  });

  it('verifies and matches NIN data before an authenticated Individual KYC submission', async () => {
    testState.user = {
      uid: 'firebase-user-123', email: 'ada@example.com', displayName: 'Ada Okafor'
    };
    testState.firebaseUser = { getIdToken: vi.fn().mockResolvedValue('fresh-firebase-token') };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(successResponse({
        status: true,
        data: { firstName: 'Ada', surname: 'Okafor', birthdate: '1990-05-15', gender: 'Female' },
      }))
      .mockResolvedValueOnce(successResponse({ csrfToken: 'csrf-token' }))
      .mockResolvedValueOnce(successResponse({ success: true }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Individual KYC' }));
    await act(async () => { await result.current.handleSubmit({
      NIN: '12345678901', firstName: 'Ada', lastName: 'Okafor',
      dateOfBirth: new Date('1990-05-15T00:00:00.000Z'), gender: 'Female'
    }); });
    await act(async () => { await result.current.confirmSubmit(); });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toContain('/api/autofill/verify-nin');
    expect(fetchMock.mock.calls[2][0]).toContain('/api/submit-form');
    expect(result.current.showSuccess).toBe(true);
  });

  it('verifies and matches CAC data before an authenticated Corporate KYC submission', async () => {
    testState.user = {
      uid: 'firebase-user-123', email: 'company@example.com', displayName: 'Company Owner'
    };
    testState.firebaseUser = { getIdToken: vi.fn().mockResolvedValue('fresh-firebase-token') };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(successResponse({
        status: true,
        data: {
          name: 'Example Manufacturing Limited',
          registrationDate: '2020-01-15',
          address: '1 Marina Road Lagos',
        },
      }))
      .mockResolvedValueOnce(successResponse({ csrfToken: 'csrf-token' }))
      .mockResolvedValueOnce(successResponse({ success: true }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Corporate KYC' }));
    await act(async () => { await result.current.handleSubmit({
      cacNumber: 'RC123456', insured: 'Example Manufacturing Limited',
      dateOfIncorporationRegistration: new Date('2020-01-15T00:00:00.000Z'),
      officeAddress: '1 Marina Road Lagos'
    }); });
    await act(async () => { await result.current.confirmSubmit(); });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toContain('/api/autofill/verify-cac');
    expect(fetchMock.mock.calls[2][0]).toContain('/api/submit-form');
    expect(result.current.showSuccess).toBe(true);
  });

  it('keeps the pending payload when resumed NIN verification needs customer review', async () => {
    sessionStorage.setItem('pendingSubmission', JSON.stringify({
      formType: 'Individual KYC',
      formData: {
        NIN: '12345678901', firstName: 'Daniel', lastName: 'Oyeniyi',
        identityDocument: 'https://storage.example/nin-document.jpg',
      },
      timestamp: Date.now(),
      resumeState: 'ready',
    }));
    testState.user = {
      uid: 'firebase-user-123', email: 'daniel@example.com', displayName: 'Daniel Oyeniyi'
    };
    testState.firebaseUser = { getIdToken: vi.fn().mockResolvedValue('fresh-firebase-token') };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(successResponse({
      status: true,
      data: { firstName: 'Jane', lastName: 'Smith' },
    })));

    const { result } = renderHook(() => useEnhancedFormSubmit({ formType: 'Individual KYC' }));

    await waitFor(() => expect(result.current.showVerificationMismatch).toBe(true), { timeout: 5000 });
    const pending = JSON.parse(sessionStorage.getItem('pendingSubmission')!);
    expect(pending.resumeState).toBe('needs-review');
    expect(pending.formData.identityDocument).toBe('https://storage.example/nin-document.jpg');
  });
});
