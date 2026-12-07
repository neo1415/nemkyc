import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { UseFormReturn } from 'react-hook-form';

// Audit L-04: the review dialog rendered the DatePicker's Date objects as React children, which
// throws "Objects are not valid as a React child" and replaces the page as the review opens.

vi.mock('../hooks/useAuthRequiredSubmit', () => ({
  useAuthRequiredSubmit: () => ({ handleSubmitWithAuth: vi.fn(), showSuccess: false, setShowSuccess: vi.fn(), isSubmitting: false }),
}));
vi.mock('../hooks/useFormDraft', () => ({ useFormDraft: () => ({ saveDraft: vi.fn(), clearDraft: vi.fn() }) }));
vi.mock('../services/fileService', () => ({ uploadFile: vi.fn() }));

// Stand in for the step-by-step form: fill the three dates as the DatePicker stores them, then finish.
vi.mock('../components/common/MultiStepForm', () => ({
  default: ({ onSubmit, formMethods }: { onSubmit: (data: unknown) => void; formMethods: UseFormReturn<Record<string, unknown>> }) => (
    <button
      type="button"
      onClick={() => {
        formMethods.setValue('periodOfCoverFrom', new Date(2026, 0, 1));
        formMethods.setValue('periodOfCoverTo', new Date(2026, 11, 31));
        formMethods.setValue('dateOfLoss', new Date(2026, 2, 13));
        onSubmit(formMethods.getValues());
      }}
    >
      Finish
    </button>
  ),
}));

import GoodsInTransitClaim from '../pages/claims/GoodsInTransitClaim';

describe('Goods in Transit review dialog', () => {
  it('shows the dates as text instead of crashing', async () => {
    render(<MemoryRouter><GoodsInTransitClaim /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));

    expect(await screen.findByText('Review Your Claim')).toBeInTheDocument();
    expect(screen.getByText('Period: 1 Jan 2026 to 31 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('Date: 13 Mar 2026')).toBeInTheDocument();
  });
});
