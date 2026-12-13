import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** Who a guest says they are. The form is sent with it; no account is created. */
export interface GuestIdentity {
  name: string;
  email: string;
}

export type GuestIdentityResult =
  | { kind: 'guest'; identity: GuestIdentity }
  | { kind: 'signed-in'; email: string };

interface GuestIdentityDialogProps {
  open: boolean;
  /** Called with `null` when the person dismisses the dialog without finishing. */
  onClose: (result: GuestIdentityResult | null) => void;
  /** Signs an account in, for people who choose "Sign in instead". */
  signIn: (email: string, password: string) => Promise<void>;
  /** Prefill from a previous attempt. */
  initialIdentity?: Partial<GuestIdentity>;
  busy?: boolean;
  formLabel?: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type Mode = 'guest' | 'sign-in';
type FieldErrors = Partial<Record<'name' | 'email' | 'password', string>>;

/**
 * Shown when someone who is not signed in presses Submit. They give a name and email and the form
 * is sent: an account is never needed, and we never ask whether the email already has one.
 * Signing in is offered as a choice for people who want the form in their account straight away.
 */
export function GuestIdentityDialog({
  open,
  onClose,
  signIn,
  initialIdentity,
  busy = false,
  formLabel = 'this form',
}: GuestIdentityDialogProps) {
  const [mode, setMode] = useState<Mode>('guest');
  const [name, setName] = useState(initialIdentity?.name ?? '');
  const [email, setEmail] = useState(initialIdentity?.email ?? '');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [working, setWorking] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode('guest');
    setName(initialIdentity?.name ?? '');
    setEmail(initialIdentity?.email ?? '');
    setPassword('');
    setErrors({});
  }, [open, initialIdentity?.name, initialIdentity?.email]);

  const disabled = busy || working;
  const normalizedEmail = email.trim().toLowerCase();

  const switchMode = (next: Mode) => {
    setPassword('');
    setErrors({});
    setMode(next);
  };

  const submitGuest = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    const found: FieldErrors = {};
    if (trimmed.length < 2) found.name = 'Enter your full name.';
    else if (trimmed.length > 100) found.name = 'Name is too long.';
    if (!EMAIL_PATTERN.test(normalizedEmail)) found.email = 'Enter a valid email address.';
    setErrors(found);
    if (found.name || found.email) return;
    onClose({ kind: 'guest', identity: { name: trimmed, email: normalizedEmail } });
  };

  const submitSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    const found: FieldErrors = {};
    if (!EMAIL_PATTERN.test(normalizedEmail)) found.email = 'Enter a valid email address.';
    if (!password) found.password = 'Enter your password.';
    setErrors(found);
    if (found.email || found.password) return;

    setWorking(true);
    try {
      await signIn(normalizedEmail, password);
      onClose({ kind: 'signed-in', email: normalizedEmail });
    } catch (error) {
      const message =
        error instanceof Error && /wrong-password|invalid-credential|user-not-found|invalid-login/i.test(error.message)
          ? 'That email and password do not match.'
          : error instanceof Error && error.message
            ? error.message
            : 'Sign-in failed. Please try again.';
      setErrors({ password: message });
    } finally {
      setWorking(false);
    }
  };

  const emailField = (
    <div className="grid gap-2">
      <Label htmlFor="guest-email">Email</Label>
      <Input
        id="guest-email"
        type="email"
        autoComplete="email"
        inputMode="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        disabled={disabled}
        aria-invalid={Boolean(errors.email)}
      />
      {errors.email && <p className="text-sm text-destructive">{errors.email}</p>}
    </div>
  );

  const cancel = (
    <Button type="button" variant="outline" onClick={() => onClose(null)} disabled={disabled}>
      Cancel
    </Button>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !disabled) onClose(null); }}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => { if (disabled) e.preventDefault(); }}>
        {mode === 'guest' && (
          <form onSubmit={submitGuest} noValidate>
            <DialogHeader>
              <DialogTitle>Almost done</DialogTitle>
              <DialogDescription>
                Tell us who is sending {formLabel}. We will email your reference number. You do not need an account.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid gap-2">
                <Label htmlFor="guest-name">Full name</Label>
                <Input
                  id="guest-name"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={disabled}
                  aria-invalid={Boolean(errors.name)}
                  autoFocus
                />
                {errors.name && <p className="text-sm text-destructive">{errors.name}</p>}
              </div>
              {emailField}
              <button
                type="button"
                className="py-2 text-left text-sm underline text-muted-foreground"
                onClick={() => switchMode('sign-in')}
                disabled={disabled}
              >
                Have an account? Sign in instead
              </button>
            </div>
            <DialogFooter className="gap-2">
              {cancel}
              <Button type="submit" disabled={disabled}>
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                Submit
              </Button>
            </DialogFooter>
          </form>
        )}

        {mode === 'sign-in' && (
          <form onSubmit={submitSignIn} noValidate>
            <DialogHeader>
              <DialogTitle>Sign in to submit</DialogTitle>
              <DialogDescription>
                {formLabel} will be saved to your account.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              {emailField}
              <div className="grid gap-2">
                <Label htmlFor="guest-signin-password">Password</Label>
                <Input
                  id="guest-signin-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={disabled}
                  aria-invalid={Boolean(errors.password)}
                />
                {errors.password && <p className="text-sm text-destructive">{errors.password}</p>}
              </div>
              <button
                type="button"
                className="py-2 text-left text-sm underline text-muted-foreground"
                onClick={() => switchMode('guest')}
                disabled={disabled}
              >
                Submit without signing in
              </button>
            </div>
            <DialogFooter className="gap-2">
              {cancel}
              <Button type="submit" disabled={disabled}>
                {working && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                Sign in and submit
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default GuestIdentityDialog;
