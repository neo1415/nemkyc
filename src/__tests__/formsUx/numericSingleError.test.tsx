import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import { FormField } from '@/components/forms/LegacyFields';
import { keepDigits, isIdentityNumberField } from '@/components/forms/digitsOnly';
import { FieldControl, isDigitsOnly } from '@/formEngine/react/FieldControl';
import type { Field } from '@/formEngine/types';

// Owner: "the person can type letters, then sees 'NIN must contain only numbers' AND 'NIN can
// only contain numbers' (two errors)".

const schema = yup.object({
  NIN: yup.string().required('NIN is required').matches(/^[0-9]+$/, 'NIN can only contain numbers').length(11, 'NIN must be exactly 11 digits'),
  accountNumber: yup.string().required().matches(/^\d+$/, 'Account number must contain only numbers'),
  accountNumber2: yup.string().matches(/^[\d-]*$/, 'Only numbers and dashes'),
});

function Form() {
  const methods = useForm({ resolver: yupResolver(schema), mode: 'onChange', defaultValues: { NIN: '', accountNumber: '', accountNumber2: '' } });
  return (
    <FormProvider {...methods}>
      <FormField name="NIN" label="NIN" required />
      <FormField name="accountNumber" label="Account number" required digitsOnly />
      <FormField name="accountNumber2" label="Second account number" />
      <button onClick={() => methods.trigger()}>check</button>
    </FormProvider>
  );
}

describe('number-only fields', () => {
  it('keeps only digits and the length', () => {
    expect(keepDigits('12a3-4 5', 4)).toBe('1234');
    expect(keepDigits('٣12x')).toBe('12');
    expect(isIdentityNumberField('directors.0.NINNumber')).toBe(true);
    expect(isIdentityNumberField('accountNumber')).toBe(false);
  });

  it('drops letters as they are typed in NIN, opens the number keypad, stops at 11', async () => {
    render(<Form />);
    const nin = screen.getByLabelText(/^NIN/) as HTMLInputElement;
    expect(nin).toHaveAttribute('inputmode', 'numeric');
    expect(nin).toHaveAttribute('maxlength', '11');
    await act(async () => { fireEvent.change(nin, { target: { value: '12ab3' } }); });
    expect(nin.value).toBe('123');
    await act(async () => { fireEvent.change(nin, { target: { value: '123456789012345' } }); });
    expect(nin.value).toBe('12345678901');
  });

  it('shows exactly one error for the field', async () => {
    render(<Form />);
    const nin = screen.getByLabelText(/^NIN/) as HTMLInputElement;
    await act(async () => { fireEvent.change(nin, { target: { value: '12x' } }); });
    await act(async () => { fireEvent.click(screen.getByText('check')); });
    expect(screen.queryByText(/only contain numbers/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/NIN must be exactly 11 digits/)).toHaveLength(1);
    expect(nin).toHaveAttribute('aria-describedby', 'NIN-error');
  });

  it('applies to account numbers only when their rule is digits only', async () => {
    render(<Form />);
    const first = screen.getByLabelText(/^Account number/) as HTMLInputElement;
    const second = screen.getByLabelText(/Second account number/) as HTMLInputElement;
    await act(async () => { fireEvent.change(first, { target: { value: '01a2' } }); });
    await act(async () => { fireEvent.change(second, { target: { value: '01-2' } }); });
    expect(first.value).toBe('012');
    expect(second.value).toBe('01-2');
  });
});

describe('number-only fields in the form engine', () => {
  const nin: Field = { key: 'nin', label: 'NIN', type: 'nin', required: true, validation: { pattern: '^\\d+$', maxLength: 11 } };
  it('knows which fields are digits only', () => {
    expect(isDigitsOnly(nin)).toBe(true);
    expect(isDigitsOnly({ key: 'a', label: 'A', type: 'accountNumber', required: true, validation: { pattern: '^[0-9]+$' } })).toBe(true);
    expect(isDigitsOnly({ key: 'b', label: 'B', type: 'accountNumber', required: false, validation: { pattern: '^[\\d\\-]*$' } })).toBe(false);
  });
  it('strips letters and shows one error line', () => {
    const onChange = vi.fn();
    render(<FieldControl field={nin} value="" onChange={onChange} answers={{}} error="NIN must be exactly 11 digits" />);
    fireEvent.change(screen.getByLabelText(/NIN/), { target: { value: '0801abc23' } });
    expect(onChange).toHaveBeenCalledWith('080123');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });
});
