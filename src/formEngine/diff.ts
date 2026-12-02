import { fromInventory, type InventoryForm } from './fromInventory';
import type { Field, FormSchema } from './types';

export type SchemaChange =
  | { kind: 'added'; path: string; label: string }
  | { kind: 'removed'; path: string; label: string }
  | { kind: 'changed'; path: string; label: string; property: string; before: unknown; after: unknown }
  | { kind: 'moved'; path: string; label: string; before: string; after: string }
  | { kind: 'form'; property: string; before: unknown; after: unknown };

/** Properties that change what a customer sees or must do. Order matters for the UI. */
const FIELD_PROPS: (keyof Field)[] = [
  'label', 'type', 'required', 'requiredWhen', 'showWhen', 'options', 'otherSpecifyField',
  'validation', 'verification', 'autofillFrom', 'placeholder', 'helpText', 'defaultValue', 'minItems', 'maxItems',
];

/** Stable stringify so key order never shows up as a change. */
export function stable(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
}

type Indexed = Map<string, { field: Field; location: string }>;

function index(schema: FormSchema): Indexed {
  const m: Indexed = new Map();
  const walk = (fs: Field[], prefix: string, location: string) => {
    fs.forEach((f, i) => {
      const path = prefix + f.key;
      // Duplicate keys in the same scope exist in legacy forms (e.g. two "identityNumber"
      // fields shown under different conditions); disambiguate by occurrence.
      let p = path, n = 2;
      while (m.has(p)) p = `${path}#${n++}`;
      m.set(p, { field: f, location: `${location}#${i}` });
      if (f.children) walk(f.children, `${path}[].`, `${location}/${f.key}`);
    });
  };
  schema.sections.forEach(s => walk(s.fields, '', s.id));
  return m;
}

export function diffSchemas(before: FormSchema, after: FormSchema): SchemaChange[] {
  const out: SchemaChange[] = [];
  for (const prop of ['title', 'collection', 'authRequired', 'declaration', 'postSubmit'] as const) {
    if (stable(before[prop]) !== stable(after[prop])) out.push({ kind: 'form', property: prop, before: before[prop], after: after[prop] });
  }
  const sb = stable(before.sections.map(s => ({ id: s.id, title: s.title, description: s.description, showWhen: s.showWhen })));
  const sa = stable(after.sections.map(s => ({ id: s.id, title: s.title, description: s.description, showWhen: s.showWhen })));
  if (sb !== sa) out.push({ kind: 'form', property: 'sections', before: before.sections.map(s => s.title), after: after.sections.map(s => s.title) });

  const a = index(before), b = index(after);
  for (const [path, { field }] of a) if (!b.has(path)) out.push({ kind: 'removed', path, label: field.label });
  for (const [path, { field, location }] of b) {
    const old = a.get(path);
    if (!old) { out.push({ kind: 'added', path, label: field.label }); continue; }
    for (const p of FIELD_PROPS) {
      if (stable(old.field[p]) !== stable(field[p])) out.push({ kind: 'changed', path, label: field.label, property: p, before: old.field[p], after: field[p] });
    }
    if (old.location !== location) out.push({ kind: 'moved', path, label: field.label, before: old.location, after: location });
  }
  return out;
}

/**
 * Does a CMS schema behave exactly like the legacy form? Returns the differences; an empty list
 * means every field has the same key, label, type, required/conditional rules, options,
 * verification and validation as the code-defined form it replaces.
 */
export function legacyParity(schema: FormSchema, legacy: InventoryForm): SchemaChange[] {
  return diffSchemas(fromInventory(legacy).schema, schema);
}
