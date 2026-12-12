import { allFields, isFieldRequired, isSectionVisible } from './conditions';
import type { Answers, Field, FormSchema } from './types';

/**
 * Rules for a form whose customer page is drawn from its published schema (a "live" engine form).
 * Stored records, staff viewers, PDFs and emails read answers by key, so a publish may change the
 * words (labels, help text, placeholders), the order, optional/required and the choices, but
 * never which answers are stored under which key and type.
 */

/** Every stored answer path and its type, e.g. { policyNumber: "policyNumber", "witnesses[].name": "text" }. Display-only fields are left out. */
export function answerKeyShape(schema: FormSchema): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { field, parent } of allFields(schema)) {
    if (field.type === 'static') continue;
    out[parent ? `${parent.key}[].${field.key}` : field.key] = field.type;
  }
  return out;
}

export type AnswerKeyProblem = { path: string; message: string };

/** What `next` changes about the stored answers of `baseline`. Empty means the keys are unchanged. */
export function answerKeyChanges(baseline: FormSchema, next: FormSchema): AnswerKeyProblem[] {
  const problems: AnswerKeyProblem[] = [];
  for (const prop of ['id', 'collection'] as const) {
    if (baseline[prop] !== next[prop]) problems.push({ path: prop, message: `The form's ${prop} can't change on a live form (was "${baseline[prop]}").` });
  }
  const before = answerKeyShape(baseline);
  const after = answerKeyShape(next);
  for (const [path, type] of Object.entries(before)) {
    if (!(path in after)) problems.push({ path, message: `"${path}" is missing. Saved answers and staff screens use this key, so a live form can't remove or rename it.` });
    else if (after[path] !== type) problems.push({ path, message: `"${path}" changed from ${type} to ${after[path]}. A live form can't change what kind of answer a question stores.` });
  }
  for (const path of Object.keys(after)) {
    if (!(path in before)) problems.push({ path, message: `"${path}" is a new question. Staff screens and PDFs don't show it yet, so a live form can't add it.` });
  }
  return problems;
}

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && v.length === 0);

/**
 * Required questions with no answer, read from a submitted payload. Only presence is checked,
 * not format, so it works on the shape the customer pages send (dates as text, for example).
 */
export function missingRequired(schema: FormSchema, answers: Answers): { path: string; label: string }[] {
  const missing: { path: string; label: string }[] = [];
  const walk = (fields: Field[], values: Answers, prefix: string, row?: Answers) => {
    for (const f of fields) {
      if (f.type === 'static') continue;
      const value = values[f.key];
      if (isFieldRequired(f, answers, row) && isEmpty(value)) missing.push({ path: prefix + f.key, label: f.label });
      if (f.children && Array.isArray(value)) {
        value.forEach((r, i) => {
          const rowValues = (r && typeof r === 'object' ? r : {}) as Answers;
          walk(f.children!, rowValues, `${prefix}${f.key}[${i}].`, rowValues);
        });
      }
    }
  };
  for (const s of schema.sections) if (isSectionVisible(s, answers)) walk(s.fields, answers, '');
  return missing;
}
