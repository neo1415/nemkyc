import { useState, type FormEvent } from 'react';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword, type User as FirebaseUser } from 'firebase/auth';
import { formatDate } from '@/formEngine';

type AccountUser = { name?: string; email: string; phone?: string | null; createdAt?: Date; notificationPreference?: string };

const MIN_PASSWORD = 6;

const field = 'mt-1.5 h-12 w-full rounded-xl border border-[#d9cfcb] bg-white px-4 text-base outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20';

function friendlyError(code: string | undefined): string {
  switch (code) {
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return 'Your current password is not right. Please try again.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/weak-password':
      return `Choose a stronger password of at least ${MIN_PASSWORD} characters.`;
    case 'auth/requires-recent-login':
      return 'For your security, please sign out, sign in again, and then change your password.';
    default:
      return "We couldn't change your password. Please try again.";
  }
}

/** Profile details and password change for a signed-in customer. */
export default function AccountPanel({ user, firebaseUser }: { user: AccountUser; firebaseUser: FirebaseUser | null }) {
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [state, setState] = useState<{ busy: boolean; error: string | null; done: boolean }>({ busy: false, error: null, done: false });

  const mismatch = form.confirm.length > 0 && form.next !== form.confirm;
  const tooShort = form.next.length > 0 && form.next.length < MIN_PASSWORD;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || mismatch || tooShort || !form.current || !form.next) return;
    setState({ busy: true, error: null, done: false });
    try {
      // Firebase refuses a password change without a recent sign-in, so confirm the current one first.
      await reauthenticateWithCredential(firebaseUser, EmailAuthProvider.credential(user.email, form.current));
      await updatePassword(firebaseUser, form.next);
      setForm({ current: '', next: '', confirm: '' });
      setState({ busy: false, error: null, done: true });
    } catch (err) {
      setState({ busy: false, error: friendlyError((err as { code?: string }).code), done: false });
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
      <section aria-labelledby="profile-heading" className="rounded-3xl border border-[#ece3df] bg-white p-6 sm:p-8">
        <h2 id="profile-heading" className="text-xl font-semibold">Your details</h2>
        <p className="mt-1 text-[15px] text-[#5b5150]">To change your name or email, call us on +234 811 793 5563 or write to nemsupport@nem-insurance.com.</p>
        <dl className="mt-6 divide-y divide-[#ece3df]">
          {details.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[minmax(0,10rem)_1fr] gap-4 py-3 text-[15px]">
              <dt className="text-[#5b5150]">{k}</dt>
              <dd className="min-w-0 break-words font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="password-heading" className="rounded-3xl border border-[#ece3df] bg-white p-6 sm:p-8">
        <h2 id="password-heading" className="text-xl font-semibold">Change your password</h2>
        <form onSubmit={submit} className="mt-6 flex flex-col gap-5" noValidate>
          <label className="text-[15px] font-medium">
            Current password
            <input type="password" autoComplete="current-password" required value={form.current}
              onChange={e => setForm(f => ({ ...f, current: e.target.value }))} className={field} />
          </label>
          <label className="text-[15px] font-medium">
            New password
            <input type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} value={form.next}
              aria-invalid={tooShort || undefined} aria-describedby="new-password-hint"
              onChange={e => setForm(f => ({ ...f, next: e.target.value }))} className={field} />
            <span id="new-password-hint" className={`mt-1.5 block text-sm font-normal ${tooShort ? 'text-destructive' : 'text-[#5b5150]'}`}>
              At least {MIN_PASSWORD} characters. A short sentence is easy to remember and hard to guess.
            </span>
          </label>
          <label className="text-[15px] font-medium">
            Type the new password again
            <input type="password" autoComplete="new-password" required value={form.confirm}
              aria-invalid={mismatch || undefined} aria-describedby={mismatch ? 'confirm-error' : undefined}
              onChange={e => setForm(f => ({ ...f, confirm: e.target.value }))} className={field} />
            {mismatch && <span id="confirm-error" className="mt-1.5 block text-sm font-normal text-destructive">The two passwords don't match.</span>}
          </label>
          {state.error && <p role="alert" className="rounded-xl bg-destructive/5 px-4 py-3 text-sm text-destructive">{state.error}</p>}
          {state.done && <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Your password has been changed.</p>}
          <button type="submit" disabled={state.busy || !form.current || !form.next || !form.confirm || mismatch || tooShort}
            className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-primary px-6 font-semibold text-white transition-colors hover:bg-primary/90 disabled:opacity-50">
            {state.busy ? 'Changing password…' : 'Change password'}
          </button>
        </form>
      </section>
    </div>
  );
}
