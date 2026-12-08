/**
 * The five Smart claim pages were react-hook-form + yup pages. Admin tables, the record viewer,
 * PDFs and emails read what those pages sent, so the engine page must send exactly the same:
 * same keys, same value types, same formats. These functions turn engine answers into that shape
 * (and saved drafts both ways). src/__tests__/smartClaims/engineParity.test.tsx drives the old
 * page and the engine page with the same answers and compares the two payloads key by key.
 */
import type { Answers, Field, FormSchema } from '@/formEngine';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "2026-03-05" (what a date input holds) as local midnight, which is what the old date picker held. */
export function dayToDate(value: unknown): Date | null {
  const m = typeof value === 'string' ? value.match(DAY) : null;
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A Date (or a date string from an old draft) as the "2026-03-05" a date input needs. */
export function dateToDay(value: unknown): string | undefined {
  if (typeof value === 'string' && DAY.test(value)) return value;
  const date = value instanceof Date ? value : typeof value === 'string' && value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const topLevelFields = (schema: FormSchema): Field[] =>
  schema.sections.flatMap(section => section.fields).filter(field => field.type !== 'static');

const text = (value: unknown): string => (value === undefined || value === null ? '' : String(value));

/**
 * What the old page put in `formData` for these answers:
 * - text boxes always send a string, "" when left empty;
 * - a date is sent as `Date.prototype.toString()` of local midnight (yup cast the picker's Date
 *   to a string), and an empty optional date is not sent at all;
 * - a choice (select) is sent only once something was chosen, and stays even if the question
 *   that revealed it is emptied again;
 * - tick boxes are booleans; list rows are objects of strings.
 */
export function toLegacyFormData(schema: FormSchema, answers: Answers): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of topLevelFields(schema)) {
    const value = answers[field.key];
    switch (field.type) {
      case 'date': {
        const date = dayToDate(value);
        if (date) out[field.key] = date.toString();
        break;
      }
      case 'select':
        if (typeof value === 'string' && value !== '') out[field.key] = value;
        break;
      case 'checkbox':
        out[field.key] = value === true || value === 'true';
        break;
      case 'repeater': {
        const rows = Array.isArray(value) ? (value as Answers[]) : [];
        out[field.key] = rows.map(row =>
          Object.fromEntries((field.children ?? []).map(child => [child.key, text(row?.[child.key])])));
        break;
      }
      default:
        out[field.key] = text(value);
    }
  }
  return out;
}

/**
 * Engine answers in the shape the old page saved as a draft (dates as Date objects), so a draft
 * started on either page opens on the other. Nothing else differs.
 */
export function toDraftValues(schema: FormSchema, answers: Answers): Record<string, unknown> {
  const out: Record<string, unknown> = { ...answers };
  for (const field of topLevelFields(schema)) {
    if (field.type !== 'date' || !(field.key in out)) continue;
    const date = dayToDate(out[field.key]);
    if (date) out[field.key] = date;
    else delete out[field.key];
  }
  return out;
}

/** The reverse of toDraftValues. Also reads drafts the old page saved (dates as Date or date strings). */
export function fromDraftValues(schema: FormSchema, values: Record<string, unknown>): Answers {
  const out: Answers = { ...values };
  for (const field of topLevelFields(schema)) {
    if (!(field.key in out)) continue;
    if (field.type === 'date') {
      const day = dateToDay(out[field.key]);
      if (day) out[field.key] = day;
      else delete out[field.key];
    }
  }
  return out;
}
