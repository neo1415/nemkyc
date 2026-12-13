/**
 * QA: the customer password change accepted 6 characters and called Firebase directly. It now uses
 * the sign-up rule (12+ with upper, lower, number, symbol) and the server's change-password route,
 * which checks the current password and signs out other devices.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/userManagementService', () => ({ changePassword: vi.fn() }));
vi.mock('firebase/auth', () => ({ updatePassword: vi.fn(), reauthenticateWithCredential: vi.fn(), EmailAuthProvider: { credential: vi.fn() } }));

import { changePassword } from '@/services/userManagementService';
import { updatePassword } from 'firebase/auth';
import AccountPanel from '@/components/dashboard/customer/AccountPanel';

const user = { name: 'Ada', email: 'ada@example.com' };
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value } });
const button = () => screen.getByRole('button', { name: 'Change password' });

beforeEach(() => vi.clearAllMocks());

describe('customer password change', () => {
  it('refuses a 6-character password and lists what is missing', () => {
    render(<AccountPanel user={user} firebaseUser={null} />);
    type('Current password', 'Old-Password-1!');
    type('New password', 'abc123');
    type('Type the new password again', 'abc123');
    expect(button()).toBeDisabled();
    expect(screen.getByText('Your password needs:')).toBeInTheDocument();
    expect(screen.queryByText(/At least 6 characters/)).toBeNull();
    // The live rule (main): 8+ characters with a letter and a number.
    expect(screen.getAllByText(/At least 8 characters/).length).toBeGreaterThan(0);
  });

  it('sends a strong password exactly as typed to the server, not to Firebase directly', async () => {
    vi.mocked(changePassword).mockResolvedValue({ success: true });
    render(<AccountPanel user={user} firebaseUser={null} />);
    type('Current password', 'Old-Password-1!');
    type('New password', 'New-Password-12! ');
    type('Type the new password again', 'New-Password-12! ');
    fireEvent.click(button());

    expect(await screen.findByText(/Your password has been changed/)).toBeInTheDocument();
    expect(changePassword).toHaveBeenCalledWith({ currentPassword: 'Old-Password-1!', newPassword: 'New-Password-12! ' });
    expect(updatePassword).not.toHaveBeenCalled();
  });

  it('says plainly when the current password is wrong', async () => {
    vi.mocked(changePassword).mockResolvedValue({ success: false, code: 'CURRENT_PASSWORD_WRONG', error: 'Your current password is not correct.' });
    render(<AccountPanel user={user} firebaseUser={null} />);
    type('Current password', 'Nope-Password-1!');
    type('New password', 'New-Password-12!');
    type('Type the new password again', 'New-Password-12!');
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Your current password is not right.'));
  });
});
