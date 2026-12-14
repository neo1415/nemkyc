import React, { useEffect, useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { get } from 'lodash';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/AuthContext';
import { useAutoFill } from '@/hooks/useAutoFill';
import { useRealtimeVerificationValidation } from '@/hooks/useRealtimeVerificationValidation';
import type { FieldValidationConfig, FormTypeWithValidation } from '@/types/realtimeVerificationValidation';
import { IdentifierType } from '@/types/autoFill';
import { getValidationConfigForForm } from '@/config/realtimeValidationConfig';
import { digitsInputProps, digitsOnlyChange } from '@/components/forms/digitsOnly';

interface VerifiedIdentifierFieldProps {
  name: string;
  label: string;
  formId: string;
  formType: FormTypeWithValidation;
  identifierType: 'NIN' | 'CAC';
  fieldsToValidate?: FieldValidationConfig[];
  required?: boolean;
  maxLength?: number;
}

/** Identifier input with the same guest autofill and authenticated mismatch checks used by KYC. */
const VerifiedIdentifierField: React.FC<VerifiedIdentifierFieldProps> = ({
  name, label, formId, formType, identifierType, fieldsToValidate, required, maxLength,
}) => {
  const formMethods = useFormContext();
  const { user } = useAuth();
  const [inputElement, setInputElement] = useState<HTMLInputElement | null>(null);
  const [formElement, setFormElement] = useState<HTMLFormElement | null>(null);
  const error = get(formMethods.formState.errors, name);
  const registration = formMethods.register(name, {
    onChange: () => error && formMethods.clearErrors(name),
  });

  const autoFill = useAutoFill({
    formElement,
    identifierType: identifierType === 'NIN' ? IdentifierType.NIN : IdentifierType.CAC,
    userId: user?.uid,
    formId,
    userName: user?.name || undefined,
    userEmail: user?.email || undefined,
    reactHookFormSetValue: formMethods.setValue,
    reactHookFormGetValues: formMethods.getValues,
    requireAuth: false,
  });

  const realtimeValidation = useRealtimeVerificationValidation({
    formType,
    identifierFieldName: name,
    identifierType,
    fieldsToValidate: fieldsToValidate || getValidationConfigForForm(formType).fieldsToValidate,
    formMethods,
    isAuthenticated: Boolean(user),
  });
  const attachAutoFill = autoFill.attachToField;
  const attachRealtimeValidation = realtimeValidation.attachToIdentifierField;

  useEffect(() => {
    if (!inputElement || !formElement) return;
    attachAutoFill(inputElement);
    const detachRealtimeValidation = user ? attachRealtimeValidation(inputElement) : undefined;
    return () => detachRealtimeValidation?.();
  }, [inputElement, formElement, attachAutoFill, attachRealtimeValidation, user]);

  return (
    <div className="space-y-2">
      <Label htmlFor={name} className="text-foreground">
        {label}{required && <span className="required-asterisk" aria-hidden>*</span>}
        {required && <span className="sr-only"> (required)</span>}
      </Label>
      <Input
        id={name}
        maxLength={maxLength}
        {...registration}
        {...(identifierType === 'NIN' ? { ...digitsInputProps(maxLength ?? 11), onChange: digitsOnlyChange(registration.onChange, maxLength ?? 11) } : {})}
        ref={(element) => {
          registration.ref(element);
          setInputElement(element);
          setFormElement(element?.form || null);
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${name}-status`}
        className={error ? 'border-destructive' : ''}
      />
      <div id={`${name}-status`} className="space-y-1">
      {autoFill.state.status === 'idle' && (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          Enter the {identifierType === 'NIN' ? '11-digit NIN' : 'CAC/RC number'}; verification starts when you leave this field.
        </p>
      )}
      {autoFill.state.status === 'loading' && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
          Checking your {identifierType} and filling in your details…
        </p>
      )}
      {autoFill.state.status === 'success' && (
        <p className="flex items-center gap-1.5 text-sm font-medium text-success" aria-live="polite">
          <CheckCircle2 className="h-4 w-4" aria-hidden />
          {identifierType} verified successfully.
        </p>
      )}
      {autoFill.state.error && <p className="text-sm font-medium text-destructive">{autoFill.state.error.message}</p>}
      {error && <p className="text-sm font-medium text-destructive">{error.message?.toString()}</p>}
      </div>
    </div>
  );
};

export default VerifiedIdentifierField;
