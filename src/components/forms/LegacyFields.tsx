import React from 'react';
import { useFormContext } from 'react-hook-form';
import { get } from 'lodash';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import DatePicker from '@/components/common/DatePicker';
import { cn } from '@/lib/utils';
import { SignatureField } from './SignatureField';
import { CityInput, CountryInput, StateInput, useStatesForCity } from './places/PlaceInputs';
import { findCountry } from './places/countries';
import { resolveCity, countryForState } from './places/cityLookup';
import { digitsInputProps, digitsOnlyChange, fieldKey, isIdentityNumberField } from './digitsOnly';

/**
 * The fields every hand-written form (KYC, CDD, NFIU, claims) uses, in one place so they look and
 * behave the same. Each form used to carry its own copy of these.
 *
 * Some answers get a better control from the field's name alone, the same on every form:
 *   - ...country / ...Country, ...nationality: a searchable list with flags (stores the same text);
 *   - city, with a state or country next to it: city suggestions that fill state and country;
 *   - state, with a city next to it: only the states that city could be in;
 *   - NIN / BVN numbers: digits only, 11 at most;
 *   - signature: the shared typed signature.
 */

type ErrorLike = { message?: unknown } | undefined;

const errorText = (error: ErrorLike) => (error?.message ? String(error.message) : undefined);

function FieldLabel({ htmlFor, label, required }: { htmlFor?: string; label: React.ReactNode; required?: boolean }) {
  return (
    <Label htmlFor={htmlFor} className="text-foreground">
      {label}
      {required && <span className="required-asterisk" aria-hidden>*</span>}
      {required && <span className="sr-only"> (required)</span>}
    </Label>
  );
}

/** The single error line under a field. Only the form's own rule speaks, once. */
export function FieldError({ id, error }: { id: string; error?: string }) {
  if (!error) return null;
  return <p id={id} className="text-sm font-medium text-destructive">{error}</p>;
}

const sibling = (name: string, key: string) => {
  const parts = name.split('.');
  parts[parts.length - 1] = key;
  return parts.join('.');
};

type PlaceKindOfField = 'country' | 'nationality' | 'city' | 'state' | null;

/** Which place control a field gets, from its name and the fields next to it. */
export function placeKindOf(name: string, hasValue: (path: string) => boolean): PlaceKindOfField {
  const key = fieldKey(name);
  if (/nationality$/i.test(key)) return 'nationality';
  if (/country$/i.test(key)) return 'country';
  if (key === 'city' && (hasValue(sibling(name, 'state')) || hasValue(sibling(name, 'country')))) return 'city';
  if (key === 'state' && hasValue(sibling(name, 'city'))) return 'state';
  return null;
}

/** Country, nationality, city or state, bound to the form. */
function PlaceField({ name, label, required, kind, extraOptions }: {
  name: string; label: React.ReactNode; required?: boolean; kind: Exclude<PlaceKindOfField, null>; extraOptions?: string[];
}) {
  const { register, watch, setValue, getValues, clearErrors, formState: { errors } } = useFormContext();
  const error = errorText(get(errors, name));
  const raw = watch(name);
  const value = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  const registration = register(name);
  const cityPath = sibling(name, 'city');
  const statePath = sibling(name, 'state');
  const countryPath = sibling(name, 'country');
  const cityStates = useStatesForCity(kind === 'state' ? watch(cityPath) : undefined);

  const set = (path: string, text: string) => {
    setValue(path, text, { shouldDirty: true });
    if (get(errors, path)) clearErrors(path);
  };
  const fill = (values: { state?: string; country?: string }) => {
    if (values.state !== undefined) set(statePath, values.state);
    if (values.country !== undefined) set(countryPath, values.country);
  };
  const common = {
    id: name,
    name,
    value,
    onChange: (text: string) => set(name, text),
    invalid: !!error,
    'aria-describedby': error ? `${name}-error` : undefined,
    'aria-required': required,
    inputRef: registration.ref,
    onBlur: registration.onBlur,
  };
  const current = () => ({ state: getValues(statePath), country: getValues(countryPath) });

  return (
    <div className="space-y-2">
      <FieldLabel htmlFor={name} label={label} required={required} />
      {kind === 'country' || kind === 'nationality' ? (
        <CountryInput {...common} kind={kind} extraOptions={extraOptions} />
      ) : kind === 'city' ? (
        <CityInput {...common} onPlaces={matches => fill(resolveCity(matches, current()).fill)} />
      ) : (
        <StateInput
          {...common}
          cityStates={cityStates}
          country={watch(countryPath)}
          onPlace={match => fill(countryForState(match, current()))}
        />
      )}
      <FieldError id={`${name}-error`} error={error} />
    </div>
  );
}

type FormFieldProps = {
  name: string;
  label: React.ReactNode;
  required?: boolean;
  type?: string;
  maxLength?: number;
  placeholder?: string;
  /** Called with the input element too (e.g. to attach NIN autofill). */
  inputRef?: (element: HTMLInputElement | null) => void;
  /** Number-only answer (account numbers whose rule is digits only). NIN and BVN are always. */
  digitsOnly?: boolean;
  /** Treat any field with "phone" in its name as a phone number (two claim forms did). */
  phoneByName?: boolean;
  /** Turn off the place control for this field. */
  plain?: boolean;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'name' | 'type' | 'maxLength' | 'placeholder' | 'required'>;

const PHONE_KEYS = /[0-9+\-()\s]/;

/** A text answer. */
export function FormField({
  name, label, required = false, type = 'text', maxLength, placeholder, inputRef, digitsOnly, phoneByName, plain, ...props
}: FormFieldProps) {
  const { register, getValues, formState: { errors }, clearErrors } = useFormContext();
  const key = fieldKey(name);

  if (/^signature(OfPolicyholder)?$/.test(key)) {
    return <SignatureField name={name} label={label} required={required} placeholder={placeholder} maxLength={maxLength} />;
  }
  const place = plain ? null : placeKindOf(name, path => getValues(path) !== undefined);
  if (place) return <PlaceField name={name} label={label} required={required} kind={place} />;

  return <TextInputField {...{ name, label, required, type, maxLength, placeholder, inputRef, digitsOnly, phoneByName, register, errors, clearErrors, props }} />;
}

function TextInputField({ name, label, required, type, maxLength, placeholder, inputRef, digitsOnly, phoneByName, register, errors, clearErrors, props }: {
  name: string; label: React.ReactNode; required: boolean; type: string; maxLength?: number; placeholder?: string;
  inputRef?: (element: HTMLInputElement | null) => void; digitsOnly?: boolean; phoneByName?: boolean;
  register: ReturnType<typeof useFormContext>['register'];
  errors: Record<string, unknown>;
  clearErrors: ReturnType<typeof useFormContext>['clearErrors'];
  props: React.InputHTMLAttributes<HTMLInputElement>;
}) {
  const error = errorText(get(errors, name) as ErrorLike);
  const numberOnly = digitsOnly ?? isIdentityNumberField(name);
  const limit = maxLength ?? (isIdentityNumberField(name) ? 11 : undefined);
  const isPhone = type === 'tel' || (phoneByName && /phone/i.test(name));
  const registration = register(name, { onChange: () => { if (error) clearErrors(name); } });
  const onChange = numberOnly ? digitsOnlyChange(registration.onChange, limit) : registration.onChange;
  const phoneProps = isPhone && !numberOnly ? {
    pattern: '[0-9+\\-()\\s]*',
    onKeyPress: (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key.length === 1 && !PHONE_KEYS.test(e.key)) e.preventDefault(); },
  } : {};
  const errorId = `${name}-error`;

  return (
    <div className="space-y-2">
      <FieldLabel htmlFor={name} label={label} required={required} />
      <Input
        id={name}
        type={isPhone ? 'tel' : type}
        maxLength={limit}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        aria-required={required || undefined}
        {...registration}
        onChange={onChange}
        ref={element => { registration.ref(element); inputRef?.(element); }}
        className={cn('w-full', error && 'border-destructive', numberOnly && 'tabular-nums tracking-wide')}
        {...(numberOnly ? digitsInputProps(limit) : {})}
        {...phoneProps}
        {...props}
      />
      <FieldError id={errorId} error={error} />
    </div>
  );
}

type FormTextareaProps = {
  name: string;
  label: React.ReactNode;
  required?: boolean;
  /** For the counter. */
  maxLength?: number;
  /** Stop typing at maxLength (forms that always did). Otherwise the counter only informs. */
  enforceMaxLength?: boolean;
  placeholder?: string;
  rows?: number;
} & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'name' | 'maxLength' | 'placeholder' | 'rows' | 'required'>;

/** A longer answer, with a character count. */
export function FormTextarea({ name, label, required = false, maxLength = 2500, enforceMaxLength = false, placeholder, rows, ...props }: FormTextareaProps) {
  const { register, watch, formState: { errors }, clearErrors } = useFormContext();
  const error = errorText(get(errors, name));
  const current = watch(name);
  const length = typeof current === 'string' ? current.length : 0;
  const errorId = `${name}-error`;
  return (
    <div className="space-y-2">
      <FieldLabel htmlFor={name} label={label} required={required} />
      <Textarea
        id={name}
        rows={rows}
        placeholder={placeholder}
        maxLength={enforceMaxLength ? maxLength : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        aria-required={required || undefined}
        {...register(name, { onChange: () => { if (error) clearErrors(name); } })}
        className={cn(error && 'border-destructive')}
        {...props}
      />
      <div className="flex items-start justify-between gap-3">
        <FieldError id={errorId} error={error} />
        <span className={cn('ml-auto text-xs tabular-nums', length > maxLength ? 'font-medium text-destructive' : 'text-muted-foreground')}>
          {length}/{maxLength}
        </span>
      </div>
    </div>
  );
}

type SelectOption = string | { value: string; label: React.ReactNode };

type FormSelectProps = {
  name: string;
  label: React.ReactNode;
  required?: boolean;
  placeholder?: string;
  /** Either <SelectItem> children or options. A plain string option stores its lower-case text. */
  options?: SelectOption[];
  children?: React.ReactNode;
  disabled?: boolean;
};

const optionValue = (option: SelectOption) => (typeof option === 'string' ? option.toLowerCase() : option.value);
const optionLabel = (option: SelectOption) => (typeof option === 'string' ? option : option.label);

/** A choice from a list. Country and nationality lists become the searchable list with flags. */
export function FormSelect({ name, label, required = false, placeholder, options, children, disabled }: FormSelectProps) {
  const { setValue, watch, formState: { errors }, clearErrors } = useFormContext();
  const value = watch(name);
  const error = errorText(get(errors, name));
  const key = fieldKey(name);

  if (!children && options && /(country|nationality)$/i.test(key)) {
    // Keep any choice that is not a country (e.g. "Other") so it can still be picked.
    const extras = options.map(optionValue).filter(v => !findCountry(v));
    return (
      <PlaceField name={name} label={label} required={required}
        kind={/nationality$/i.test(key) ? 'nationality' : 'country'} extraOptions={extras} />
    );
  }

  const errorId = `${name}-error`;
  return (
    <div className="space-y-2">
      <FieldLabel htmlFor={name} label={label} required={required} />
      <Select
        value={value || ''}
        disabled={disabled}
        onValueChange={next => {
          setValue(name, next, { shouldDirty: true });
          if (error) clearErrors(name);
        }}
      >
        <SelectTrigger
          id={name}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={cn('w-full', error && 'border-destructive')}
        >
          <SelectValue placeholder={placeholder ?? (typeof label === 'string' ? `Select ${label.toLowerCase()}` : 'Select')} />
        </SelectTrigger>
        <SelectContent>
          {children ?? options?.map(option => (
            <SelectItem key={optionValue(option)} value={optionValue(option)}>{optionLabel(option)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldError id={errorId} error={error} />
    </div>
  );
}

/** A date: type it as DD/MM/YYYY or pick it from a calendar. */
export function FormDatePicker({ name, label, required = false, storeAs }: {
  name: string; label: string; required?: boolean; storeAs?: 'local-date' | 'utc-midnight';
}) {
  return <DatePicker name={name} label={label} required={required} storeAs={storeAs} />;
}
