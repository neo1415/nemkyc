/**
 * Two-step sign-in with an authenticator app (Firebase TOTP), for staff (audit S-04).
 *
 * Firebase does the cryptography; this module keeps the screens free of SDK details and turns
 * Firebase error codes into plain sentences.
 */
import {
  EmailAuthProvider,
  MultiFactorResolver,
  TotpMultiFactorGenerator,
  TotpSecret,
  User,
  UserCredential,
  multiFactor,
  reauthenticateWithCredential,
} from 'firebase/auth';

export const ISSUER = 'NEM Forms';
export const CODE_LENGTH = 6;

/** Keeps digits only, at most six, so pasted codes like "123 456" work. */
export function cleanCode(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, CODE_LENGTH);
}

export function isCompleteCode(code: string): boolean {
  return new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code);
}

/** "JBSWY3DPEHPK3PXP" -> "JBSW Y3DP EHPK 3PXP": easier to type into an app by hand. */
export function formatSecretKey(key: string): string {
  return key.replace(/(.{4})/g, '$1 ').trim();
}

export function hasSecondFactor(user: User): boolean {
  return multiFactor(user).enrolledFactors.length > 0;
}

export interface TotpSetup {
  secret: TotpSecret;
  /** otpauth:// link: shown as a QR code, and opens the app directly on a phone. */
  otpauthUrl: string;
  secretKey: string;
}

/** Firebase may answer auth/requires-recent-login or auth/unverified-email; callers handle both. */
export async function startTotpSetup(user: User): Promise<TotpSetup> {
  const session = await multiFactor(user).getSession();
  const secret = await TotpMultiFactorGenerator.generateSecret(session);
  return {
    secret,
    otpauthUrl: secret.generateQrCodeUrl(user.email ?? undefined, ISSUER),
    secretKey: secret.secretKey,
  };
}

export async function finishTotpSetup(user: User, secret: TotpSecret, code: string): Promise<void> {
  const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, code);
  await multiFactor(user).enroll(assertion, 'Authenticator app');
}

/** Firebase needs a recent sign-in before a factor can be added; this re-checks the password. */
export async function confirmPassword(user: User, password: string): Promise<void> {
  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email ?? '', password));
}

export function totpHintId(resolver: MultiFactorResolver): string | null {
  const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  return hint ? hint.uid : null;
}

export async function signInWithTotp(resolver: MultiFactorResolver, code: string): Promise<UserCredential> {
  const hintId = totpHintId(resolver);
  if (!hintId) throw Object.assign(new Error('No authenticator app on this account'), { code: 'nem/no-totp-factor' });
  return resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hintId, code));
}

export const MESSAGES = {
  wrongCode: "That code didn't work. Codes change every 30 seconds; try the newest one.",
  incomplete: 'Enter the 6-digit code from your authenticator app.',
  tooMany: 'Too many tries. Wait a few minutes, then try the newest code.',
  expired: 'This sign-in took too long. Go back and sign in again.',
  wrongPassword: "That password didn't work. Try again.",
  network: "We couldn't reach the server. Check your connection and try again.",
  noTotpFactor:
    'Your account uses a text-message code, which this site no longer supports. Ask a super admin to turn off two-step sign-in for you, then sign in again.',
  generic: 'Something went wrong. Please try again.',
} as const;

/** `step` says what the person just typed: a 6-digit code or their password. */
export function twoStepErrorMessage(error: unknown, step: 'code' | 'password' = 'code'): string {
  const code = (error as { code?: string } | null)?.code ?? '';
  if (step === 'password' && (code === 'auth/wrong-password' || code === 'auth/invalid-credential')) {
    return MESSAGES.wrongPassword;
  }
  switch (code) {
    case 'auth/invalid-verification-code':
    case 'auth/missing-code':
    case 'auth/invalid-credential':
      return MESSAGES.wrongCode;
    case 'auth/too-many-requests':
      return MESSAGES.tooMany;
    case 'auth/code-expired':
    case 'auth/missing-multi-factor-session':
    case 'auth/invalid-multi-factor-session':
      return MESSAGES.expired;
    case 'auth/network-request-failed':
      return MESSAGES.network;
    case 'nem/no-totp-factor':
      return MESSAGES.noTotpFactor;
    default:
      return MESSAGES.generic;
  }
}
