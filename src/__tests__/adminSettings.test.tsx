import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: { role: 'claims', email: 'ngozi@example.com', name: 'Ngozi' } as { role: string; email: string; name: string },
  updateProfileName: vi.fn(),
  getStaffSettings: vi.fn(),
  saveStaffProfile: vi.fn(),
  saveNotificationSettings: vi.fn(),
  getSystemSettings: vi.fn(),
  forgetRememberedDevices: vi.fn(),
  saveTwoStep: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user, updateProfileName: mocks.updateProfileName }) }));
vi.mock('../firebase/config', () => ({ db: {}, auth: { currentUser: null } }));
vi.mock('../services/userManagementService', () => ({ changePassword: vi.fn() }));
vi.mock('../services/staffSettingsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/staffSettingsApi')>();
  return {
    ...actual,
    getStaffSettings: mocks.getStaffSettings,
    saveStaffProfile: mocks.saveStaffProfile,
    saveNotificationSettings: mocks.saveNotificationSettings,
    getSystemSettings: mocks.getSystemSettings,
    forgetRememberedDevices: mocks.forgetRememberedDevices,
    saveTwoStep: mocks.saveTwoStep,
  };
});

import AdminSettings from '../pages/admin/AdminSettings';
import { SettingsApiError } from '../services/staffSettingsApi';

const claimsSettings = {
  profile: { name: 'Ngozi Adeyemi', phone: '', email: 'ngozi@example.com', role: 'claims' },
  notifications: { newClaim: true },
  notificationOptions: [{ key: 'newClaim', label: 'A new claim for a unit I work on' }],
};

const renderPage = () => render(<MemoryRouter><AdminSettings /></MemoryRouter>);

afterEach(cleanup);

describe('staff settings page', () => {
  beforeEach(() => {
    mocks.user = { role: 'claims', email: 'ngozi@example.com', name: 'Ngozi' };
    Object.values(mocks).forEach((m) => typeof m === 'function' && 'mockReset' in m && (m as ReturnType<typeof vi.fn>).mockReset());
    mocks.getStaffSettings.mockResolvedValue(claimsSettings);
  });

  it('a claims officer sees their details, password and claim emails, and no system card', async () => {
    renderPage();
    expect(await screen.findByDisplayValue('Ngozi Adeyemi')).toBeInTheDocument();
    expect(screen.getByText('Claims officer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change password' })).toBeInTheDocument();
    expect(screen.getByLabelText('A new claim for a unit I work on')).toBeChecked();
    expect(screen.queryByText('System')).toBeNull();
    expect(mocks.getSystemSettings).not.toHaveBeenCalled();
  });

  it('shows two-step sign-in as on by email, and forgets remembered devices', async () => {
    mocks.getStaffSettings.mockResolvedValue({ ...claimsSettings, twoStep: { on: true, method: 'email', offReason: null, rememberedDevices: 2 } });
    mocks.forgetRememberedDevices.mockResolvedValue({ success: true, forgotten: 2 });
    renderPage();
    expect(await screen.findByText('Two-step sign-in')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Email me a code when I sign in' })).toBeChecked();
    expect(screen.getByText(/we email a 6-digit code to ngozi@example.com/)).toBeInTheDocument();
    expect(screen.getByText(/2 devices skip the code/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Forget remembered devices' }));
    await waitFor(() => expect(mocks.forgetRememberedDevices).toHaveBeenCalled());
    expect(await screen.findByText(/Every device will ask for a code/)).toBeInTheDocument();
    expect(screen.getByText(/No devices are remembered/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Forget remembered devices' })).toBeDisabled();
  });

  it('says why two-step sign-in is off when a super admin turned it off, and lets the person turn it back on', async () => {
    mocks.getStaffSettings.mockResolvedValue({ ...claimsSettings, twoStep: { on: false, method: 'email', offReason: 'turned-off-by-admin', rememberedDevices: 0 } });
    mocks.saveTwoStep.mockResolvedValue({ success: true, emailTwoStepOff: false });
    renderPage();
    const toggle = await screen.findByRole('switch', { name: 'Email me a code when I sign in' });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/A super admin turned it off for your account/)).toBeInTheDocument();
    fireEvent.click(toggle);
    await waitFor(() => expect(mocks.saveTwoStep).toHaveBeenCalledWith(true));
    expect(await screen.findByText(/Turned on. We will email you a code/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Email me a code when I sign in' })).toBeChecked();
  });

  it('staff can turn it off for themselves after confirming', async () => {
    mocks.getStaffSettings.mockResolvedValue({ ...claimsSettings, twoStep: { on: true, method: 'email', offReason: null, rememberedDevices: 1 } });
    mocks.saveTwoStep.mockResolvedValue({ success: true, emailTwoStepOff: true });
    renderPage();
    fireEvent.click(await screen.findByRole('switch', { name: 'Email me a code when I sign in' }));
    expect(mocks.saveTwoStep).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it on' }));
    expect(screen.getByRole('switch', { name: 'Email me a code when I sign in' })).toBeChecked();
    fireEvent.click(screen.getByRole('switch', { name: 'Email me a code when I sign in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(mocks.saveTwoStep).toHaveBeenCalledWith(false));
    expect(await screen.findByText(/You will sign in with your password only/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Email me a code when I sign in' })).not.toBeChecked();
  });

  it('the switch cannot be used while two-step sign-in is switched off on the server', async () => {
    mocks.getStaffSettings.mockResolvedValue({ ...claimsSettings, twoStep: { on: false, method: 'email', offReason: 'switched-off', rememberedDevices: 0 } });
    renderPage();
    expect(await screen.findByRole('switch', { name: 'Email me a code when I sign in' })).toBeDisabled();
    expect(screen.getByText(/switched off for everyone on the server/)).toBeInTheDocument();
  });

  it('turning an email off saves straight away and says so', async () => {
    mocks.saveNotificationSettings.mockResolvedValue({ ...claimsSettings, notifications: { newClaim: false } });
    renderPage();
    fireEvent.click(await screen.findByLabelText('A new claim for a unit I work on'));
    await waitFor(() => expect(mocks.saveNotificationSettings).toHaveBeenCalledWith({ newClaim: false }));
    expect(await screen.findByText(/You will not get this email/)).toBeInTheDocument();
    expect(screen.getByLabelText('A new claim for a unit I work on')).not.toBeChecked();
  });

  it('saving details shows the server’s message next to the form, and updates the menu name when it works', async () => {
    mocks.saveStaffProfile.mockRejectedValueOnce(new SettingsApiError('Enter a phone number using digits', 'phone'));
    renderPage();
    const phone = await screen.findByLabelText(/Phone/);
    fireEvent.change(phone, { target: { value: 'call me' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a phone number using digits');
    expect(phone).toHaveAttribute('aria-invalid', 'true');

    mocks.saveStaffProfile.mockResolvedValueOnce({ ...claimsSettings, profile: { ...claimsSettings.profile, name: 'Ngozi A.', phone: '+234 803 000 0000' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ngozi A.' } });
    fireEvent.change(phone, { target: { value: '+234 803 000 0000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(mocks.updateProfileName).toHaveBeenCalledWith('Ngozi A.'));
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  it('a super admin also sees the read-only system card, with yes/no answers', async () => {
    mocks.user = { role: 'super admin', email: 'root@example.com', name: 'Root' };
    mocks.getStaffSettings.mockResolvedValue({ ...claimsSettings, profile: { ...claimsSettings.profile, role: 'super admin' } });
    mocks.getSystemSettings.mockResolvedValue({
      environment: 'development', usingEmulators: true,
      email: { configured: true, sending: false, someAddressesHeldBack: false },
      verification: { mode: 'mock', mockProviders: true },
      providers: { ninLookup: false, cacLookup: false, paystack: false, documentReading: false, humanCheck: false },
      twoStepSignInRoles: [], eventsLog: true, ipLocation: false, sharedRateLimits: false,
    });
    renderPage();
    const card = await screen.findByTestId('system-settings');
    expect(card).toHaveTextContent('development (local emulators)');
    expect(card).toHaveTextContent('No, held back');
    expect(card).toHaveTextContent('Test (mock)');
    expect(card).toHaveTextContent('Nobody yet');
  });

  it('says plainly when the settings do not load, with a way to try again', async () => {
    mocks.getStaffSettings.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(claimsSettings);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Try again/ }));
    expect(await screen.findByDisplayValue('Ngozi Adeyemi')).toBeInTheDocument();
  });
});
