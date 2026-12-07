import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ComponentType } from 'react';

// Audit U-04: the Smart claim forms never showed submit errors (409, 403, 500), and the CDD forms
// never showed the NIN/CAC mismatch. The dialog closed and the customer saw nothing.

const submit = vi.hoisted(() => ({
  isValidating: false,
  isSubmitting: false,
  showSummary: false,
  showSuccess: false,
  showError: true,
  errorMessage: 'We could not save your form. Please try again.',
  showLoading: false,
  loadingMessage: '',
  showVerificationMismatch: true,
  verificationMismatchData: { mismatches: ['Date of birth does not match'], warnings: [], identityType: 'CAC' as const },
  handleSubmit: () => {},
  setShowSummary: () => {},
  confirmSubmit: () => {},
  closeSuccess: () => {},
  closeError: () => {},
  closeVerificationMismatch: () => {},
  formData: null,
}));

vi.mock('../hooks/useEnhancedFormSubmit', () => ({ useEnhancedFormSubmit: () => submit }));
vi.mock('../hooks/useFormDraft', () => ({ useFormDraft: () => ({ saveDraft: vi.fn(), clearDraft: vi.fn(), loadDraft: vi.fn() }) }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: null, firebaseUser: null }) }));
vi.mock('../firebase/config', () => ({ auth: {}, db: {}, storage: {} }));
vi.mock('../services/fileService', () => ({ uploadFile: vi.fn() }));
vi.mock('../components/common/MultiStepForm', () => ({ default: () => null }));

const smartForms: Record<string, () => Promise<{ default: ComponentType }>> = {
  'Smart Artisan': () => import('../pages/claims/SmartArtisanProtectionClaim'),
  'Smart Generation Z': () => import('../pages/claims/SmartGenerationZProtectionClaim'),
  'Smart Motorist': () => import('../pages/claims/SmartMotoristProtectionClaim'),
  'Smart Students': () => import('../pages/claims/SmartStudentsProtectionClaim'),
  'Smart Traveller': () => import('../pages/claims/SmartTravellerProtectionClaim'),
};

const cddForms: Record<string, () => Promise<{ default: ComponentType }>> = {
  'Individual CDD': () => import('../pages/cdd/IndividualCDD'),
  'Corporate CDD': () => import('../pages/cdd/CorporateCDD'),
  'Agents CDD': () => import('../pages/cdd/AgentsCDD'),
  'Brokers CDD': () => import('../pages/cdd/BrokersCDD'),
  'Partners CDD': () => import('../pages/cdd/PartnersCDD'),
  'NAICOM Corporate CDD': () => import('../pages/cdd/NaicomCorporateCDD'),
  'NAICOM Partners CDD': () => import('../pages/cdd/NaicomPartnersCDD'),
};

async function renderForm(load: () => Promise<{ default: ComponentType }>) {
  const { default: Form } = await load();
  render(<MemoryRouter><Form /></MemoryRouter>);
}

describe('submit failures are shown', () => {
  it.each(Object.entries(smartForms))('%s shows the submit error', async (_name, load) => {
    await renderForm(load);
    expect(await screen.findByText(submit.errorMessage)).toBeInTheDocument();
  });

  it.each(Object.entries(cddForms))('%s shows the identity mismatch', async (_name, load) => {
    await renderForm(load);
    expect(await screen.findByText('Date of birth does not match')).toBeInTheDocument();
  });
});
