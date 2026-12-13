import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import MultiStepForm from '@/components/common/MultiStepForm';
import FormSummaryDialog from '@/components/common/FormSummaryDialog';
import { FormField } from '@/components/forms/LegacyFields';
import { withChangeLinks } from '@/components/common/reviewChangeLinks';
import { FormRenderer } from '@/formEngine/react/FormRenderer';
import type { FormSchema } from '@/formEngine/types';

vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));
Object.defineProperty(window, 'scrollTo', { value: vi.fn(), writable: true, configurable: true });

// Owner: "each section/answer gets a Change link that takes the person to that step with the
// field focused, and a way to return straight to the review after editing".

function Page({ onSent }: { onSent: (data: Record<string, unknown>) => void }) {
  const formMethods = useForm({ defaultValues: { firstName: 'Ada', lastName: 'Obi', emailAddress: 'ada@example.com' } });
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Record<string, string> | null>(null);
  return (
    <>
      <MultiStepForm
        formMethods={formMethods}
        onSubmit={(values: Record<string, string>) => { setData(values); setOpen(true); }}
        steps={[
          {
            id: 'personal', title: 'Personal details', component: (
              <div>
                <FormField name="firstName" label="First Name" required />
                <FormField name="lastName" label="Last Name" required />
              </div>
            ),
          },
          { id: 'contact', title: 'Contact', component: <FormField name="emailAddress" label="Email" required /> },
        ]}
      />
      <FormSummaryDialog
        open={open}
        onOpenChange={setOpen}
        formData={data}
        formType="Test form"
        isSubmitting={false}
        onConfirm={() => onSent(data ?? {})}
        renderSummary={(d) => (
          <div className="space-y-4">
            <div className="border rounded-lg p-4">
              <h3>Personal Information</h3>
              <div>
                <span>First Name:</span>
                <p>{d.firstName}</p>
              </div>
              <div>
                <span>Last Name:</span>
                <p>{d.lastName}</p>
              </div>
            </div>
            <div className="border rounded-lg p-4">
              <h3>Contact</h3>
              <div><span>Email:</span><p>{d.emailAddress}</p></div>
            </div>
          </div>
        )}
      />
    </>
  );
}

describe('Change links on Check your answers (hand-written forms)', () => {
  it('goes to the question, focused, and back to the review after editing', async () => {
    const onSent = vi.fn();
    render(<Page onSent={onSent} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /continue/i })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /submit/i })); });
    const dialog = await screen.findByRole('dialog');
    // One per section and one per answer that matches a question.
    expect(within(dialog).getAllByTestId('review-change')).toHaveLength(5);

    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Change Last Name' })); });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'Personal details' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText(/Last Name/)).toHaveFocus());

    fireEvent.change(screen.getByLabelText(/Last Name/), { target: { value: 'Okafor' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back to check your answers' })); });
    const again = await screen.findByRole('dialog');
    expect(within(again).getByText('Okafor')).toBeInTheDocument();
    // The way back is offered only while changing something.
    expect(screen.queryByTestId('return-to-review')).not.toBeInTheDocument();
  });

  it('section Change goes to the step whose question appears in the section', async () => {
    render(<Page onSent={vi.fn()} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /continue/i })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /submit/i })); });
    const dialog = await screen.findByRole('dialog');
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Change Personal Information' })); });
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Personal details' })).toHaveFocus());
  });

  it('leaves a review alone when no form frame is on the page', () => {
    const tree = <div><h3>Title</h3><span>First Name:</span><p>Ada</p></div>;
    expect(withChangeLinks(tree, [], () => {})).toBe(tree);
  });
});

const schema: FormSchema = {
  id: 'demo', title: 'Demo', category: 'other', audience: 'any', route: '/forms/demo', collection: 'demo', authRequired: false,
  sections: [
    { id: 'you', title: 'About you', fields: [
      { key: 'fullName', label: 'Full name', type: 'text', required: true },
      { key: 'phone', label: 'Phone', type: 'text', required: false },
    ] },
    { id: 'more', title: 'More', fields: [{ key: 'notes', label: 'Notes', type: 'text', required: false }] },
  ],
  postSubmit: { emailToCustomer: false, emailToAdmins: false, pdfGenerated: false },
};

describe('Change links on Check your answers (form engine)', () => {
  it('has a Change link per answer that focuses the question, and a way back', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<FormRenderer schema={schema} initialAnswers={{ fullName: 'Ada Obi', phone: '0803', notes: 'x' }} initialStep={2} onSubmit={onSubmit} />);
    expect(screen.getByRole('heading', { name: 'Check your answers' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change Phone' }));
    await waitFor(() => expect(screen.getByLabelText(/Phone/)).toHaveFocus());
    fireEvent.change(screen.getByLabelText(/Phone/), { target: { value: '08031234567' } });
    fireEvent.click(screen.getByRole('button', { name: 'Back to check your answers' }));
    expect(screen.getByRole('heading', { name: 'Check your answers' })).toBeInTheDocument();
    expect(screen.getByText('08031234567')).toBeInTheDocument();
  });
});
