import { useId, useRef, type ReactNode } from 'react';
import type { Answers, Field } from '../types';
import { isFieldRequired, isFieldVisible } from '../conditions';
import { COMMON_COUNTRIES, NIGERIAN_STATES, normaliseOptions } from './options';
import { CityInput, CountryInput, StateInput, useStatesForCity } from '@/components/forms/places/PlaceInputs';
import { findCountry } from '@/components/forms/places/countries';
import { countryForState, resolveCity } from '@/components/forms/places/cityLookup';
import { SignatureBox } from '@/components/forms/SignatureField';
import { keepDigits } from '@/components/forms/digitsOnly';

export type UploadedFile = { name: string; size: number; type: string; url?: string; file?: File };
export type FileUploader = (field: Field, file: File) => Promise<UploadedFile>;

type Props = {
  field: Field;
  value: unknown;
  onChange: (value: unknown) => void;
  error?: string;
  /** Errors for repeater rows, keyed by "<key>[i].<childKey>". */
  errors?: Record<string, string>;
  /** Full answers (for conditions inside repeaters). */
  answers: Answers;
  context?: Answers;
  /** Current repeater row, for row-scoped conditions. */
  row?: Answers;
  path?: string;
  uploadFile?: FileUploader;
  disabled?: boolean;
  /** The other questions at the same level (section or repeater row), for city -> state -> country. */
  peers?: Field[];
  /**
   * Sets several questions at the same level at once (this one included), used to fill an empty
   * state or country from the city.
   */
  setPeers?: (updates: Record<string, unknown>) => void;
};

const inputCls = (invalid: boolean) =>
  `w-full min-h-[48px] rounded-lg border bg-white px-3.5 text-base text-foreground outline-none transition-shadow focus:ring-4 ` +
  (invalid ? 'border-destructive focus:ring-destructive/20' : 'border-input hover:border-muted-foreground/60 focus:border-primary focus:ring-primary/15');

const NUMERIC_IDS: Field['type'][] = ['nin', 'bvn', 'accountNumber'];

/** NIN and BVN always; an account number when its rule is digits only. Letters cannot be typed. */
export const isDigitsOnly = (f: Field) =>
  f.type === 'nin' || f.type === 'bvn'
  || (f.type === 'accountNumber' && /^\^(\\d|\[0-9\])\+\$$/.test(f.validation?.pattern ?? ''));

const autoComplete = (f: Field): string | undefined => {
  const k = f.key.toLowerCase();
  if (f.type === 'email') return 'email';
  if (f.type === 'phone') return 'tel';
  if (/firstname/.test(k)) return 'given-name';
  if (/surname|lastname/.test(k)) return 'family-name';
  if (/middlename/.test(k)) return 'additional-name';
  if (f.type === 'address' || /address/.test(k)) return 'street-address';
  if (/dateofbirth|dob/.test(k)) return 'bday';
  return undefined;
};

export function FieldShell({ field, id, required, error, children, as = 'div' }: { field: Field; id: string; required: boolean; error?: string; children: ReactNode; as?: 'div' | 'fieldset' }) {
  const hintId = field.helpText ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const labelContent = (
    <>
      {field.label}
      {!required && <>{' '}<span className="ml-0.5 font-normal text-muted-foreground">(optional)</span></>}
    </>
  );
  const Tag = as;
  return (
    <Tag className="flex flex-col gap-2 border-0 p-0 m-0 min-w-0" data-field={field.key}>
      {as === 'fieldset'
        ? <legend className="mb-2 text-[15px] font-semibold text-foreground">{labelContent}</legend>
        : <label htmlFor={id} className="text-[15px] font-semibold text-foreground">{labelContent}</label>}
      {field.helpText && <p id={hintId} className="-mt-1 text-sm text-muted-foreground">{field.helpText}</p>}
      {children}
      {error && (
        <p id={errId} role="alert" className="flex items-center gap-1.5 text-sm font-medium text-destructive">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 flex-none" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16h.01" /></svg>
          {error}
        </p>
      )}
    </Tag>
  );
}

export function FieldControl(props: Props) {
  const { field, value } = props;
  // Country, nationality, city and state get the shared place controls (searchable, with flags).
  const place = placeKind(field);
  if (place) return <PlaceControl {...props} kind={place} />;
  if (field.type === 'signature') return <SignatureControl {...props} />;
  return <BasicFieldControl {...props} value={value} />;
}

type PlaceKind = 'country' | 'nationality' | 'city' | 'state';
const placeKind = (field: Field): PlaceKind | null => {
  const opts = normaliseOptions(field);
  const countryLike = opts.length === 0 || opts.filter(o => findCountry(o.value)).length >= Math.ceil(opts.length / 2);
  if (/nationality$/i.test(field.key) && (field.type === 'text' || field.type === 'select' || field.type === 'country') && countryLike) return 'nationality';
  if (field.type === 'country' || (field.type === 'select' && /country$/i.test(field.key) && countryLike)) return 'country';
  if (field.type === 'city') return 'city';
  if (field.type === 'state' && opts.length === 0) return 'state';
  return null;
};

function PlaceControl({ field, value, onChange, error, answers, context, row, path, disabled, peers = [], setPeers, kind }: Props & { kind: PlaceKind }) {
  const autoId = useId();
  const id = `f-${(path ?? field.key).replace(/[^\w-]/g, '_')}-${autoId.replace(/:/g, '')}`;
  const required = isFieldRequired(field, answers, row, context);
  const describedBy = [field.helpText ? `${id}-hint` : '', error ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined;
  const scope = row ?? answers;
  const peerOf = (type: Field['type']) => peers.find(p => p.type === type && p.key !== field.key);
  const statePeer = peerOf('state');
  const countryPeer = peerOf('country');
  const cityPeer = peerOf('city');
  const text = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
  const cityStates = useStatesForCity(kind === 'state' && cityPeer ? text(scope[cityPeer.key]) : undefined);
  // The latest text in this box: a chosen suggestion and the fill it causes arrive in one event.
  const latest = useRef<string | null>(null);
  const fill = (values: { state?: string; country?: string }) => {
    const updates: Record<string, unknown> = {};
    if (values.state !== undefined && statePeer) updates[statePeer.key] = values.state;
    if (values.country !== undefined && countryPeer) updates[countryPeer.key] = values.country;
    if (Object.keys(updates).length === 0 || !setPeers) return;
    setPeers({ [field.key]: latest.current ?? value, ...updates });
  };
  const current = () => ({
    state: statePeer ? text(scope[statePeer.key]) : 'set',
    country: countryPeer ? text(scope[countryPeer.key]) : 'set',
  });
  const common = {
    id, value: text(value), onChange: (v: string) => { latest.current = v; onChange(v); }, invalid: !!error, disabled,
    placeholder: field.placeholder, 'aria-describedby': describedBy, 'aria-required': required,
  };
  const extras = normaliseOptions(field).map(o => o.value).filter(v => !findCountry(v));
  return (
    <FieldShell field={field} id={id} required={required} error={error}>
      {kind === 'country' || kind === 'nationality' ? (
        <CountryInput {...common} kind={kind} extraOptions={extras} />
      ) : kind === 'city' ? (
        <CityInput {...common} onPlaces={matches => fill(resolveCity(matches, current()).fill)} />
      ) : (
        <StateInput {...common} cityStates={cityStates}
          country={countryPeer ? text(scope[countryPeer.key]) : undefined}
          onPlace={match => fill(countryForState(match, current()))} />
      )}
    </FieldShell>
  );
}

function SignatureControl({ field, value, onChange, error, answers, context, row, path, disabled }: Props) {
  const autoId = useId();
  const id = `f-${(path ?? field.key).replace(/[^\w-]/g, '_')}-${autoId.replace(/:/g, '')}`;
  const required = isFieldRequired(field, answers, row, context);
  const str = typeof value === 'string' ? value : '';
  return (
    <div data-field={field.key}>
      <SignatureBox
        id={id}
        label={<>{field.label}{!required && <span className="ml-1 font-normal text-muted-foreground">(optional)</span>}</>}
        value={str}
        error={error}
        hint={field.helpText}
        placeholder={field.placeholder}
        inputProps={{ value: str, disabled, maxLength: field.validation?.maxLength, onChange: e => onChange(e.target.value) }}
      />
    </div>
  );
}

function BasicFieldControl({ field, value, onChange, error, errors = {}, answers, context, row: currentRow, path, uploadFile, disabled }: Props) {
  const autoId = useId();
  const id = `f-${(path ?? field.key).replace(/[^\w-]/g, '_')}-${autoId.replace(/:/g, '')}`;
  const required = isFieldRequired(field, answers, currentRow, context);
  const describedBy = [field.helpText ? `${id}-hint` : '', error ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined;
  const common = { id, 'aria-invalid': !!error || undefined, 'aria-describedby': describedBy, 'aria-required': required || undefined, disabled };
  const str = value === undefined || value === null ? '' : String(value);
  const opts = normaliseOptions(field);

  if (field.type === 'static') {
    return (
      <div className="rounded-xl bg-muted/50 p-4 text-sm leading-relaxed" data-field={field.key}>
        <p className="font-semibold">{field.label}</p>
        {(field.helpText || typeof field.defaultValue === 'string') && <p className="mt-1 text-muted-foreground whitespace-pre-line">{field.helpText ?? String(field.defaultValue)}</p>}
      </div>
    );
  }

  if (field.type === 'checkbox') {
    const checked = value === true || value === 'true';
    return (
      <div className="flex flex-col gap-2" data-field={field.key}>
        <label htmlFor={id} className="flex items-start gap-3 text-[15px] leading-snug cursor-pointer">
          <input type="checkbox" {...common} checked={checked} onChange={e => onChange(e.target.checked)}
            className="mt-0.5 h-5 w-5 flex-none rounded border-input accent-primary" />
          <span>{field.label}{!required && <>{' '}<span className="text-muted-foreground">(optional)</span></>}</span>
        </label>
        {field.helpText && <p id={`${id}-hint`} className="pl-8 text-sm text-muted-foreground">{field.helpText}</p>}
        {error && <p id={`${id}-err`} role="alert" className="pl-8 text-sm font-medium text-destructive">{error}</p>}
      </div>
    );
  }

  if (field.type === 'yesno' || field.type === 'radio') {
    const choices = opts.length ? opts : [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }];
    const segmented = choices.length <= 3 && choices.every(c => c.label.length <= 24);
    return (
      <FieldShell field={field} id={id} required={required} error={error} as="fieldset">
        <div role="radiogroup" aria-describedby={describedBy} aria-invalid={!!error || undefined}
          className={segmented ? 'inline-flex w-fit gap-1 rounded-xl bg-muted p-1' : 'grid gap-2'}>
          {choices.map(c => {
            const on = str === c.value;
            return (
              <label key={c.value} className={segmented
                ? `flex min-h-[44px] cursor-pointer items-center rounded-lg px-5 text-[15px] font-semibold transition-colors ${on ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`
                : `flex min-h-[52px] cursor-pointer items-center gap-3 rounded-xl border px-4 text-[15px] transition-colors ${on ? 'border-primary bg-primary/5 font-semibold' : 'border-input bg-white hover:border-muted-foreground/60'}`}>
                <input type="radio" name={id} value={c.value} checked={on} disabled={disabled}
                  onChange={() => onChange(c.value)} className={segmented ? 'sr-only' : 'h-4 w-4 accent-primary'} />
                {c.label}
              </label>
            );
          })}
        </div>
      </FieldShell>
    );
  }

  if (field.type === 'multiselect') {
    const arr = Array.isArray(value) ? (value as string[]) : [];
    return (
      <FieldShell field={field} id={id} required={required} error={error} as="fieldset">
        <div className="grid gap-2" aria-describedby={describedBy}>
          {opts.map(c => {
            const on = arr.includes(c.value);
            return (
              <label key={c.value} className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border px-4 text-[15px] ${on ? 'border-primary bg-primary/5 font-semibold' : 'border-input bg-white'}`}>
                <input type="checkbox" checked={on} disabled={disabled} className="h-5 w-5 accent-primary"
                  onChange={e => onChange(e.target.checked ? [...arr, c.value] : arr.filter(x => x !== c.value))} />
                {c.label}
              </label>
            );
          })}
        </div>
      </FieldShell>
    );
  }

  if (field.type === 'select' || field.type === 'bank' || ((field.type === 'country' || field.type === 'state') && opts.length)) {
    return (
      <FieldShell field={field} id={id} required={required} error={error}>
        <select {...common} value={str} onChange={e => onChange(e.target.value)} className={inputCls(!!error) + ' appearance-auto'}>
          <option value="">{field.placeholder ?? 'Choose…'}</option>
          {opts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </FieldShell>
    );
  }

  if (field.type === 'textarea' || field.type === 'address') {
    return (
      <FieldShell field={field} id={id} required={required} error={error}>
        <textarea {...common} value={str} placeholder={field.placeholder} autoComplete={autoComplete(field)}
          maxLength={field.validation?.maxLength} onChange={e => onChange(e.target.value)}
          className={inputCls(!!error) + ' min-h-[112px] py-3 leading-relaxed'} />
      </FieldShell>
    );
  }

  if (field.type === 'file' || field.type === 'files') {
    const files = (Array.isArray(value) ? value : value ? [value] : []) as UploadedFile[];
    const multiple = field.type === 'files';
    const accept = field.validation?.accept?.join(',');
    return (
      <FieldShell field={field} id={id} required={required} error={error}>
        <div className={`flex flex-wrap items-center gap-4 rounded-xl border-2 border-dashed p-4 ${error ? 'border-destructive bg-destructive/5' : 'border-input bg-white'}`}>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold">{files.length ? `${files.length} file${files.length > 1 ? 's' : ''} added` : 'Take a photo or choose a file'}</p>
            <p className="text-sm text-muted-foreground">{[accept?.replace(/[.]/g, '').toUpperCase(), field.validation?.maxSizeMB ? `up to ${field.validation.maxSizeMB} MB` : ''].filter(Boolean).join(' · ')}</p>
          </div>
          <label className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary/90">
            {files.length && !multiple ? 'Replace' : 'Choose file'}
            <input {...common} type="file" className="sr-only" accept={accept} multiple={multiple}
              onChange={async e => {
                const picked = Array.from(e.target.files ?? []);
                e.target.value = '';
                const max = field.validation?.maxSizeMB;
                const ok = picked.filter(f => !max || f.size <= max * 1024 * 1024);
                const done = await Promise.all(ok.map(f => uploadFile ? uploadFile(field, f) : Promise.resolve({ name: f.name, size: f.size, type: f.type, file: f })));
                onChange(multiple ? [...files, ...done] : done[0]);
              }} />
          </label>
        </div>
        {files.length > 0 && (
          <ul className="flex flex-col gap-2">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-3 rounded-lg border border-input bg-white px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className="text-muted-foreground">{(f.size / 1024 / 1024).toFixed(1)} MB</span>
                <button type="button" className="font-semibold text-primary hover:underline" disabled={disabled}
                  onClick={() => onChange(multiple ? files.filter((_, j) => j !== i) : undefined)}>Remove<span className="sr-only"> {f.name}</span></button>
              </li>
            ))}
          </ul>
        )}
      </FieldShell>
    );
  }

  if (field.type === 'repeater' || field.type === 'table') {
    const rows = (Array.isArray(value) ? value : []) as Answers[];
    const children = field.children ?? [];
    const canAdd = field.maxItems === undefined || rows.length < field.maxItems;
    const setRow = (i: number, k: string, v: unknown) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
    return (
      <FieldShell field={field} id={id} required={required} error={error} as="fieldset">
        <div className="flex flex-col gap-3">
          {rows.map((row, i) => (
            <div key={i} className="flex flex-col gap-4 rounded-xl border border-input bg-white p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-muted-foreground">{field.label} {i + 1}</span>
                <button type="button" disabled={disabled} className="text-sm font-semibold text-primary hover:underline"
                  onClick={() => onChange(rows.filter((_, j) => j !== i))}>Remove<span className="sr-only"> {field.label} {i + 1}</span></button>
              </div>
              {children.filter(c => isFieldVisible(c, answers, row, context)).map(c => (
                <FieldControl key={c.key} field={c} value={row[c.key]} onChange={v => setRow(i, c.key, v)}
                  error={errors[`${path ?? field.key}[${i}].${c.key}`]} errors={errors}
                  answers={answers} context={context} row={row} path={`${path ?? field.key}[${i}].${c.key}`}
                  uploadFile={uploadFile} disabled={disabled}
                  peers={children} setPeers={updates => onChange(rows.map((r, j) => (j === i ? { ...r, ...updates } : r)))} />
              ))}
            </div>
          ))}
          {canAdd && (
            <button type="button" disabled={disabled} onClick={() => onChange([...rows, {}])}
              className="inline-flex min-h-[44px] w-fit items-center gap-2 rounded-lg border border-input bg-white px-4 font-semibold text-primary hover:bg-primary/5">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 5v14M5 12h14" /></svg>
              Add {rows.length ? 'another' : field.label.toLowerCase()}
            </button>
          )}
        </div>
      </FieldShell>
    );
  }

  // Text-like inputs.
  const digitsOnly = isDigitsOnly(field);
  const numeric = NUMERIC_IDS.includes(field.type) || field.type === 'number' || field.type === 'currency' || field.type === 'percent';
  const htmlType =
    field.type === 'email' ? 'email' :
    field.type === 'phone' ? 'tel' :
    field.type === 'date' ? 'date' :
    field.type === 'time' ? 'time' :
    field.type === 'datetime' ? 'datetime-local' :
    field.type === 'password' ? 'password' : 'text';
  const listId = field.type === 'state' ? `${id}-states` : field.type === 'country' ? `${id}-countries` : undefined;
  const input = (
    <input {...common} type={htmlType} value={str} placeholder={field.placeholder} list={listId}
      inputMode={numeric ? (field.type === 'currency' || field.type === 'percent' ? 'decimal' : 'numeric') : field.type === 'phone' ? 'tel' : undefined}
      autoComplete={digitsOnly ? 'off' : autoComplete(field)} maxLength={field.validation?.maxLength}
      pattern={digitsOnly ? '[0-9]*' : undefined}
      onChange={e => onChange(digitsOnly ? keepDigits(e.target.value, field.validation?.maxLength) : e.target.value)}
      className={inputCls(!!error) + (field.type === 'currency' ? ' pl-9' : '') + (NUMERIC_IDS.includes(field.type) ? ' font-mono tracking-wider' : '')} />
  );
  return (
    <FieldShell field={field} id={id} required={required} error={error}>
      {field.type === 'currency'
        ? <div className="relative"><span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">₦</span>{input}</div>
        : input}
      {listId && (
        <datalist id={listId}>{(field.type === 'state' ? NIGERIAN_STATES : COMMON_COUNTRIES).map(s => <option key={s} value={s} />)}</datalist>
      )}
    </FieldShell>
  );
}
