import type { Answers, Condition, Field, FormSchema, LeafCondition, Section } from './types';

/**
 * Resolve a field reference against the answers.
 * - "foo"            -> answers.foo
 * - "rows[].bar"     -> the current repeater row's `bar` (needs `row`)
 * - unknown keys     -> looked up in `context` (page state such as "selectedForm")
 */
export function resolveRef(ref: string, answers: Answers, row?: Answers, context?: Answers): unknown {
  const rowRef = ref.match(/^[^[\]]+\[\]\.(.+)$/);
  if (rowRef) return row ? row[rowRef[1]] : undefined;
  if (row && ref in row) return row[ref];
  if (ref in answers) return answers[ref];
  return context ? context[ref] : undefined;
}

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && v.length === 0);

/** Booleans and their legacy string forms ("true"/"false") compare equal; everything else is strict. */
function looseEq(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'boolean' && typeof b === 'string') return String(a) === b;
  if (typeof b === 'boolean' && typeof a === 'string') return String(b) === a;
  return false;
}

function evalLeaf(c: LeafCondition, answers: Answers, row?: Answers, context?: Answers): boolean {
  const v = resolveRef(c.field, answers, row, context);
  switch (c.op) {
    case 'eq': return looseEq(v, c.value);
    case 'neq': return !looseEq(v, c.value);
    case 'truthy': return !isEmpty(v);
    case 'falsy': return isEmpty(v);
    case 'in': {
      const list = Array.isArray(c.value) ? c.value : [c.value];
      if (Array.isArray(v)) return v.some(x => list.some(l => looseEq(x, l)));
      return list.some(l => looseEq(v, l));
    }
    case 'contains': return Array.isArray(v) ? v.some(x => looseEq(x, c.value)) : looseEq(v, c.value);
    case 'gt': return Number(v) > Number(c.value);
    case 'lt': return Number(v) < Number(c.value);
    default: return false;
  }
}

export function evaluate(c: Condition | undefined, answers: Answers, row?: Answers, context?: Answers): boolean {
  if (!c) return true;
  if ('all' in c) return c.all.every(x => evaluate(x, answers, row, context));
  if ('any' in c) return c.any.some(x => evaluate(x, answers, row, context));
  return evalLeaf(c, answers, row, context);
}

export const isSectionVisible = (s: Section, a: Answers, ctx?: Answers) => evaluate(s.showWhen, a, undefined, ctx);
export const isFieldVisible = (f: Field, a: Answers, row?: Answers, ctx?: Answers) => evaluate(f.showWhen, a, row, ctx);

/**
 * A field is required only when it is visible. A hidden field can never block submission
 * (several legacy forms were blocked by hidden optional dates; see inventory discrepancies).
 */
export function isFieldRequired(f: Field, a: Answers, row?: Answers, ctx?: Answers): boolean {
  if (!isFieldVisible(f, a, row, ctx)) return false;
  if (f.required) return true;
  return f.requiredWhen ? evaluate(f.requiredWhen, a, row, ctx) : false;
}

/** Field keys referenced by a condition (for dependency checks in the editor). */
export function conditionRefs(c: Condition | undefined): string[] {
  if (!c) return [];
  if ('all' in c) return c.all.flatMap(conditionRefs);
  if ('any' in c) return c.any.flatMap(conditionRefs);
  return [c.field];
}

/** Every field in the form, depth-first, with the repeater it belongs to (if any). */
export function allFields(schema: FormSchema): { field: Field; section: Section; parent?: Field }[] {
  const out: { field: Field; section: Section; parent?: Field }[] = [];
  const walk = (fs: Field[], section: Section, parent?: Field) => {
    for (const f of fs) {
      out.push({ field: f, section, parent });
      if (f.children) walk(f.children, section, f);
    }
  };
  for (const s of schema.sections) walk(s.fields, s);
  return out;
}

/** Remove answers for fields that are hidden, so hidden data is neither validated nor stored. */
export function pruneHidden(schema: FormSchema, answers: Answers, ctx?: Answers): Answers {
  const out: Answers = {};
  const keep = (fs: Field[], src: Answers, dst: Answers, row?: Answers) => {
    for (const f of fs) {
      if (!isFieldVisible(f, answers, row, ctx)) continue;
      if (!(f.key in src)) continue;
      const v = src[f.key];
      if (f.children && Array.isArray(v)) {
        dst[f.key] = v.map(r => {
          const rowOut: Answers = {};
          keep(f.children!, (r ?? {}) as Answers, rowOut, (r ?? {}) as Answers);
          return rowOut;
        });
      } else {
        dst[f.key] = v;
      }
    }
  };
  for (const s of schema.sections) if (isSectionVisible(s, answers, ctx)) keep(s.fields, answers, out);
  return out;
}
