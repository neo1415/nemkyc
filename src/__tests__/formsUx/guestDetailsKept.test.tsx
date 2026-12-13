import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { GuestIdentityProvider, useGuestIdentity } from '@/contexts/GuestIdentityContext';
import { GuestSenderLine } from '@/components/common/GuestSenderLine';
import { mismatchFieldPaths } from '@/hooks/useEnhancedFormSubmit';
import type { GuestIdentityResult } from '@/components/auth/GuestIdentityDialog';

// Owner: "If the submission fails verification, the person corrects the field and submits again —
// they get asked for name and email again. Keep what they entered and don't ask again".

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: vi.fn() }) }));

const results: Array<GuestIdentityResult | null> = [];

function Probe() {
  const { identifyGuest, setLastGuest } = useGuestIdentity();
  const last = useRef<GuestIdentityResult | null>(null);
  return (
    <>
      <button onClick={async () => { last.current = await identifyGuest!({ formLabel: 'Individual KYC' }); results.push(last.current); }}>submit</button>
      <button onClick={() => setLastGuest(last.current?.kind === 'guest' ? last.current.identity : null)}>sent</button>
      <GuestSenderLine />
    </>
  );
}

const fill = (name: string, email: string) => {
  fireEvent.change(screen.getByLabelText('Full name'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
};

describe('guest details for a submission', () => {
  it('asks once, keeps the answer for a retry, and can be changed', async () => {
    results.length = 0;
    render(<GuestIdentityProvider><Probe /></GuestIdentityProvider>);

    // First try: asked.
    await act(async () => { fireEvent.click(screen.getByText('submit')); });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await act(async () => { fill('Ada Obi', 'ada@example.com'); });
    await waitFor(() => expect(results).toHaveLength(1));
    expect(results[0]).toEqual({ kind: 'guest', identity: { name: 'Ada Obi', email: 'ada@example.com' } });

    // The check failed; they corrected the form and submit again: not asked.
    await act(async () => { fireEvent.click(screen.getByText('submit')); });
    await waitFor(() => expect(results).toHaveLength(2));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(results[1]).toEqual(results[0]);

    // Check your answers says who it is sent as, and lets them change it (prefilled).
    expect(screen.getByTestId('guest-sender')).toHaveTextContent('Sending as Ada Obi (ada@example.com)');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Change your name or email' })); });
    expect(screen.getByLabelText('Full name')).toHaveValue('Ada Obi');
    await act(async () => { fill('Ada N. Obi', 'ada@example.com'); });
    await waitFor(() => expect(screen.getByTestId('guest-sender')).toHaveTextContent('Ada N. Obi'));
  });

  it('asks again for the next form after one is sent, prefilled', async () => {
    results.length = 0;
    render(<GuestIdentityProvider><Probe /></GuestIdentityProvider>);
    await act(async () => { fireEvent.click(screen.getByText('submit')); });
    await act(async () => { fill('Ada Obi', 'ada@example.com'); });
    await waitFor(() => expect(results).toHaveLength(1));
    await act(async () => { fireEvent.click(screen.getByText('sent')); });
    expect(screen.queryByTestId('guest-sender')).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByText('submit')); });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Full name')).toHaveValue('Ada Obi');
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.com');
  });
});

describe('"Correct my details"', () => {
  it('goes to the form field behind the first detail that does not match', () => {
    expect(mismatchFieldPaths(['dateOfBirth', 'firstName'], { firstName: 'A', dateOfBirth: '1990-01-01' })).toEqual(['dateOfBirth', 'firstName']);
    expect(mismatchFieldPaths(['companyName'], { insured: 'Acme' })).toEqual(['insured']);
    expect(mismatchFieldPaths(['companyName'], { companyName: 'Acme' })).toEqual(['companyName']);
    expect(mismatchFieldPaths(['registrationDate'], { incorporationDate: 'x' })).toEqual(['incorporationDate']);
    expect(mismatchFieldPaths(undefined, {})).toEqual([]);
  });
});
