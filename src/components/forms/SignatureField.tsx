import React from 'react';
import { useFormContext } from 'react-hook-form';
import { get } from 'lodash';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

type BoxProps = {
  id: string;
  label: React.ReactNode;
  required?: boolean;
  value: string;
  error?: string;
  hint?: string;
  placeholder?: string;
  inputProps: React.InputHTMLAttributes<HTMLInputElement> & { ref?: React.Ref<HTMLInputElement> };
};

/**
 * The one digital signature every form uses: the person types their full name, and it is shown
 * back as a signature with today's date. The answer stored is the typed name, as before.
 */
export function SignatureBox({ id, label, required, value, error, hint, placeholder, inputProps }: BoxProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="space-y-2" data-field={id}>
      <Label htmlFor={id} className="text-foreground">
        {label}
        {required && <span className="required-asterisk" aria-hidden>*</span>}
        {required && <span className="sr-only"> (required)</span>}
      </Label>
      <p id={hintId} className="text-sm text-muted-foreground">{hint ?? 'Type your full name. This is your signature.'}</p>
      <Input
        id={id}
        autoComplete="name"
        placeholder={placeholder ?? 'Your full name'}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, error ? errorId : ''].filter(Boolean).join(' ')}
        aria-required={required || undefined}
        className={cn(error && 'border-destructive')}
        {...inputProps}
      />
      {value?.trim() && (
        <div className="flex flex-wrap items-end justify-between gap-2 rounded-lg border border-dashed border-input bg-background px-4 py-3" data-testid="signature-preview">
          <span className="font-signature min-w-0 break-words text-2xl text-foreground">{value}</span>
          <span className="text-xs text-muted-foreground">Signed on {today()}</span>
        </div>
      )}
      {error && <p id={errorId} className="text-sm font-medium text-destructive">{error}</p>}
    </div>
  );
}

type FieldProps = { name: string; label?: React.ReactNode; required?: boolean; placeholder?: string; hint?: string; maxLength?: number };

/** SignatureBox bound to react-hook-form, for the hand-written forms. */
export function SignatureField({ name, label = 'Digital signature', required = false, placeholder, hint, maxLength }: FieldProps) {
  const { register, watch, formState: { errors }, clearErrors } = useFormContext();
  const error = get(errors, name);
  const value = watch(name);
  const registration = register(name, { onChange: () => { if (error) clearErrors(name); } });
  return (
    <SignatureBox
      id={name}
      label={label}
      required={required}
      value={typeof value === 'string' ? value : ''}
      error={error?.message?.toString()}
      hint={hint}
      placeholder={placeholder}
      inputProps={{ ...registration, maxLength }}
    />
  );
}

export default SignatureField;
