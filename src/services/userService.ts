import { toast } from 'sonner';
import { auth } from '../firebase/config';
import { exchangeToken } from './authService';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001';

export interface UserRole {
  id: string;
  name: string;
  email: string;
  role: string;
  dateCreated?: any;
  /** Self sign-up (POST /api/register) writes `createdAt`; staff-created accounts write `dateCreated`. */
  createdAt?: unknown;
  dateModified?: any;
  assignedClaimCollections?: string[] | null;
  claimAccessAll?: boolean;
  /** True when the account has two-step sign-in; null when the server could not tell. */
  mfaEnrolled?: boolean | null;
  /** True when a super admin turned off this staff user's emailed sign-in code. */
  emailTwoStepOff?: boolean;
}

// Helper function to get CSRF token
const getCSRFToken = async (): Promise<string> => {
  const response = await fetch(`${API_BASE_URL}/csrf-token`, {
    credentials: 'include',
  });
  const data = await response.json();
  return data.csrfToken;
};

// Helper function to generate nonce
const generateNonce = (): string => {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 15)}`;
};

// Helper function to make authenticated requests (with auto session refresh)
const makeAuthenticatedRequest = async (url: string, method: string = 'GET', data?: any) => {
  const doFetch = async () => {
    const csrfToken = await getCSRFToken();
    const timestamp = Date.now().toString();
    const nonce = generateNonce();
    // The ID token as well as the cookie: browsers that block third-party cookies still get through.
    const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);

    const config: RequestInit = {
      method,
      headers: {
        'Content-Type': 'application/json',
        'CSRF-Token': csrfToken,
        'x-timestamp': timestamp,
        'x-nonce': nonce,
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      credentials: 'include',
    };

    if (data && method !== 'GET') {
      config.body = JSON.stringify(data);
    }

    return fetch(url, config);
  };

  // First attempt
  let response = await doFetch();
  if (response.status !== 401) {
    return response;
  }

  // If unauthorized due to missing/expired session, refresh backend session once
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      return response; // Not logged in on client, propagate 401
    }
    const idToken = await currentUser.getIdToken(true);
    await exchangeToken(idToken); // sets fresh httpOnly session cookie

    // Retry once with a fresh CSRF token
    response = await doFetch();
    return response;
  } catch (err) {
    return response;
  }
};

// Get all users from backend with event logging
export const getAllUsers = async (): Promise<UserRole[]> => {
  try {
    console.log('📤 Fetching users from backend');
    
    // Backend will verify session token from cookies - no need to pass viewerUid
    const response = await makeAuthenticatedRequest(
      `${API_BASE_URL}/api/users`
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || 'Failed to fetch users');
    }

    const result = await response.json();
    console.log('✅ Users fetched successfully from backend', result.data?.length);
    return result.data || [];
  } catch (error) {
    console.error('Error fetching users:', error);
    toast.error('Failed to fetch users');
    return [];
  }
};

/** Pending-invite facts for staff still on a temporary password (no password, no hash). */
export interface StaffInviteSummary {
  status: string | null;
  temporaryPassword: 'none' | 'active' | 'expired';
  expiresAt: number | null;
  emailStatus: 'sending' | 'sent' | 'failed' | null;
  emailError: string | null;
  lastEmailAt: number | null;
}

export interface DirectoryUser extends UserRole {
  department?: string;
  disabled?: boolean;
  mustChangePassword?: boolean;
  invite?: StaffInviteSummary | null;
  /** The signed-in person may resend, reset or deactivate this account. */
  canManage?: boolean;
  brokerRequest?: { status?: string } | null;
  roleRequest?: { status?: string; role?: string } | null;
}

/**
 * The user list and the staff roles the signed-in person may add. A super admin gets everyone;
 * an admin gets staff only. Throws when the list cannot be loaded, so the page can say so.
 */
export const getUserDirectory = async (): Promise<{ users: DirectoryUser[]; manageableRoles: string[] }> => {
  const response = await makeAuthenticatedRequest(`${API_BASE_URL}/api/users`);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to fetch users');
  }
  const result = await response.json();
  return { users: result.data || [], manageableRoles: result.manageableRoles || [] };
};

// Update user role via backend with event logging
export const updateUserRole = async (userId: string, newRole: string): Promise<void> => {
  try {
    console.log(`📤 Updating user role via backend: ${userId} to ${newRole}`);
    
    // Backend will verify session token and extract updater UID from there
    // Using PATCH as specified in requirements, but PUT also works (both endpoints exist)
    const response = await makeAuthenticatedRequest(
      `${API_BASE_URL}/api/users/${userId}/role`,
      'PATCH',
      { role: newRole }
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || 'Failed to update user role');
    }

    console.log('✅ User role updated successfully via backend');
    toast.success('User role updated successfully');
  } catch (error) {
    console.error('Error updating user role:', error);
    toast.error('Failed to update user role');
    throw error;
  }
};

// Delete user via backend with event logging
/** Super admin only: removes a user's two-step sign-in, e.g. after they lost their phone. */
export const turnOffTwoStepSignIn = async (userId: string): Promise<void> => {
  const response = await makeAuthenticatedRequest(`${API_BASE_URL}/api/users/${userId}/mfa`, 'DELETE');
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Failed to turn off two-step sign-in');
  }
};

/** Super admin only: turns another staff user's emailed sign-in code off or back on. */
export const setEmailTwoStep = async (userId: string, enabled: boolean): Promise<void> => {
  const response = await makeAuthenticatedRequest(`${API_BASE_URL}/api/users/${userId}/email-two-step`, 'PUT', { enabled });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || 'Two-step sign-in was not changed. Try again.');
  }
};

/** `quiet` leaves the toast to the caller (bulk delete reports once for the whole selection). */
export const deleteUser = async (userId: string, userName: string, options: { quiet?: boolean } = {}): Promise<void> => {
  try {
    console.log(`📤 Deleting user via backend: ${userId} (${userName})`);
    
    // Backend will verify session token and extract deleter UID from there
    const response = await makeAuthenticatedRequest(
      `${API_BASE_URL}/api/users/${userId}`,
      'DELETE',
      { userName }
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || 'Failed to delete user');
    }

    console.log('✅ User deleted successfully via backend');
    if (!options.quiet) toast.success('User deleted successfully');
  } catch (error) {
    console.error('Error deleting user:', error);
    if (!options.quiet) toast.error('Failed to delete user');
    throw error;
  }
};
