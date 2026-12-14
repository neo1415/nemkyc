/**
 * Add staff: name, work email, role and department. The person gets an email with a temporary
 * password that works once for 72 hours; their first sign-in makes them choose their own.
 *
 * Handles the cases the server answers: the email already belongs to staff (refused), to a
 * customer or broker (asks before giving that account the staff role), and an email that could
 * not be sent (the account exists; offer to send it again).
 */
import React, { useEffect, useId, useState } from 'react';
import { CheckCircle2, Loader2, MailWarning } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Field, fieldProps } from '../auth/AuthFields';
import { AuthError } from '../auth/AuthLayout';
import { ClaimAccessSelector } from './ClaimAccessSelector';
import { STAFF_DEPARTMENTS, defaultDepartmentFor } from '../../config/staffDepartments';
import { addStaff, resendTemporaryPassword, type StaffApiResult, type StaffRole } from '../../services/staffInvites';
import { formatDisplayDateTime } from '../../utils/dateFormatter';

const ROLE_LABELS: Record<StaffRole, string> = {
  claims: 'Claims',
  compliance: 'Compliance',
  admin: 'Admin',
  'super admin': 'Super admin',
};

const ROLE_HINTS: Record<StaffRole, string> = {
  claims: 'Works on the claim types you choose below.',
  compliance: 'Reviews KYC, CDD and NFIU forms.',
  admin: 'Sees every form and looks after claims and compliance staff.',
  'super admin': 'Everything, including adding admins and system settings.',
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Step =
  | { kind: 'form' }
  | { kind: 'existing'; name: string; role: string }
  | { kind: 'done'; email: string; result: StaffApiResult };

interface AddStaffDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called after an account is added or changed, so the list reloads. */
  onAdded: () => void;
  /** Roles the signed-in person may add (from the server). */
  allowedRoles: StaffRole[];
}

const selectClass =
  'h-12 w-full rounded-md border border-input bg-white px-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50';

export function AddStaffDialog({ open, onClose, onAdded, allowedRoles }: AddStaffDialogProps) {
  const id = useId();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<StaffRole | ''>('');
  const [department, setDepartment] = useState('');
  const [claimAccessAll, setClaimAccessAll] = useState(true);
  const [assignedClaimCollections, setAssignedClaimCollections] = useState<string[]>([]);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'form' });

  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => {
      setFullName('');
      setEmail('');
      setRole(allowedRoles.length === 1 ? allowedRoles[0] : '');
      setDepartment('');
      setClaimAccessAll(true);
      setAssignedClaimCollections([]);
      setTouched({});
      setServerError(null);
      setStep({ kind: 'form' });
    }, 200);
    return () => clearTimeout(timer);
  }, [open, allowedRoles]);

  const errors = {
    fullName: fullName.trim() ? undefined : 'Enter their full name',
    email: !email.trim() ? 'Enter their work email' : EMAIL_PATTERN.test(email.trim()) ? undefined : 'Enter an email like name@nem-insurance.com',
    role: role ? undefined : 'Choose a role',
    department: department ? undefined : 'Choose a department',
    claimAccess: role === 'claims' && !claimAccessAll && assignedClaimCollections.length === 0
      ? 'Choose at least one claim type, or give access to all of them'
      : undefined,
  };
  const shown = (key: keyof typeof errors) => (touched[key] ? errors[key] : undefined);
  const touch = (key: string) => setTouched((t) => ({ ...t, [key]: true }));

  const submit = async (convertExisting = false) => {
    setTouched({ fullName: true, email: true, role: true, department: true, claimAccess: true });
    if (Object.values(errors).some(Boolean) || !role) return;
    setSubmitting(true);
    setServerError(null);
    const cleanEmail = email.trim().toLowerCase();
    const result = await addStaff({
      fullName: fullName.trim(),
      email: cleanEmail,
      role,
      department,
      ...(role === 'claims' ? { claimAccessAll, assignedClaimCollections } : {}),
      ...(convertExisting ? { convertExisting: true } : {}),
    });
    setSubmitting(false);

    if (result.ok) {
      setStep({ kind: 'done', email: cleanEmail, result });
      onAdded();
      return;
    }
    if (result.code === 'EXISTING_ACCOUNT') {
      setStep({ kind: 'existing', name: result.existingName || '', role: result.existingRole || 'default' });
      return;
    }
    setStep({ kind: 'form' });
    setServerError(result.error || 'The staff member was not added. Try again.');
  };

  const resend = async () => {
    if (step.kind !== 'done' || !step.result.user) return;
    setResending(true);
    const result = await resendTemporaryPassword(step.result.user.uid);
    setResending(false);
    setStep({
      kind: 'done',
      email: step.email,
      result: result.ok
        ? { ...step.result, emailSent: result.emailSent, emailError: result.emailError, expiresAt: result.expiresAt }
        : { ...step.result, emailSent: false, emailError: result.error || 'The email was not sent.' },
    });
  };

  const close = () => {
    if (!submitting && !resending) onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent
        className="max-h-[92vh] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl border-border bg-white p-5 sm:max-w-lg sm:p-6"
        onInteractOutside={(e) => e.preventDefault()}
      >
        {step.kind === 'done' ? (
          <DoneView step={step} resending={resending} onResend={resend} onClose={close} />
        ) : step.kind === 'existing' ? (
          <>
            <DialogHeader className="text-left">
              <DialogTitle className="text-xl text-foreground">This email already has an account</DialogTitle>
              <DialogDescription className="text-[15px] text-muted-foreground">
                {step.name ? `${step.name} (${email.trim().toLowerCase()})` : email.trim().toLowerCase()} signed up as a{' '}
                {step.role === 'broker' ? 'broker' : 'customer'}. Give that account the {ROLE_LABELS[role as StaffRole]} role? They keep
                their password and we email them that they now have staff access.
              </DialogDescription>
            </DialogHeader>
            {serverError && <AuthError>{serverError}</AuthError>}
            <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={() => setStep({ kind: 'form' })} disabled={submitting}>
                Back
              </Button>
              <Button onClick={() => submit(true)} disabled={submitting}>
                {submitting && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}
                Give staff access
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void submit(false);
            }}
            className="space-y-5"
          >
            <DialogHeader className="text-left">
              <DialogTitle className="text-xl text-foreground">Add staff</DialogTitle>
              <DialogDescription className="text-[15px] text-muted-foreground">
                We email them a temporary password. It works once, for 72 hours, and they choose their own when they first sign in.
              </DialogDescription>
            </DialogHeader>

            {serverError && <AuthError>{serverError}</AuthError>}

            <Field id={`${id}-name`} label="Full name" error={shown('fullName')}>
              <Input
                id={`${id}-name`}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                onBlur={() => touch('fullName')}
                autoComplete="off"
                disabled={submitting}
                {...fieldProps(`${id}-name`, shown('fullName'))}
              />
            </Field>

            <Field id={`${id}-email`} label="Work email" error={shown('email')}>
              <Input
                id={`${id}-email`}
                type="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => touch('email')}
                autoComplete="off"
                disabled={submitting}
                {...fieldProps(`${id}-email`, shown('email'))}
              />
            </Field>

            <div className="grid gap-5 sm:grid-cols-2">
              <Field id={`${id}-role`} label="Role" error={shown('role')} hint={role ? ROLE_HINTS[role] : undefined}>
                <select
                  id={`${id}-role`}
                  value={role}
                  onChange={(e) => {
                    const next = e.target.value as StaffRole;
                    setRole(next);
                    if (!department) setDepartment(defaultDepartmentFor(next));
                  }}
                  onBlur={() => touch('role')}
                  disabled={submitting}
                  aria-invalid={shown('role') ? true : undefined}
                  aria-describedby={shown('role') ? `${id}-role-error` : role ? `${id}-role-hint` : undefined}
                  className={`${selectClass} ${shown('role') ? 'border-destructive' : ''}`}
                >
                  <option value="" disabled>
                    Choose a role
                  </option>
                  {allowedRoles.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </Field>

              <Field id={`${id}-department`} label="Department" error={shown('department')}>
                <select
                  id={`${id}-department`}
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  onBlur={() => touch('department')}
                  disabled={submitting}
                  aria-invalid={shown('department') ? true : undefined}
                  aria-describedby={shown('department') ? `${id}-department-error` : undefined}
                  className={`${selectClass} ${shown('department') ? 'border-destructive' : ''}`}
                >
                  <option value="" disabled>
                    Choose a department
                  </option>
                  {STAFF_DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            {!allowedRoles.includes('admin') && (
              <p className="text-sm text-muted-foreground">Only a super admin can add admins and super admins.</p>
            )}

            {role === 'claims' && (
              <ClaimAccessSelector
                claimAccessAll={claimAccessAll}
                assignedClaimCollections={assignedClaimCollections}
                onClaimAccessAllChange={setClaimAccessAll}
                onAssignedCollectionsChange={setAssignedClaimCollections}
                disabled={submitting}
                error={shown('claimAccess')}
              />
            )}

            <DialogFooter className="flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={close} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}
                {submitting ? 'Sending invite…' : 'Send invite'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DoneView({ step, resending, onResend, onClose }: {
  step: Extract<Step, { kind: 'done' }>;
  resending: boolean;
  onResend: () => void;
  onClose: () => void;
}) {
  const { result, email } = step;
  const expires = result.expiresAt ?? result.user?.expiresAt;
  if (result.converted) {
    return (
      <>
        <DialogHeader className="text-left">
          <CheckCircle2 className="mb-1 h-8 w-8 text-success" aria-hidden />
          <DialogTitle className="text-xl text-foreground">Staff access given</DialogTitle>
          <DialogDescription className="text-[15px] text-muted-foreground">
            {email} can now sign in to the staff panel with their usual password.
            {result.emailSent ? ' We emailed them to say so.' : ' We could not email them, so let them know yourself.'}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </>
    );
  }
  if (!result.emailSent) {
    return (
      <>
        <DialogHeader className="text-left">
          <MailWarning className="mb-1 h-8 w-8 text-warning" aria-hidden />
          <DialogTitle className="text-xl text-foreground">Account added, but the email didn’t send</DialogTitle>
          <DialogDescription className="text-[15px] text-muted-foreground">
            {email} can’t sign in until they get the temporary password. {result.emailError || ''} Send it again now, or later
            from the staff list.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={onClose} disabled={resending}>
            Close
          </Button>
          <Button onClick={onResend} disabled={resending}>
            {resending && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}
            Send email again
          </Button>
        </DialogFooter>
      </>
    );
  }
  return (
    <>
      <DialogHeader className="text-left">
        <CheckCircle2 className="mb-1 h-8 w-8 text-success" aria-hidden />
        <DialogTitle className="text-xl text-foreground">Invite sent</DialogTitle>
        <DialogDescription className="text-[15px] text-muted-foreground">
          We emailed {email} a temporary password
          {expires ? `. It works until ${formatDisplayDateTime(expires, '')}` : ''}. If it runs out or the email goes missing, use
          “Send new password” in the staff list.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </>
  );
}

export default AddStaffDialog;
