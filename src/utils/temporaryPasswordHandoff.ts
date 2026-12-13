/**
 * Someone who signs in with a temporary password is sent straight to "Choose your own password".
 * The temporary password they just typed is kept here, in memory only, so they are not asked for
 * it twice. It is never written to storage, is gone on reload, and is read once.
 */
let pending: { email: string; password: string } | null = null;

export function holdTemporaryPassword(email: string, password: string): void {
  pending = { email: email.trim().toLowerCase(), password };
}

/** The held temporary password for this email; null if there is none or it was for someone else. */
export function takeTemporaryPassword(email: string | null | undefined): string | null {
  const held = pending;
  if (!held || !email || held.email !== email.trim().toLowerCase()) return null;
  return held.password;
}

export function forgetTemporaryPassword(): void {
  pending = null;
}
