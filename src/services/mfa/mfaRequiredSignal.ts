/**
 * The backend answers 403 `{ code: 'MFA_REQUIRED' }` when a staff role that needs two-step
 * sign-in calls it without a second factor (audit S-04). Pages call the API in many ways (fetch,
 * axios), so this watches both once and tells AuthContext, which shows the set-up screen.
 */
import axios from 'axios';

type Listener = () => void;

const listeners = new Set<Listener>();
let installed = false;

export function isMfaRequiredBody(body: unknown): boolean {
  return (body as { code?: unknown } | null)?.code === 'MFA_REQUIRED';
}

export function onMfaRequired(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function reportMfaRequired(): void {
  listeners.forEach((listener) => listener());
}

async function checkResponse(response: Response): Promise<void> {
  try {
    if (isMfaRequiredBody(await response.json())) reportMfaRequired();
  } catch {
    // Not JSON: not ours.
  }
}

/** Idempotent. Leaves every response untouched; it only reads a copy of 403 bodies. */
export function installMfaRequiredWatch(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (...args: Parameters<typeof fetch>) => {
    const response = await originalFetch(...args);
    if (response.status === 403) void checkResponse(response.clone());
    return response;
  };

  axios.interceptors.response.use(undefined, (error) => {
    if (error?.response?.status === 403 && isMfaRequiredBody(error.response.data)) reportMfaRequired();
    return Promise.reject(error);
  });
}
