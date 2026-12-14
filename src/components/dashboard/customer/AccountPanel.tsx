import { useState, type FormEvent } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { formatDate } from '@/formEngine';
import { changePassword, type ChangePasswordResponse } from '@/services/userManagementService';
import { validatePasswordStrength } from '@/utils/passwordValidation';
import { PasswordRules } from '@/components/auth/AuthFields';
import { CONTACTS } from '@/components/layout/siteLinks';

type AccountUser = { name?: string; email: string; phone?: string | null; createdAt?: Date; notificationPreference?: string };

/** The same rule as sign-up and the server: 8+ characters with a letter and a number. */
const PASSWORD_RULE_TEXT = 'At least 8 characters, with at least one letter and one number. Any symbols are fine.';

const field = 'mt-1.5 h-12 w-full rounded-xl border border-input bg-white px-4 text-base outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20';

function friendlyError(response: ChangePasswordResponse | undefined): string {
  switch (response?.code) {
    case 'CURRENT_PASSWORD_WRONG':
      return 'Your current password is not right. Please try again.';
    case 'TOO_MANY_ATTEMPTS':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'WEAK_PASSWORD':
      return `Choose a stronger password. ${PASSWORD_RULE_TEXT}`;
    case 'PASSWORD_SAME_AS_CURRENT':
      return 'Choose a new password that is different from your current one.';
    default:
      return response?.error || "We couldn't change your password. Please try again.";
  }
}

/** Profile details and password change for a signed-in customer. */
export default function AccountPanel({ user }: { user: AccountUser; firebaseUser?: FirebaseUser | null }) {
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });

  const strength = validatePasswordStrength(form.next);
  const mismatch = form.confirm.length > 0 && form.next !== form.confirm;
  const tooWeak = form.next.length > 0 && !strength.valid;
  const rules = [
    { key: 'length', label: 'At least 8 characters', valid: strength.requirements.hasMinLength },
    { key: 'letter', label: 'At least one letter', valid: strength.requirements.hasUppercase || strength.requirements.hasLowercase },
    { key: 'number', label: 'At least one number (0-9)', valid: strength.requirements.hasNumber },
  ];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (mismatch || tooWeak || !form.current || !form.next) return;
    if (form.next === form.current) {
      setState({ busy: false, error: 'Choose a new password that is different from your current one.', done: false });
      return;
    }
    setState({ busy: true, error: null, done: false });
    try {
      // The server checks the current password, applies the same strength rule as sign-up, and
      // signs out the account's other devices.
      const response = await changePassword({ currentPassword: form.current, newPassword: form.next });
      if (response?.success) {
        setForm({ current: '', next: '', confirm: '' });
        setState({ busy: false, error: null, done: true });
      } else {
        setState({ busy: false, error: friendlyError(response), done: false });
      }
    } catch {
      setState({ busy: false, error: "We couldn't change your password. Check your connection and try again.", done: false });
    }
  };

  const details: [string, string][] = [
    ['Name', user.name || 'Not given'],
    ['Email', user.email],
    ...(user.phone ? [['Phone', user.phone] as [string, string]] : []),
    ['We contact you by', user.notificationPreference === 'sms' ? 'Text message' : 'Email'],
    ['Account opened', user.createdAt ? formatDate(user.createdAt) : 'Not known'],
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section aria-labelledby="profile-heading" className="rounded-3xl border border-border bg-white p-6 sm:p-8">
        <h2 id="profile-heading" className="text-xl font-semibold">Your details</h2>
        <p className="mt-1 text-[15px] text-muted-foreground">To change your name or email, call us on <a href={CONTACTS.supportPhone.href} className="font-semibold text-foreground hover:text-primary">{CONTACTS.supportPhone.label}</a> or write to <a href={CONTACTS.email.href} className="break-all font-semibold text-foreground hover:text-primary">{CONTACTS.email.label}</a>.</p>
        <dl className="mt-6 divide-y divide-border">
          {details.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[minmax(0,10rem)_1fr] gap-4 py-3 text-[15px]">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="min-w-0 break-words font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="password-heading" className="rounded-3xl border border-border bg-white p-6 sm:p-8">
        <h2 id="password-heading" className="text-xl font-semibold">Change your password</h2>
        <form onSubmit={submit} className="mt-6 flex flex-col gap-5" noValidate>
          <label className="text-[15px] font-medium">
            Current password
            <input type="password" autoComplete="current-password" required value={form.current}
              onChange={e => setForm(f => ({ ...f, current: e.target.value }))} className={field} />
          </label>
          <label className="text-[15px] font-medium">
            New password
            <input type="password" autoComplete="new-password" required minLength={8} value={form.next}
              aria-invalid={tooWeak || undefined} aria-describedby={tooWeak ? 'new-password-hint password-rules' : 'new-password-hint'}
              onChange={e => setForm(f => ({ ...f, next: e.target.value }))} className={field} />
            <span id="new-password-hint" className="mt-1.5 block text-sm font-normal text-muted-foreground">
              {PASSWORD_RULE_TEXT}
            </span>
          </label>
          {tooWeak && <div className="-mt-3"><PasswordRules rules={rules} /></div>}
          <label className="text-[15px] font-medium">
            Type the new password again
            <input type="password" autoComplete="new-password" required value={form.confirm}
              aria-invalid={mismatch || undefined} aria-describedby={mismatch ? 'confirm-error' : undefined}
              onChange={e => setForm(f => ({ ...f, confirm: e.target.value }))} className={field} />
            {mismatch && <span id="confirm-error" className="mt-1.5 block text-sm font-normal text-destructive">The two passwords don't match.</span>}
          </label>
          {state.error && <p role="alert" className="rounded-xl bg-destructive/5 px-4 py-3 text-sm text-destructive">{state.error}</p>}
          {state.done && <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Your password has been changed. Other devices have been signed out.</p>}
          <button type="submit" disabled={state.busy || !form.current || !form.next || !form.confirm || mismatch || tooWeak}
            className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-primary px-6 font-semibold text-white transition-colors hover:bg-primary/90 disabled:opacity-50">
            {state.busy ? 'Changing password…' : 'Change password'}
          </button>
        </form>
      </section>
    </div>
  );
}
