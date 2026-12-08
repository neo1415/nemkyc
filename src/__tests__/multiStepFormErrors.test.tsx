import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useForm, useFormContext } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import MultiStepForm from '../components/common/MultiStepForm';

// Audit U-04: an error on an earlier step only showed as a toast on the last step.

vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));

const schema = yup.object({ policyNumber: yup.string().required('Policy number is required'), signature: yup.string() });

function PolicyStep() {
  const { register, formState: { errors } } = useFormContext();
  return (
    <label>
      Policy number
      <input {...register('policyNumber')} />
      {errors.policyNumber && <span>{String(errors.policyNumber.message)}</span>}
    </label>
  );
}

function Form({ onSubmit }: { onSubmit: () => void }) {
  const formMethods = useForm({ resolver: yupResolver(schema), defaultValues: { policyNumber: '', signature: '' } });
  return (
    <MultiStepForm
      formMethods={formMethods}
      onSubmit={onSubmit}
      steps={[
        { id: 'policy', title: 'Policy', component: <PolicyStep /> },
        { id: 'declaration', title: 'Declaration', component: <p>Declaration step</p> },
      ]}
      stepFieldMappings={{ 0: ['policyNumber'], 1: ['signature'] }}
      // Like the Money Insurance form: a custom check that lets every step through.
      validateStep={async () => true}
    />
  );
}

describe('MultiStepForm final submit', () => {
  it('goes back to the step with the error and shows it next to the field', async () => {
    const onSubmit = vi.fn();
    render(<Form onSubmit={onSubmit} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Declaration step')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(screen.getByLabelText(/Policy number/)).toBeInTheDocument());
    expect(screen.getByText('Policy number is required')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
