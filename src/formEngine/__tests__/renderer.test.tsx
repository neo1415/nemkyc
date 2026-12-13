import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FormRenderer } from '../react';
import type { FormSchema } from '..';

const schema: FormSchema = {
  id: 't', title: 'Test claim', category: 'claims', audience: 'any', route: '/t', collection: 't', authRequired: false,
  postSubmit: { emailToCustomer: true, emailToAdmins: true, pdfGenerated: false },
  declaration: { text: 'I declare this is true.', requiresSignature: true, requiresDate: false, checkboxes: [] },
  sections: [
    { id: 'you', title: 'About you', fields: [
      { key: 'name', label: 'Full name', type: 'text', required: true },
      { key: 'phone', label: 'Phone', type: 'phone', required: true, validation: { pattern: '^(\\+\\d{1,4}|0)[\\d\\s\\-\\(\\)]{9,}$', minDigits: 10 } },
    ] },
    { id: 'what', title: 'What happened', fields: [
      { key: 'injured', label: 'Was anyone injured?', type: 'yesno', required: true, options: [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] },
      { key: 'injuries', label: 'Describe the injuries', type: 'textarea', required: true, showWhen: { field: 'injured', op: 'eq', value: true } },
      { key: 'amount', label: 'Amount claimed', type: 'currency', required: false },
    ] },
    { id: 'declaration', title: 'Declaration', fields: [
      { key: 'agree', label: 'I agree', type: 'checkbox', required: true },
      { key: 'signature', label: 'Full name (signature)', type: 'signature', required: true },
    ] },
  ],
};

describe('FormRenderer', () => {
  it('walks steps, shows an error summary, reveals follow-ups and submits only visible answers', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onChange = vi.fn();
    render(<FormRenderer schema={schema} onSubmit={onSubmit} onChange={onChange} />);

    expect(screen.getByText('Step 1 of 4')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    const summary = screen.getByText('There are 2 things to fix').parentElement!;
    expect(within(summary).getByRole('button', { name: 'Enter Full name' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Full name'), 'Adaeze Okafor');
    await user.type(screen.getByLabelText('Phone'), '0803 12');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getAllByText(/Enter a phone number like|at least 10 digits/).length).toBeGreaterThan(0);
    await user.clear(screen.getByLabelText('Phone'));
    await user.type(screen.getByLabelText('Phone'), '0803 123 4567');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('heading', { name: 'What happened' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Describe the injuries')).not.toBeInTheDocument();
    await user.click(screen.getByLabelText('Yes'));
    await user.type(screen.getByLabelText('Describe the injuries'), 'Whiplash');
    await user.click(screen.getByLabelText('No'));
    expect(screen.queryByLabelText('Describe the injuries')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Amount claimed/)).toHaveAccessibleName('Amount claimed (optional)');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByText('I declare this is true.')).toBeInTheDocument();
    await user.click(screen.getByLabelText('I agree'));
    await user.type(screen.getByLabelText('Full name (signature)'), 'Adaeze Okafor');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('heading', { name: 'Check your answers' })).toBeInTheDocument();
    expect(screen.getByText('Not answered')).toBeInTheDocument(); // optional amount
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Adaeze Okafor', phone: '0803 123 4567', injured: 'false', agree: true, signature: 'Adaeze Okafor' });
    expect(onChange).toHaveBeenCalled();
  });

  it('keeps answers and shows a message when submit fails', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockRejectedValue(new Error('Network down. Your answers are saved.'));
    render(<FormRenderer schema={schema} initialStep={3}
      initialAnswers={{ name: 'A', phone: '08031234567', injured: 'false', agree: true, signature: 'A' }} onSubmit={onSubmit} />);
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByText('Network down. Your answers are saved.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Check your answers' })).toBeInTheDocument();
  });
});
