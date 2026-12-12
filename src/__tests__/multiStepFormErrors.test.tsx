import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useForm, useFormContext } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import MultiStepForm from '../components/common/MultiStepForm';
import { fieldLabel, plainErrorMessage, stepRendersField } from '../components/common/multiStepFormHelpers';
import { toast } from '@/hooks/use-toast';

// Audit U-04: an error on an earlier step only showed as a toast on the last step.

vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));

const schema = yup.object({
  policyNumber: yup.string().required('Policy number is required'),
  // Validated but, like Individual KYC's expiry date before the fix, on no step's field list.
  expiryDate: yup.string().test('future', 'The expiry date must be in the future', (v) => !v || v > '2026-01-01'),
  // A rule without its own message: yup's default names the field by its code name.
  policeEscort: yup.string().oneOf(['yes', 'no']),
  signature: yup.string(),
});

function Field({ name, label }: { name: string; label: string }) {
  const { register, formState: { errors } } = useFormContext();
  return (
    <label>
      {label}
      <input {...register(name)} aria-invalid={errors[name] ? true : undefined} />
      {errors[name] && <span>{String(errors[name]?.message)}</span>}
    </label>
  );
}

function PolicyStep() {
  return <Field name="policyNumber" label="Policy number" />;
}

function Form({ onSubmit, defaults = {}, validateStep = async () => true }: {
  onSubmit: () => void;
  defaults?: Record<string, string>;
  validateStep?: (stepId: string) => Promise<boolean>;
}) {
  const formMethods = useForm({
    resolver: yupResolver(schema),
    defaultValues: { policyNumber: '', expiryDate: '', policeEscort: 'yes', signature: '', ...defaults },
  });
  return (
    <MultiStepForm
      formMethods={formMethods}
      onSubmit={onSubmit}
      steps={[
        {
          id: 'policy',
          title: 'Policy',
          component: (
            <div>
              <PolicyStep />
              <Field name="expiryDate" label="Expiry date" />
            </div>
          ),
        },
        { id: 'declaration', title: 'Declaration', component: <p>Declaration step</p> },
      ]}
      stepFieldMappings={{ 0: ['policyNumber'], 1: ['signature', 'policeEscort'] }}
      // Like the Money Insurance form: a custom check that lets every step through.
      validateStep={validateStep}
    />
  );
}

describe('MultiStepForm step checks', () => {
  it("checks the step's listed fields even when the form adds its own step check", async () => {
    const validateStep = vi.fn(async () => true);
    render(<Form onSubmit={vi.fn()} validateStep={validateStep} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Policy number is required')).toBeInTheDocument();
    expect(screen.queryByText('Declaration step')).not.toBeInTheDocument();
    expect(validateStep).not.toHaveBeenCalled();
  });
});

describe('MultiStepForm final submit', () => {
  it('goes back to the step that renders an unlisted field and shows the error next to it', async () => {
    const onSubmit = vi.fn();
    render(<Form onSubmit={onSubmit} defaults={{ policyNumber: 'P-1', expiryDate: '2020-05-01' }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Declaration step')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    expect(await screen.findByText('The expiry date must be in the future')).toBeInTheDocument();
    expect(screen.getByLabelText(/Expiry date/)).toHaveAttribute('aria-invalid', 'true');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('never shows a code name such as policeEscort to the customer', async () => {
    const onSubmit = vi.fn();
    vi.mocked(toast).mockClear();
    render(<Form onSubmit={onSubmit} defaults={{ policyNumber: 'P-1', policeEscort: 'maybe' }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Declaration step')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(toast).toHaveBeenCalled());
    const description = String(vi.mocked(toast).mock.calls.at(-1)?.[0]?.description);
    expect(description).toBe('Please choose an answer for police escort.');
    expect(description).not.toMatch(/policeEscort/);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('multiStepFormHelpers', () => {
  it('turns code names into words', () => {
    expect(fieldLabel('policeEscort')).toBe('police escort');
    expect(fieldLabel('accountOpeningDate2')).toBe('account opening date 2');
    expect(fieldLabel('NAICOMForm')).toBe('NAICOM form');
    expect(fieldLabel('directors.0.firstName')).toBe('first name (item 1)');
  });

  it("rewrites yup's own messages and leaves the form's messages alone", () => {
    expect(plainErrorMessage('policeEscort must be one of the following values: yes, no', 'policeEscort'))
      .toBe('Please choose an answer for police escort.');
    expect(plainErrorMessage('lossDate is a required field', 'lossDate')).toBe('Please fill in loss date.');
    expect(plainErrorMessage('directors[0].dob must be a `date` type, but the final value was: `Invalid Date`.', 'directors.0.dob'))
      .toBe('Please enter a valid date for dob (item 1).');
    expect(plainErrorMessage('Expiry date must be in the future', 'expiryDate')).toBe('Expiry date must be in the future');
  });

  it('finds the step that renders a field by its name prop', () => {
    const step = <div><section><input name="expiryDate" /></section></div>;
    expect(stepRendersField(step, 'expiryDate')).toBe(true);
    expect(stepRendersField(step, 'lossDate')).toBe(false);
    expect(stepRendersField(<div><input name="directors" /></div>, 'directors.0.firstName')).toBe(true);
  });
});
