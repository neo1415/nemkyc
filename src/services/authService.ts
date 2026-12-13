// Authentication service - moved from direct Firebase to backend API calls
import { toast } from 'sonner';
import { API_BASE_URL, API_ENDPOINTS } from '../config/constants';

export interface AuthResponse {
  success: boolean;
  role?: string;
  requireMFAEnrollment?: boolean;
  /** Signed in with a temporary password from an admin: choose your own before anything else. */
  mustChangePassword?: boolean;
  /** Machine-readable reason for a refusal, e.g. TEMPORARY_PASSWORD_EXPIRED. */
  code?: string;
  requireEmailVerification?: boolean;
  /** Staff: the session waits for the emailed 6-digit code (apps/backend/src/routes/secondStep.cjs). */
  secondStepRequired?: boolean;
  secondStep?: { method: 'email'; emailHint: string; sent: boolean; error?: string; errorCode?: string; retryAfterSeconds?: number };
  message?: string;
  loginCount?: number;
  email?: string;
  sessionToken?: string;
  assignedClaimCollections?: string[] | null;
  claimAccessAll?: boolean;
  user?: {
    uid: string;
    email: string;
    displayName: string;
  };
  error?: string;
}

// Helper function to get CSRF token
const getCSRFToken = async (): Promise<string> => {
  try {
    console.log('🔑 Fetching CSRF token from:', `${API_BASE_URL}${API_ENDPOINTS.CSRF_TOKEN}`);
    
    const response = await fetch(`${API_BASE_URL}${API_ENDPOINTS.CSRF_TOKEN}`, {
      credentials: 'include',
    });
    
    if (!response.ok) {
      console.error('❌ CSRF token fetch failed:', response.status, response.statusText);
      throw new Error(`Failed to get security token (${response.status})`);
    }
    
    const data = await response.json();
    
    if (!data.csrfToken) {
      console.error('❌ CSRF token missing from response:', data);
      throw new Error('Security token not received from server');
    }
    
    console.log('✅ CSRF token received successfully');
    return data.csrfToken;
  } catch (error) {
    console.error('❌ CSRF token error:', error);
    
    // Provide more specific error messages
    if (error instanceof TypeError && error.message.includes('Failed to fetch')) {
      throw new Error('Unable to connect to server. Please check your internet connection or try again later.');
    }
    
    throw error;
  }
};

// Helper function to make authenticated requests
const makeAuthenticatedRequest = async (url: string, data: any, method: string = 'POST', skipCSRF: boolean = false) => {
  const timestamp = Date.now().toString();
  const nonce = generateNonce();
  
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-timestamp': timestamp,
    'x-nonce': nonce,
  };
  
  // Only fetch CSRF token if not skipped
  if (!skipCSRF) {
    const csrfToken = await getCSRFToken();
    headers['CSRF-Token'] = csrfToken;
  }
  
  return fetch(url, {
    method,
    headers,
    credentials: 'include',
    body: JSON.stringify(data),
  });
};

// Helper function to generate nonce
const generateNonce = (): string => {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 15)}`;
};

// Token exchange with backend - frontend handles Firebase auth, backend verifies and logs
export type BrowserAuthEvent =
  | { type: 'sign-in-failed'; email: string; code?: string; method?: 'password' | 'two-step' }
  | { type: 'password-reset-completed'; email: string };

/**
 * Tells the backend about a sign-in event only the browser sees (Firebase checks the password
 * here), so the staff events log records it. Sends the email and Firebase's error code; never a
 * password. Fire and forget: a failure here must not change what the person sees.
 */
export const reportAuthEvent = (event: BrowserAuthEvent): Promise<void> => {
  const email = String(event.email || '').trim();
  if (!email) return Promise.resolve();
  const body: Record<string, string> = { type: event.type, email };
  if (event.type === 'sign-in-failed') {
    if (event.code) body.code = String(event.code);
    if (event.method) body.method = event.method;
  }
  return fetch(`${API_BASE_URL}${API_ENDPOINTS.AUTH_EVENTS}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then(() => undefined, () => undefined);
};

export const exchangeToken = async (idToken: string): Promise<AuthResponse> => {
  try {
    console.log('📤 Exchanging token with backend');
    
    const timestamp = Date.now().toString();
    const nonce = generateNonce();
    
    // For token exchange, we don't need CSRF token since user isn't authenticated yet
    const response = await fetch(`${API_BASE_URL}${API_ENDPOINTS.EXCHANGE_TOKEN}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-timestamp': timestamp,
        'x-nonce': nonce,
        // No CSRF token needed for initial authentication
      },
      credentials: 'include', // Important for session cookies
      body: JSON.stringify({ idToken }),
    });

    if (!response.ok) {
      let errorMessage = 'Authentication failed';
      try {
        const errorData = await response.json();
        // Staff whose role needs two-step sign-in get no session until they set it up (audit S-04).
        if (errorData.code === 'MFA_REQUIRED') {
          return { success: false, requireMFAEnrollment: true, error: errorData.message };
        }
        // Shown once, by the sign-in form, so no toast here.
        if (errorData.code === 'TEMPORARY_PASSWORD_EXPIRED') {
          return { success: false, code: errorData.code, error: errorData.error || errorData.message };
        }
        errorMessage = errorData.error || errorMessage;
        console.error('❌ Token exchange failed:', {
          status: response.status,
          statusText: response.statusText,
          error: errorMessage
        });
      } catch (parseError) {
        // If we can't parse JSON, it might be HTML (CORS error)
        const textResponse = await response.text();
        console.error('❌ Token exchange failed with non-JSON response:', {
          status: response.status,
          statusText: response.statusText,
          responseText: textResponse.substring(0, 200) + '...'
        });
        
        if (response.status === 403 && textResponse.includes('<!DOCTYPE')) {
          errorMessage = 'CORS error - origin not allowed. Please check server configuration.';
        }
      }
      
      toast.error(errorMessage);
      return { success: false, error: errorMessage };
    }

    const result = await response.json();
    console.log('✅ Token exchange result:', result);
    
    // The session lives only in the httpOnly cookie. Where cookies are blocked, requests send a
    // short-lived Firebase ID token instead (audit S-15). Clear any copy an older build stored.
    try { localStorage.removeItem('__session'); } catch { /* storage unavailable */ }
    
    // Return the complete result from backend
    return result;

  } catch (error) {
    console.error('Token exchange error:', error);
    let errorMessage = 'Authentication failed';
    
    if (error instanceof TypeError && error.message.includes('Failed to fetch')) {
      errorMessage = 'Network error - unable to connect to server. Please check your connection.';
    } else if (error instanceof Error) {
      errorMessage = error.message;
    }
    
    toast.error(errorMessage);
    return { success: false, error: errorMessage };
  }
};

// Register via backend with event logging
export const registerUser = async (
  email: string, 
  password: string, 
  displayName: string, 
  role: string = 'user',
  dateOfBirth?: string,
  userType?: '' | 'regular' | 'broker'
): Promise<AuthResponse> => {
  try {
    console.log('📤 Attempting registration via backend:', { email, displayName, role, userType });
    
    // Skip CSRF for registration - it's a public endpoint and user isn't authenticated yet
    const response = await makeAuthenticatedRequest(`${API_BASE_URL}${API_ENDPOINTS.REGISTER}`, {
      email,
      password,
      displayName,
      role,
      dateOfBirth,
      userType // Pass userType to backend
    }, 'POST', true); // skipCSRF = true

    const result = await response.json();

    if (!response.ok) {
      console.error('❌ Registration failed:', result);
      
      // Extract user-friendly error message from backend response
      let errorMessage = 'Registration failed';
      
      // Check for details first - can be string or array
      if (result.details) {
        if (typeof result.details === 'string') {
          // Details is a string (e.g., Firebase error message)
          errorMessage = result.details;
        } else if (Array.isArray(result.details) && result.details.length > 0) {
          // Details is an array of validation errors
          errorMessage = result.details[0].message;
          
          // If there are multiple errors, append count
          if (result.details.length > 1) {
            errorMessage += ` (and ${result.details.length - 1} more issue${result.details.length > 2 ? 's' : ''})`;
          }
          
          console.log('📋 Validation errors:', result.details.map((d: any) => d.message));
        }
      } else if (result.message) {
        // Use message field if available
        errorMessage = result.message;
      } else if (result.error && result.error !== 'Registration failed') {
        // Use error field only if it's not the generic message
        errorMessage = result.error;
      }
      
      toast.error(errorMessage);
      return { success: false, error: errorMessage };
    }

    console.log('✅ Registration successful:', { email, displayName, role });
    toast.success('Registration successful!');
    
    return {
      success: true,
      user: result.user
    };

  } catch (error) {
    console.error('Registration error:', error);
    let errorMessage = 'Registration failed';
    
    if (error instanceof TypeError && error.message.includes('Failed to fetch')) {
      errorMessage = 'Unable to connect to server. Please check your internet connection.';
    } else if (error instanceof Error) {
      errorMessage = error.message;
    }
    
    toast.error(errorMessage);
    return { success: false, error: errorMessage };
  }
};

// Export auth service
export const authService = {
  exchangeToken,
  registerUser
};
