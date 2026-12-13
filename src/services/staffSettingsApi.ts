import { API_BASE_URL } from '@/config/constants';
import { getCSRFToken } from '@/utils/csrfToken';
import { auth } from '@/firebase/config';

/** The staff settings page's calls (apps/backend/src/routes/staffSettings.cjs). */

export interface StaffSettings {
  profile: { name: string; phone: string; email: string; role: string };
  notifications: Record<string, boolean>;
  notificationOptions: { key: string; label: string }[];
  /** The emailed sign-in code: on by default; the person or a super admin can turn it off. */
  twoStep?: {
    on: boolean;
    method: 'email';
    offReason: 'switched-off' | 'turned-off-by-admin' | 'turned-off-by-user' | null;
    rememberedDevices: number;
  };
}

export interface SystemSettings {
  environment: string;
  usingEmulators: boolean;
  email: { configured: boolean; sending: boolean; someAddressesHeldBack: boolean };
  verification: { mode: 'mock' | 'live' | 'other'; mockProviders: boolean };
  providers: { ninLookup: boolean; cacLookup: boolean; paystack: boolean; documentReading: boolean; humanCheck: boolean };
  twoStepSignInRoles: string[];
  /** STAFF_EMAIL_2FA: staff get a sign-in code by email. */
  staffEmailCodes?: boolean;
  eventsLog: boolean;
  ipLocation: boolean;
  sharedRateLimits: boolean;
}

export class SettingsApiError extends Error {
  readonly field?: string;
  constructor(message: string, field?: string) {
    super(message);
    this.name = 'SettingsApiError';
    this.field = field;
  }
}

async function call<T>(path: string, method: 'GET' | 'PUT' | 'POST', body?: unknown): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new SettingsApiError('Please sign in again.');
  const token = await user.getIdToken();
  const csrfToken = method === 'GET' ? '' : await getCSRFToken().catch(() => '');
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(csrfToken ? { 'CSRF-Token': csrfToken } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new SettingsApiError(data.error || data.message || 'That did not work. Try again.', data.field);
  return data as T;
}

export const getStaffSettings = () => call<StaffSettings>('/api/staff/settings', 'GET');
export const saveStaffProfile = (profile: { name: string; phone: string }) => call<StaffSettings>('/api/staff/settings/profile', 'PUT', profile);
export const saveNotificationSettings = (changes: Record<string, boolean>) => call<StaffSettings>('/api/staff/settings/notifications', 'PUT', changes);
export const getSystemSettings = () => call<SystemSettings>('/api/staff/settings/system', 'GET');
/** Forgets every browser where this person ticked "Remember this device". */
export const forgetRememberedDevices = () => call<{ success: boolean; forgotten: number }>('/api/staff/settings/two-step/forget-devices', 'POST', {});
/** Turns the emailed sign-in code on or off for your own account. */
export const saveTwoStep = (enabled: boolean) => call<{ success: boolean; emailTwoStepOff: boolean }>('/api/staff/settings/two-step', 'PUT', { enabled });
