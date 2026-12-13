/**
 * Adding staff: the dialog offers only the roles the signed-in person may add, asks before giving a
 * customer's account staff access, and offers to resend when the email did not go. Someone on a
 * temporary password sees only "Choose your own password" until they have chosen one.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/staffInvites', () => ({ addStaff: vi.fn(), resendTemporaryPassword: vi.fn(), setAccountDisabled: vi.fn() }));
vi.mock('../services/userManagementService', () => ({ changePassword: vi.fn() }));
vi.mock('../components/admin/ClaimAccessSelector', () => ({ ClaimAccessSelector: () => <div>claim access</div> }));

const auth = {
  user: null as null | { email: string; role: string; mustChangePassword?: boolean },
  loading: false,
  logout: vi.fn(),
  markPasswordChanged: vi.fn(),
};
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => auth }));

import { AddStaffDialog } from '../components/admin/AddStaffDialog';
import ForcedPasswordGate from '../components/auth/ForcedPasswordGate';
import PasswordResetPage from '../pages/auth/PasswordResetPage';
import { addStaff, resendTemporaryPassword } from '../services/staffInvites';
import { changePassword } from '../services/userManagementService';
import { forgetTemporaryPassword, holdTemporaryPassword } from '../utils/temporaryPasswordHandoff';
import { STAFF_DEPARTMENTS } from '../config/staffDepartments';

beforeEach(() => {
  vi.clearAllMocks();
  forgetTemporaryPassword();
  auth.user = null;
});

const fillDialog = (role: string) => {
  fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Ngozi Eze' } });
  fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'Ngozi.Eze@example.com ' } });
  fireEvent.change(screen.getByLabelText('Role'), { target: { value: role } });
  fireEvent.change(screen.getByLabelText('Department'), { target: { value: 'Compliance' } });
};

describe('Add staff dialog', () => {
  it('keeps the departments in one list', () => {
    expect(STAFF_DEPARTMENTS).toEqual(['Compliance', 'Claims', 'Underwriting', 'IT', 'Customer Service', 'Finance', 'Management', 'Other']);
  });

  it('offers an admin only the roles the server allows', () => {
    render(<AddStaffDialog open onClose={vi.fn()} onAdded={vi.fn()} allowedRoles={['claims', 'compliance']} />);
    const options = Array.from((screen.getByLabelText('Role') as HTMLSelectElement).options).map((o) => o.textContent);
    expect(options).toContain('Compliance');
    expect(options).toContain('Claims');
    expect(options.join(' ')).not.toMatch(/admin/i);
  });

  it('says what is missing and sends nothing', async () => {
    render(<AddStaffDialog open onClose={vi.fn()} onAdded={vi.fn()} allowedRoles={['compliance']} />);
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText('Enter their full name')).toBeInTheDocument();
    expect(screen.getByText('Enter their work email')).toBeInTheDocument();
    expect(addStaff).not.toHaveBeenCalled();
  });

  it('sends the invite and says when the temporary password runs out', async () => {
    vi.mocked(addStaff).mockResolvedValue({ ok: true, status: 201, emailSent: true, expiresAt: Date.UTC(2026, 11, 16, 13, 5), user: { uid: 'u1', email: 'ngozi.eze@example.com', role: 'compliance', department: 'Compliance', expiresAt: 0 } });
    const onAdded = vi.fn();
    render(<AddStaffDialog open onClose={vi.fn()} onAdded={onAdded} allowedRoles={['compliance', 'claims']} />);
    fillDialog('compliance');
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText('Invite sent')).toBeInTheDocument();
    expect(addStaff).toHaveBeenCalledWith({ fullName: 'Ngozi Eze', email: 'ngozi.eze@example.com', role: 'compliance', department: 'Compliance' });
    expect(screen.getByText(/works until/)).toBeInTheDocument();
    expect(onAdded).toHaveBeenCalled();
  });

  it('asks before giving a customer account staff access', async () => {
    vi.mocked(addStaff)
      .mockResolvedValueOnce({ ok: false, status: 409, code: 'EXISTING_ACCOUNT', existingName: 'Ngozi Eze', existingRole: 'default' })
      .mockResolvedValueOnce({ ok: true, status: 200, converted: true, emailSent: true });
    render(<AddStaffDialog open onClose={vi.fn()} onAdded={vi.fn()} allowedRoles={['compliance']} />);
    fillDialog('compliance');
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText('This email already has an account')).toBeInTheDocument();
    expect(screen.getByText(/signed up as a customer/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Give staff access' }));
    expect(await screen.findByText('Staff access given')).toBeInTheDocument();
    expect(vi.mocked(addStaff).mock.calls[1][0]).toMatchObject({ convertExisting: true });
  });

  it('shows an email that did not send and sends it again', async () => {
    vi.mocked(addStaff).mockResolvedValue({ ok: true, status: 201, emailSent: false, emailError: 'The mail server did not answer.', user: { uid: 'u1', email: 'ngozi.eze@example.com', role: 'compliance', department: 'Compliance', expiresAt: 0 } });
    vi.mocked(resendTemporaryPassword).mockResolvedValue({ ok: true, status: 200, emailSent: true, expiresAt: Date.now() + 72 * 3600e3 });
    render(<AddStaffDialog open onClose={vi.fn()} onAdded={vi.fn()} allowedRoles={['compliance']} />);
    fillDialog('compliance');
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText(/the email didn’t send/)).toBeInTheDocument();
    expect(screen.getByText(/The mail server did not answer/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send email again' }));
    expect(await screen.findByText('Invite sent')).toBeInTheDocument();
    expect(resendTemporaryPassword).toHaveBeenCalledWith('u1');
  });

  it('shows a refusal from the server', async () => {
    vi.mocked(addStaff).mockResolvedValue({ ok: false, status: 403, code: 'ROLE_NOT_ALLOWED', error: 'Only a super admin can add this role.' });
    render(<AddStaffDialog open onClose={vi.fn()} onAdded={vi.fn()} allowedRoles={['compliance']} />);
    fillDialog('compliance');
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText('Only a super admin can add this role.')).toBeInTheDocument();
  });
});

describe('forced password change', () => {
  const app = (path: string) => render(
    <MemoryRouter initialEntries={[path]}>
      <ForcedPasswordGate>
        <Routes>
          <Route path="/admin" element={<p>Staff panel</p>} />
          <Route path="/auth/password-reset" element={<PasswordResetPage />} />
          <Route path="/auth/signin" element={<p>Sign in page</p>} />
        </Routes>
      </ForcedPasswordGate>
    </MemoryRouter>,
  );

  it('sends someone on a temporary password to choose their own, from any page', () => {
    auth.user = { email: 'ngozi@example.com', role: 'compliance', mustChangePassword: true };
    app('/admin');
    expect(screen.queryByText('Staff panel')).toBeNull();
    expect(screen.getByText('Choose your own password')).toBeInTheDocument();
  });

  it('lets everyone else through', () => {
    auth.user = { email: 'ngozi@example.com', role: 'compliance' };
    app('/admin');
    expect(screen.getByText('Staff panel')).toBeInTheDocument();
  });

  it('does not ask again for the temporary password just typed, and opens the staff panel after', async () => {
    auth.user = { email: 'ngozi@example.com', role: 'compliance', mustChangePassword: true };
    holdTemporaryPassword('Ngozi@example.com', 'ABCD-efgh-2345');
    vi.mocked(changePassword).mockImplementation(async () => {
      auth.user = { email: 'ngozi@example.com', role: 'compliance' };
      return { success: true, redirectUrl: '/admin' };
    });
    app('/auth/password-reset');
    expect(screen.queryByLabelText('Temporary password')).toBeNull();
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'my-own-pass-9' } });
    fireEvent.change(screen.getByLabelText('Type it again'), { target: { value: 'my-own-pass-9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password and continue' }));
    await waitFor(() => expect(changePassword).toHaveBeenCalledWith({ currentPassword: 'ABCD-efgh-2345', newPassword: 'my-own-pass-9' }));
    expect(auth.markPasswordChanged).toHaveBeenCalled();
    expect(await screen.findByText('Staff panel')).toBeInTheDocument();
  });

  it('asks for the temporary password after a reload, and holds the 8-character rule', async () => {
    auth.user = { email: 'ngozi@example.com', role: 'compliance', mustChangePassword: true };
    app('/auth/password-reset');
    expect(screen.getByLabelText('Temporary password')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Temporary password'), { target: { value: 'ABCD-efgh-2345' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'abc12' } });
    fireEvent.change(screen.getByLabelText('Type it again'), { target: { value: 'abc12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password and continue' }));
    expect(await screen.findAllByText(/8 characters/)).not.toHaveLength(0);
    expect(changePassword).not.toHaveBeenCalled();
  });

  it('says plainly when the temporary password has run out', async () => {
    auth.user = { email: 'ngozi@example.com', role: 'compliance', mustChangePassword: true };
    holdTemporaryPassword('ngozi@example.com', 'ABCD-efgh-2345');
    vi.mocked(changePassword).mockResolvedValue({ success: false, code: 'TEMPORARY_PASSWORD_EXPIRED', error: 'expired' });
    app('/auth/password-reset');
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'my-own-pass-9' } });
    fireEvent.change(screen.getByLabelText('Type it again'), { target: { value: 'my-own-pass-9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password and continue' }));
    expect(await screen.findByText('Your temporary password has expired')).toBeInTheDocument();
    expect(screen.getByText(/Ask an admin to send you a new one/)).toBeInTheDocument();
  });
});
