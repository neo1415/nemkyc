import { isFieldRequired, isFieldVisible, isSectionVisible } from './conditions';
import type { Answers, Field, FormSchema, Section } from './types';

/** Legacy option lists are either {value,label} objects or plain strings. */
export function normaliseOptions(field: Field): { value: string; label: string }[] {
  const raw = (field.options ?? []) as unknown[];
  return raw.map(o => (typeof o === 'string' ? { value: o, label: o } : (o as { value: string; label: string })));
}

export type FieldError = { path: string; key: string; label: string; message: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const blank = (v: unknown) =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

/** Patterns are applied only when they are real anchored regexes (some legacy notes are prose). */
export function usablePattern(p?: string): RegExp | null {
  if (!p || !p.startsWith('^') || !p.endsWith('$')) return null;
  try { return new RegExp(p); } catch { return null; }
}

/** Resolve date tokens used by the schema: "today", "tomorrow", "today-18y", or an ISO date. */
export function resolveDateToken(token: string, now = new Date()): Date | null {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (token === 'today') return d;
  if (token === 'tomorrow') { d.setDate(d.getDate() + 1); return d; }
  const m = token.match(/^today-(\d+)y$/);
  if (m) { d.setFullYear(d.getFullYear() - Number(m[1])); return d; }
  const iso = new Date(token);
  return isNaN(iso.getTime()) ? null : iso;
}

function toDate(v: unknown): Date | null {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  if (typeof v === 'string' || typeof v === 'number') {
    // A date input gives "2026-03-15": the customer's calendar day. `new Date` would read it as
    // UTC midnight, which is the day before for anyone west of Greenwich.
    const day = typeof v === 'string' ? v.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
    const d = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  if (v && typeof (v as { toDate?: () => Date }).toDate === 'function') return (v as { toDate: () => Date }).toDate();
  return null;
}
const dayOnly = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Check one non-empty value against its field's type and rules. Returns a customer-facing message or null. */
export function checkValue(f: Field, v: unknown, now = new Date()): string | null {
  const rules = f.validation ?? {};
  const str = typeof v === 'string' ? v.trim() : v;

  if (f.type === 'email' && typeof str === 'string' && !EMAIL.test(str)) return 'Enter an email address like name@example.com';

  if (typeof str === 'string') {
    if (rules.minLength !== undefined && str.length < rules.minLength) return `Enter at least ${rules.minLength} characters`;
    if (rules.maxLength !== undefined && str.length > rules.maxLength) return `Enter no more than ${rules.maxLength} characters`;
    const re = usablePattern(rules.pattern);
    if (re && !re.test(str)) return patternMessage(f);
    if (rules.minDigits !== undefined && str.replace(/\D/g, '').length < rules.minDigits) return `Enter at least ${rules.minDigits} digits`;
  }

  if (f.type === 'number' || f.type === 'currency' || f.type === 'percent') {
    const n = typeof str === 'number' ? str : Number(String(str).replace(/,/g, ''));
    if (!Number.isFinite(n)) return 'Enter a number';
    if (rules.min !== undefined && n < rules.min) return `Enter ${rules.min} or more`;
    if (rules.max !== undefined && n > rules.max) return `Enter ${rules.max} or less`;
  }

  if (f.type === 'date' || f.type === 'datetime') {
    const d = toDate(v);
    if (!d) return 'Enter a real date';
    const min = rules.minDate ? resolveDateToken(rules.minDate, now) : null;
    const max = rules.maxDate ? resolveDateToken(rules.maxDate, now) : null;
    if (min && dayOnly(d) < dayOnly(min)) return rules.minDate === 'tomorrow' ? 'Date must be in the future' : 'Date is too early';
    if (max && dayOnly(d) > dayOnly(max)) {
      if (rules.maxDate === 'today') return 'Date cannot be in the future';
      if (/^today-\d+y$/.test(rules.maxDate!)) return `Must be at least ${rules.maxDate!.match(/\d+/)![0]} years ago`;
      return 'Date is too late';
    }
  }

  const opts = normaliseOptions(f);
  if ((f.type === 'select' || f.type === 'radio') && opts.length && typeof str === 'string') {
    if (!opts.some(o => o.value === str)) return 'Choose one of the options';
  }
  if (f.type === 'multiselect' && opts.length && Array.isArray(v)) {
    if (v.some(x => !opts.some(o => o.value === x))) return 'Choose from the options';
  }
  return null;
}

function patternMessage(f: Field): string {
  switch (f.type) {
    case 'phone': return 'Enter a phone number like 0803 123 4567 or +234 803 123 4567';
    case 'nin': return 'NIN is 11 digits';
    case 'bvn': return 'BVN is 11 digits';
    case 'accountNumber': return 'Account number is digits only';
    case 'email': return 'Enter an email address like name@example.com';
    default: return `Check the format of ${f.label}`;
  }
}

function requiredMessage(f: Field): string {
  if (f.type === 'checkbox') return 'Tick this box to continue';
  if (f.type === 'file' || f.type === 'files') return `Add ${f.label.toLowerCase()}`;
  if (f.type === 'select' || f.type === 'radio' || f.type === 'yesno') return `Choose an answer for "${f.label}"`;
  return `Enter ${f.label.replace(/\s*\*$/, '')}`;
}

function validateFields(fields: Field[], answers: Answers, values: Answers, prefix: string, out: FieldError[], now: Date, row?: Answers, ctx?: Answers) {
  for (const f of fields) {
    if (f.type === 'static') continue;
    const path = prefix + f.key;
    const v = values[f.key];
    const required = isFieldRequired(f, answers, row, ctx);
    const empty = f.type === 'checkbox' ? v !== true && v !== 'true' : blank(v);

    if (f.type === 'repeater' || f.type === 'table') {
      const rows = Array.isArray(v) ? (v as Answers[]) : [];
      const min = required ? Math.max(1, f.minItems ?? 1) : 0;
      if (rows.length < min) out.push({ path, key: f.key, label: f.label, message: min > 1 ? `Add at least ${min}` : `Add at least one entry to "${f.label}"` });
      if (f.maxItems !== undefined && rows.length > f.maxItems) out.push({ path, key: f.key, label: f.label, message: `No more than ${f.maxItems}` });
      rows.forEach((r, i) => validateFields(f.children ?? [], answers, r ?? {}, `${path}[${i}].`, out, now, r ?? {}, ctx));
      continue;
    }

    if (empty) {
      if (required) out.push({ path, key: f.key, label: f.label, message: requiredMessage(f) });
      continue;
    }
    // Hidden fields are never validated: they are pruned before storing.
    if (!isFieldVisible(f, answers, row, ctx)) continue;
    const msg = checkValue(f, v, now);
    if (msg) out.push({ path, key: f.key, label: f.label, message: msg });
  }
}

/** Validate one section (a step), or the whole form when `section` is omitted. */
export function validate(schema: FormSchema, answers: Answers, opts: { section?: Section; now?: Date; context?: Answers } = {}): FieldError[] {
  const out: FieldError[] = [];
  const now = opts.now ?? new Date();
  const sections = opts.section ? [opts.section] : schema.sections;
  for (const s of sections) {
    if (!isSectionVisible(s, answers, opts.context)) continue;
    validateFields(s.fields, answers, answers, '', out, now, undefined, opts.context);
  }
  return out;
}
