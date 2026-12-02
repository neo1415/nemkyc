import type { Condition, Field, FormRevision, FormSchema, Section } from './types';

/**
 * Convert a legacy inventory entry (redesign/inventory/<form>.json, written by reading the old
 * React/yup code) into a CMS revision 1. Keys, labels, required flags, conditions, options and
 * verification are copied unchanged. The only edits are representation fixes, each listed in
 * `migrationNotes` so a person can review them:
 *   - `in` with a single string value on a multi-select becomes `contains` (same behaviour:
 *     legacy code used `array.includes(value)`).
 *   - date limits written as phrases become tokens ("today minus 18 years" -> "today-18y").
 *   - phone rules written as prose ("validatePhone: >=10 digits and ^...$") become the regex plus
 *     `minDigits: 10`, matching src/utils/validation.ts validatePhone().
 */

export const LEGACY_PHONE_REGEX = '^(\\+\\d{1,4}|0)[\\d\\s\\-\\(\\)]{9,}$';

export type InventoryForm = FormSchema & { sourceFiles?: string[]; discrepancies?: string[] };

const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

function normaliseCondition(c: Condition | undefined, where: string, notes: string[]): Condition | undefined {
  if (!c) return c;
  if ('all' in c) return { all: c.all.map(x => normaliseCondition(x, where, notes)!) };
  if ('any' in c) return { any: c.any.map(x => normaliseCondition(x, where, notes)!) };
  if (c.op === 'in' && !Array.isArray(c.value)) {
    notes.push(`${where}: condition "${c.field} in '${String(c.value)}'" stored as "contains" (legacy code used array.includes).`);
    return { field: c.field, op: 'contains', value: c.value };
  }
  return { ...c };
}

function normaliseDate(token: string | undefined, where: string, notes: string[]): string | undefined {
  if (!token) return token;
  const t = token.trim().toLowerCase();
  if (t === 'today' || t === 'tomorrow') return t;
  const m = t.match(/^today\s*(?:minus|-)\s*(\d+)\s*(?:years?|y)$/);
  if (m) {
    const out = `today-${m[1]}y`;
    if (out !== token) notes.push(`${where}: date limit "${token}" stored as "${out}".`);
    return out;
  }
  return token;
}

const mentionsTenDigits = (s?: string) => !!s && /(>=\s*10 digits|at least 10 digits|validatePhone)/i.test(s);

function normaliseValidation(f: Field, where: string, notes: string[]) {
  const v = f.validation;
  if (!v) return;
  v.minDate = normaliseDate(v.minDate, where, notes);
  v.maxDate = normaliseDate(v.maxDate, where, notes);
  if (v.minDate === undefined) delete v.minDate;
  if (v.maxDate === undefined) delete v.maxDate;

  const p = v.pattern;
  const anchored = !!p && p.startsWith('^') && p.endsWith('$');
  if (p && !anchored) {
    if (mentionsTenDigits(p)) {
      v.pattern = LEGACY_PHONE_REGEX;
      v.minDigits = 10;
      notes.push(`${where}: phone rule "${p}" stored as pattern ${LEGACY_PHONE_REGEX} + at least 10 digits (validatePhone).`);
    } else {
      delete v.pattern;
      notes.push(`${where}: note "${p}" was not a rule; no pattern applied (keypress filter only).`);
    }
  } else if (f.type === 'phone' && anchored && mentionsTenDigits(v.message) && v.minDigits === undefined) {
    v.minDigits = 10;
    notes.push(`${where}: "at least 10 digits" from createPhoneValidation stored as minDigits: 10.`);
  }
}

function convertField(f: Field, formId: string, notes: string[], scope: string): Field {
  const out = clone(f);
  const where = `${formId}/${scope}${f.key}`;
  out.showWhen = normaliseCondition(f.showWhen, where, notes);
  out.requiredWhen = normaliseCondition(f.requiredWhen, where, notes);
  if (out.showWhen === undefined) delete out.showWhen;
  if (out.requiredWhen === undefined) delete out.requiredWhen;
  normaliseValidation(out, where, notes);
  if (f.children) out.children = f.children.map(c => convertField(c, formId, notes, `${scope}${f.key}[].`));
  return out;
}

export function fromInventory(inv: InventoryForm, opts: { createdBy?: string; createdAt?: string } = {}): FormRevision {
  const notes: string[] = [];
  const { sourceFiles, discrepancies, ...rest } = inv;
  const schema: FormSchema = clone(rest) as FormSchema;
  schema.sections = inv.sections.map((s): Section => {
    const sec: Section = { ...clone(s), fields: s.fields.map(f => convertField(f, inv.id, notes, '')) };
    sec.showWhen = normaliseCondition(s.showWhen, `${inv.id}/section:${s.id}`, notes);
    if (sec.showWhen === undefined) delete sec.showWhen;
    return sec;
  });
  return {
    formId: inv.id,
    revision: 1,
    status: 'draft',
    schema,
    changeNote: 'Moved from code; must match the old form exactly',
    createdBy: opts.createdBy ?? 'migration',
    createdAt: opts.createdAt ?? new Date().toISOString(),
    migrationNotes: notes,
    legacy: { sourceFiles: sourceFiles ?? [], discrepancies: discrepancies ?? [] },
  };
}
