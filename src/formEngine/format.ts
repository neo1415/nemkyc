import { isFieldVisible, isSectionVisible } from './conditions';
import { normaliseOptions } from './validate';
import type { Answers, Field, FormSchema } from './types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Unambiguous date: "13 Mar 2026". Avoids the day/month swap found in the old viewer. */
export function formatDate(v: unknown, withTime = false): string {
  let d: Date | null = null;
  if (v instanceof Date) d = v;
  else if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, day] = v.split('-').map(Number);
    d = new Date(y, m - 1, day);
  } else if (typeof v === 'string' || typeof v === 'number') d = new Date(v);
  else if (v && typeof (v as { toDate?: () => Date }).toDate === 'function') d = (v as { toDate: () => Date }).toDate();
  if (!d || isNaN(d.getTime())) return String(v ?? '');
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  return withTime ? `${base}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : base;
}

export const formatNaira = (v: unknown) => {
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? `₦${n.toLocaleString('en-NG', { maximumFractionDigits: 2 })}` : String(v);
};

/** Mask identity numbers for display: "•••••••8901". */
export const maskId = (v: unknown, keep = 4) => {
  const s = String(v ?? '');
  return s.length <= keep ? s : '•'.repeat(s.length - keep) + s.slice(-keep);
};

const SENSITIVE: Field['type'][] = ['nin', 'bvn', 'accountNumber', 'password'];

/** Human-readable answer for review screens, staff records and PDFs. Empty answers return null. */
export function formatAnswer(f: Field, v: unknown, opts: { mask?: boolean } = {}): string | null {
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) return null;
  if (f.type === 'password') return '••••••';
  if (opts.mask && SENSITIVE.includes(f.type)) return maskId(v);
  const options = normaliseOptions(f);
  const labelOf = (x: unknown) => options.find(o => o.value === String(x))?.label ?? String(x);
  switch (f.type) {
    case 'checkbox': return v === true || v === 'true' ? 'Yes' : 'No';
    case 'yesno': return options.length ? labelOf(v) : v === true || v === 'true' || v === 'yes' ? 'Yes' : 'No';
    case 'select': case 'radio': return labelOf(v);
    case 'multiselect': return (Array.isArray(v) ? v : [v]).map(labelOf).join(', ');
    case 'date': return formatDate(v);
    case 'datetime': return formatDate(v, true);
    case 'currency': return formatNaira(v);
    case 'percent': return `${v}%`;
    case 'file': case 'files': {
      const files = (Array.isArray(v) ? v : [v]) as { name?: string }[];
      return files.map(x => x?.name ?? 'file').join(', ');
    }
    case 'repeater': case 'table': return `${(v as unknown[]).length} added`;
    default: return String(v);
  }
}

export type AnswerRow = { key: string; label: string; value: string | null; children?: AnswerRow[][] };
export type AnswerSection = { id: string; title: string; rows: AnswerRow[] };

/**
 * Every visible question with its answer, in form order. Unanswered optional questions are kept
 * (value null) so staff can see they were asked: the old viewer silently dropped unknown fields.
 */
export function answerSummary(schema: FormSchema, answers: Answers, opts: { mask?: boolean; context?: Answers } = {}): AnswerSection[] {
  const rowsFor = (fields: Field[], values: Answers, row?: Answers): AnswerRow[] =>
    fields
      .filter(f => f.type !== 'static' && f.type !== 'password' && isFieldVisible(f, answers, row, opts.context))
      .map(f => {
        const v = values[f.key];
        const out: AnswerRow = { key: f.key, label: f.label, value: formatAnswer(f, v, opts) };
        if ((f.type === 'repeater' || f.type === 'table') && Array.isArray(v)) {
          out.children = (v as Answers[]).map(r => rowsFor(f.children ?? [], r ?? {}, r ?? {}));
        }
        return out;
      });
  return schema.sections
    .filter(s => isSectionVisible(s, answers, opts.context))
    .map(s => ({ id: s.id, title: s.title, rows: rowsFor(s.fields, answers) }));
}
