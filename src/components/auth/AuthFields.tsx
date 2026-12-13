import React from 'react';
import { Check, X } from 'lucide-react';
import { Label } from '../ui/label';

/** Label, hint and error for one account-page field, wired for screen readers. */
export const Field: React.FC<{ id: string; label: string; hint?: string; error?: string; children: React.ReactNode }> = ({
  id,
  label,
  hint,
  error,
  children,
}) => (
  <div className="space-y-2">
    <Label htmlFor={id} className="text-[15px] font-medium">
      {label}
    </Label>
    {children}
    {hint && !error && (
      <p id={`${id}-hint`} className="text-sm text-[#5b5150]">
        {hint}
      </p>
    )}
    {error && (
      <p id={`${id}-error`} className="text-sm font-medium text-[#b42318]">
        {error}
      </p>
    )}
  </div>
);

/** Props for the input inside a `Field`: error state, described-by and the tall input size. */
export const fieldProps = (id: string, error: string | undefined, hint?: boolean) => ({
  'aria-invalid': error ? true : undefined,
  'aria-describedby': error ? `${id}-error` : hint ? `${id}-hint` : undefined,
  className: `h-12 text-base ${error ? 'border-[#b42318]' : ''}`,
});

/** Live checklist of password rules. */
export const PasswordRules: React.FC<{ rules: { key: string; label: string; valid: boolean }[] }> = ({ rules }) => (
  <div id="password-rules" className="mt-2 rounded-xl border border-[#ece3df] bg-white p-3 text-sm">
    <p className="mb-2 font-medium text-[#3d3534]">Your password needs:</p>
    <ul className="space-y-1">
      {rules.map((rule) => (
        <li key={rule.key} className={`flex items-center gap-2 ${rule.valid ? 'text-[#067647]' : 'text-[#5b5150]'}`}>
          {rule.valid ? <Check className="h-4 w-4" aria-hidden /> : <X className="h-4 w-4 text-[#b9aaa5]" aria-hidden />}
          <span>{rule.label}</span>
          <span className="sr-only">{rule.valid ? '(done)' : '(not yet)'}</span>
        </li>
      ))}
    </ul>
  </div>
);

/** "Passwords match" confirmation under the second password field. */
export const PasswordsMatch: React.FC = () => (
  <p className="flex items-center gap-1 text-sm text-[#067647]">
    <Check className="h-4 w-4" aria-hidden /> Passwords match
  </p>
);
