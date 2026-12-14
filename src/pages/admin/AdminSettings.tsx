import React, { useCallback, useEffect, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { PageHeader, ErrorState, SkeletonCards, StatusPill } from '../../components/common/States';
import { SectionCard } from '../../components/common/StaffCards';
import StaffPasswordForm from '../../components/admin/StaffPasswordForm';
import { useAuth } from '../../contexts/AuthContext';
import { canOpen } from '../../config/staffAccess';
import {
  SettingsApiError,
  forgetRememberedDevices,
  getStaffSettings,
  saveTwoStep,
  getSystemSettings,
  saveNotificationSettings,
  saveStaffProfile,
  type StaffSettings,
  type SystemSettings,
} from '../../services/staffSettingsApi';

const ROLE_LABEL: Record<string, string> = {
  'super admin': 'Super admin',
  admin: 'Admin',
  claims: 'Claims officer',
  compliance: 'Compliance',
};

/** Your details: name and phone. Email and role are set by a super admin. */
const ProfileCard: React.FC<{ settings: StaffSettings; onSaved: (next: StaffSettings) => void }> = ({ settings, onSaved }) => {
  const { updateProfileName } = useAuth();
  const [name, setName] = useState(settings.profile.name);
  const [phone, setPhone] = useState(settings.profile.phone);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const changed = name.trim() !== settings.profile.name || phone.trim() !== settings.profile.phone;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      const next = await saveStaffProfile({ name, phone });
      onSaved(next);
      setName(next.profile.name);
      setPhone(next.profile.phone);
      updateProfileName?.(next.profile.name);
      setSaved(true);
    } catch (err) {
      setError({ message: err instanceof Error ? err.message : 'Your details were not saved.', field: err instanceof SettingsApiError ? err.field : undefined });
    } finally {
      setSaving(false);
    }
  };

  return (
    <SectionCard title="Your details" description="Your name is shown to colleagues and on decisions you record.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="settings-name" className="text-sm font-medium text-foreground">Name</Label>
          <Input
            id="settings-name"
            value={name}
            onChange={(e) => { setName(e.target.value); setSaved(false); }}
            autoComplete="name"
            maxLength={80}
            aria-invalid={error?.field === 'name' || undefined}
            aria-describedby={error?.field === 'name' ? 'settings-error' : undefined}
            className="h-11 rounded-lg border-input text-[15px]"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="settings-phone" className="text-sm font-medium text-foreground">
            Phone <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Input
            id="settings-phone"
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => { setPhone(e.target.value); setSaved(false); }}
            autoComplete="tel"
            maxLength={20}
            placeholder="+234 803 123 4567"
            aria-invalid={error?.field === 'phone' || undefined}
            aria-describedby={error?.field === 'phone' ? 'settings-error' : undefined}
            className="h-11 rounded-lg border-input text-[15px]"
          />
        </div>
        <dl className="grid grid-cols-1 gap-3 rounded-xl bg-background p-3 text-sm sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-muted-foreground">Email</dt>
            <dd className="break-all font-medium text-foreground">{settings.profile.email || 'Unknown'}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Role</dt>
            <dd className="font-medium text-foreground">{ROLE_LABEL[settings.profile.role] ?? settings.profile.role}</dd>
          </div>
        </dl>
        <p className="text-sm text-muted-foreground">Ask a super admin if your email or role is wrong.</p>
        {error && <p id="settings-error" role="alert" className="rounded-lg bg-destructive-soft p-3 text-sm text-destructive">{error.message}</p>}
        <div className="flex items-center justify-end gap-3">
          {saved && <span role="status" className="text-sm text-success">Saved</span>}
          <Button type="submit" disabled={saving || !changed} className="h-11">{saving ? 'Saving…' : 'Save details'}</Button>
        </div>
      </form>
    </SectionCard>
  );
};

/** Email notifications: each saves as soon as it is ticked or cleared. */
const NotificationsCard: React.FC<{ settings: StaffSettings; onSaved: (next: StaffSettings) => void }> = ({ settings, onSaved }) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const toggle = async (key: string, value: boolean) => {
    setBusyKey(key);
    setMessage(null);
    try {
      const next = await saveNotificationSettings({ [key]: value });
      onSaved(next);
      setMessage({ tone: 'ok', text: value ? 'Turned on. You will get this email.' : 'Turned off. You will not get this email.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Your choice was not saved. Try again.' });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <SectionCard title="Email notifications" description="Choose which emails you get. Shared team mailboxes still get every email.">
      {settings.notificationOptions.length === 0 ? (
        <p className="text-[15px] text-muted-foreground">There are no emails to choose for your role.</p>
      ) : (
        <fieldset className="space-y-1">
          <legend className="sr-only">Email me when</legend>
          <p className="mb-2 text-sm font-medium text-foreground">Email me when</p>
          {settings.notificationOptions.map((option) => (
            <label key={option.key} className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-background">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-primary"
                checked={settings.notifications[option.key] !== false}
                disabled={busyKey !== null}
                onChange={(e) => toggle(option.key, e.target.checked)}
                data-testid={`notify-${option.key}`}
              />
              <span className="text-[15px] text-foreground">{option.label}</span>
              {busyKey === option.key && <span className="ml-auto text-sm text-muted-foreground">Saving…</span>}
            </label>
          ))}
        </fieldset>
      )}
      {message && (
        <p role={message.tone === 'error' ? 'alert' : 'status'} className={message.tone === 'error' ? 'mt-3 rounded-lg bg-destructive-soft p-3 text-sm text-destructive' : 'mt-3 text-sm text-success'}>
          {message.text}
        </p>
      )}
    </SectionCard>
  );
};

/**
 * Two-step sign-in: a code by email after the password, on by default. Each person can turn it
 * off and on for themselves here; a super admin can also do it from the users table. Every change
 * is recorded in the audit and events logs on the server.
 */
const TwoStepCard: React.FC<{ settings: StaffSettings; onSaved: (next: StaffSettings) => void }> = ({ settings, onSaved }) => {
  const twoStep = settings.twoStep;
  const [busy, setBusy] = useState<'switch' | 'forget' | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  if (!twoStep) return null;
  const devices = twoStep.rememberedDevices;
  const serverOff = twoStep.offReason === 'switched-off';

  const change = async (enabled: boolean) => {
    setBusy('switch');
    setMessage(null);
    setConfirmOff(false);
    try {
      await saveTwoStep(enabled);
      onSaved({
        ...settings,
        twoStep: { ...twoStep, on: enabled, offReason: enabled ? null : 'turned-off-by-user', rememberedDevices: enabled ? devices : 0 },
      });
      setMessage({ tone: 'ok', text: enabled ? 'Turned on. We will email you a code when you sign in.' : 'Turned off. You will sign in with your password only.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Two-step sign-in was not changed. Try again.' });
    } finally {
      setBusy(null);
    }
  };

  const forget = async () => {
    setBusy('forget');
    setMessage(null);
    try {
      const result = await forgetRememberedDevices();
      onSaved({ ...settings, twoStep: { ...twoStep, rememberedDevices: 0 } });
      setMessage({ tone: 'ok', text: result.forgotten > 0 ? 'Done. Every device will ask for a code at the next sign-in.' : 'Done. No devices were remembered.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Your remembered devices were not forgotten. Try again.' });
    } finally {
      setBusy(null);
    }
  };

  const explanation = serverOff
    ? 'It is switched off for everyone on the server at the moment. IT will turn it back on.'
    : twoStep.on
      ? `After your password, we email a 6-digit code to ${settings.profile.email || 'your work email'}.`
      : twoStep.offReason === 'turned-off-by-admin'
        ? 'A super admin turned it off for your account. You can turn it back on here.'
        : 'Off. Anyone who learns your password can sign in as you. We recommend turning it back on.';

  return (
    <SectionCard title="Two-step sign-in" description="A code we email you after your password, so a stolen password is not enough to get in.">
      <div className="space-y-4" data-testid="two-step-settings">
        <label className="flex min-h-[48px] cursor-pointer items-center justify-between gap-4 border-b border-border pb-3">
          <span className="text-[15px] font-medium text-foreground">Email me a code when I sign in</span>
          <span className="flex items-center gap-3">
            <StatusPill tone={twoStep.on ? 'success' : 'warning'}>{twoStep.on ? 'On' : 'Off'}</StatusPill>
            <input
              type="checkbox"
              role="switch"
              aria-checked={twoStep.on}
              aria-label="Email me a code when I sign in"
              className="h-5 w-5 shrink-0 accent-primary"
              checked={twoStep.on}
              disabled={busy !== null || serverOff}
              onChange={(e) => (e.target.checked ? change(true) : setConfirmOff(true))}
              data-testid="two-step-switch"
            />
          </span>
        </label>
        <p className="text-[15px] text-foreground">{explanation}</p>
        {confirmOff && (
          <div role="group" aria-label="Turn off two-step sign-in?" className="space-y-3 rounded-xl border border-destructive-line bg-destructive-soft p-3">
            <p className="text-sm text-foreground">
              Turn off two-step sign-in? You will sign in with your password only, and your remembered devices are
              forgotten. The change is recorded.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" className="h-10" onClick={() => setConfirmOff(false)}>Keep it on</Button>
              <Button type="button" className="h-10 bg-destructive text-white hover:bg-destructive-strong" onClick={() => change(false)}>Turn off</Button>
            </div>
          </div>
        )}
        {twoStep.on && (
          <div className="rounded-xl bg-background p-3 text-sm text-muted-foreground">
            {devices === 0
              ? 'No devices are remembered. Tick "Remember this device" when you enter a code to skip it for 30 days on that browser.'
              : `${devices} ${devices === 1 ? 'device skips' : 'devices skip'} the code for up to 30 days. Forget them if you used a shared or lost computer.`}
          </div>
        )}
        {message && (
          <p role={message.tone === 'error' ? 'alert' : 'status'} className={message.tone === 'error' ? 'rounded-lg bg-destructive-soft p-3 text-sm text-destructive' : 'text-sm text-success'}>
            {message.text}
          </p>
        )}
        {twoStep.on && (
          <div className="flex justify-end">
            <Button type="button" variant="outline" className="h-11" disabled={busy !== null || devices === 0} onClick={forget}>
              {busy === 'forget' ? 'Forgetting…' : 'Forget remembered devices'}
            </Button>
          </div>
        )}
      </div>
    </SectionCard>
  );
};

const YesNo: React.FC<{ value: boolean; yes?: string; no?: string }> = ({ value, yes = 'Yes', no = 'No' }) => (
  <StatusPill tone={value ? 'success' : 'neutral'}>{value ? yes : no}</StatusPill>
);

/** Super admin only: what is switched on, as yes/no answers. Changed on the server, not here. */
const SystemCard: React.FC = () => {
  const [system, setSystem] = useState<SystemSettings | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    getSystemSettings().then((data) => { if (!cancelled) setSystem(data); }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, []);

  const rows: { label: string; value: React.ReactNode }[] = system ? [
    { label: 'Environment', value: <StatusPill tone={system.environment === 'production' ? 'info' : 'warning'}>{system.environment}{system.usingEmulators ? ' (local emulators)' : ''}</StatusPill> },
    { label: 'Emails are sent', value: <YesNo value={system.email.sending} no={system.email.configured ? 'No, held back' : 'No, not set up'} /> },
    { label: 'Some addresses held back', value: <YesNo value={system.email.someAddressesHeldBack} /> },
    { label: 'Identity checks', value: <StatusPill tone={system.verification.mode === 'live' ? 'success' : 'warning'}>{system.verification.mode === 'live' ? 'Live' : system.verification.mode === 'mock' ? 'Test (mock)' : 'Other'}</StatusPill> },
    { label: 'Test identity answers', value: <YesNo value={system.verification.mockProviders} yes="On" no="Off" /> },
    { label: 'NIN lookup set up', value: <YesNo value={system.providers.ninLookup} /> },
    { label: 'CAC lookup set up', value: <YesNo value={system.providers.cacLookup} /> },
    { label: 'Paystack set up', value: <YesNo value={system.providers.paystack} /> },
    { label: 'Document reading set up', value: <YesNo value={system.providers.documentReading} /> },
    { label: 'Human check on guest forms', value: <YesNo value={system.providers.humanCheck} yes="On" no="Off" /> },
    { label: 'Staff sign-in code by email', value: <YesNo value={system.staffEmailCodes !== false} yes="On" no="Off (switched off)" /> },
    { label: 'Authenticator app required for', value: system.twoStepSignInRoles.length ? system.twoStepSignInRoles.join(', ') : 'Nobody yet' },
    { label: 'Events log', value: <YesNo value={system.eventsLog} yes="On" no="Off" /> },
    { label: 'Visitor location lookup', value: <YesNo value={system.ipLocation} yes="On" no="Off" /> },
    { label: 'Shared request limits', value: <YesNo value={system.sharedRateLimits} yes="On" no="Off" /> },
  ] : [];

  return (
    <SectionCard title="System" description="Read only. These are set on the server by the IT team; no keys or passwords are shown." className="lg:col-span-2">
      {failed && <p role="alert" className="text-[15px] text-destructive">The system settings didn’t load. Refresh the page to try again.</p>}
      {!failed && !system && <SkeletonCards count={1} label="Loading system settings" />}
      {system && (
        <dl className="grid grid-cols-1 gap-x-8 sm:grid-cols-2" data-testid="system-settings">
          {rows.map((row) => (
            <div key={row.label} className="flex min-h-[44px] items-center justify-between gap-4 border-b border-border py-2">
              <dt className="text-sm text-muted-foreground">{row.label}</dt>
              <dd className="text-right text-sm font-medium text-foreground">{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </SectionCard>
  );
};

/** /admin/settings: every staff role. The System card is for super admins only. */
const AdminSettings: React.FC = () => {
  const { user } = useAuth();
  const [settings, setSettings] = useState<StaffSettings | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    getStaffSettings().then(setSettings).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Your details, password, sign-in and the emails you get." />
      {failed && <ErrorState title="Your settings didn’t load" onRetry={load} />}
      {!failed && !settings && <SkeletonCards count={3} label="Loading your settings" />}
      {settings && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <ProfileCard settings={settings} onSaved={setSettings} />
          <SectionCard title="Password" description="At least 8 characters, with at least one letter and one number. Any symbols are fine.">
            <StaffPasswordForm />
          </SectionCard>
          <NotificationsCard settings={settings} onSaved={setSettings} />
          <TwoStepCard settings={settings} onSaved={setSettings} />
          {canOpen(user?.role, 'systemSettings') && <SystemCard />}
        </div>
      )}
    </div>
  );
};

export default AdminSettings;
