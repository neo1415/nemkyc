/**
 * Pure editing operations for the Form CMS editor. Every function returns a new schema and never
 * mutates its input, so undo is just keeping the previous value.
 */
import { conditionRefs, type Condition, type Field, type FieldType, type FormSchema, type Section } from '@/formEngine';

/** Address of a field: section index, then the index path (top-level, or [parent, child]). */
export type FieldAddr = { s: number; f: number[] };

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export function getField(schema: FormSchema, a: FieldAddr): Field | undefined {
  let list: Field[] | undefined = schema.sections[a.s]?.fields;
  let field: Field | undefined;
  for (const i of a.f) {
    field = list?.[i];
    list = field?.children;
  }
  return field;
}

function siblings(schema: FormSchema, a: FieldAddr): Field[] {
  const sec = schema.sections[a.s];
  if (a.f.length === 1) return sec.fields;
  const parent = getField(schema, { s: a.s, f: a.f.slice(0, -1) })!;
  parent.children = parent.children ?? [];
  return parent.children;
}

/** camelCase key from a label, unique within its scope: "Date of loss" -> "dateOfLoss". */
export function keyFromLabel(label: string, taken: Set<string>): string {
  const words = label.replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 6);
  let base = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join('') || 'question';
  if (/^\d/.test(base)) base = `q${base}`;
  let key = base, n = 2;
  while (taken.has(key)) key = `${base}${n++}`;
  return key;
}

export function topLevelKeys(schema: FormSchema): Set<string> {
  return new Set(schema.sections.flatMap(s => s.fields.map(f => f.key)));
}

/** Readable names for types that exist in migrated forms but are not offered for new questions. */
export const OTHER_TYPE_LABELS: Partial<Record<FieldType, string>> = {
  email: 'Email', percent: 'Percentage', time: 'Time', country: 'Country', state: 'Nigerian state', lga: 'Local government area',
  city: 'City', tin: 'TIN', policyNumber: 'Policy number', bank: 'Bank', table: 'Table', password: 'Password',
};
export const typeLabel = (t: FieldType) => FIELD_PALETTE.find(p => p.type === t)?.label ?? OTHER_TYPE_LABELS[t] ?? t;

export const FIELD_PALETTE: { type: FieldType; label: string; defaults?: Partial<Field> }[] = [
  { type: 'text', label: 'Short text' },
  { type: 'textarea', label: 'Long text' },
  { type: 'number', label: 'Number' },
  { type: 'currency', label: 'Money (₦)' },
  { type: 'date', label: 'Date', defaults: { validation: { maxDate: 'today' } } },
  { type: 'datetime', label: 'Date and time' },
  { type: 'yesno', label: 'Yes / No', defaults: { options: [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] } },
  { type: 'radio', label: 'One choice', defaults: { options: [{ value: 'Option 1', label: 'Option 1' }, { value: 'Option 2', label: 'Option 2' }] } },
  { type: 'multiselect', label: 'Several choices', defaults: { options: [{ value: 'Option 1', label: 'Option 1' }, { value: 'Option 2', label: 'Option 2' }] } },
  { type: 'select', label: 'Dropdown', defaults: { options: [{ value: 'Option 1', label: 'Option 1' }] } },
  { type: 'phone', label: 'Phone', defaults: { validation: { pattern: '^(\\+\\d{1,4}|0)[\\d\\s\\-\\(\\)]{9,}$', minDigits: 10 } } },
  { type: 'email', label: 'Email' },
  { type: 'nin', label: 'NIN', defaults: { validation: { pattern: '^\\d{11}$' }, verification: 'nin' } },
  { type: 'bvn', label: 'BVN', defaults: { validation: { pattern: '^\\d{11}$' } } },
  { type: 'cac', label: 'CAC / RC number', defaults: { verification: 'cac' } },
  { type: 'accountNumber', label: 'Bank account number', defaults: { validation: { pattern: '^\\d{10}$' } } },
  { type: 'address', label: 'Address' },
  { type: 'file', label: 'File upload', defaults: { validation: { maxSizeMB: 10, accept: ['.pdf', '.jpg', '.jpeg', '.png'] } } },
  { type: 'files', label: 'Several files', defaults: { validation: { maxSizeMB: 10, accept: ['.pdf', '.jpg', '.jpeg', '.png'] } } },
  { type: 'signature', label: 'Signature (typed name)' },
  { type: 'checkbox', label: 'Tick box' },
  { type: 'repeater', label: 'Repeating group', defaults: { children: [] } },
  { type: 'static', label: 'Text block' },
];

export function newField(type: FieldType, label: string, taken: Set<string>): Field {
  const p = FIELD_PALETTE.find(x => x.type === type);
  return { key: keyFromLabel(label, taken), label, type, required: type !== 'static', ...clone(p?.defaults ?? {}) };
}

export function insertField(schema: FormSchema, s: number, index: number, field: Field, parentIndex?: number): FormSchema {
  const next = clone(schema);
  const list = parentIndex === undefined ? next.sections[s].fields : (next.sections[s].fields[parentIndex].children ??= []);
  list.splice(index, 0, field);
  return next;
}

export function updateField(schema: FormSchema, a: FieldAddr, patch: Partial<Field>): FormSchema {
  const next = clone(schema);
  const f = getField(next, a)!;
  Object.assign(f, patch);
  for (const k of Object.keys(patch) as (keyof Field)[]) if (patch[k] === undefined) delete f[k];
  return next;
}

export function moveField(schema: FormSchema, a: FieldAddr, delta: -1 | 1): { schema: FormSchema; addr: FieldAddr } {
  const next = clone(schema);
  const list = siblings(next, a);
  const i = a.f[a.f.length - 1];
  const j = i + delta;
  if (j < 0 || j >= list.length) return { schema, addr: a };
  [list[i], list[j]] = [list[j], list[i]];
  return { schema: next, addr: { s: a.s, f: [...a.f.slice(0, -1), j] } };
}

/** Move a top-level field to another section (appended). */
export function moveFieldToSection(schema: FormSchema, a: FieldAddr, toSection: number): { schema: FormSchema; addr: FieldAddr } {
  if (a.f.length !== 1 || toSection === a.s) return { schema, addr: a };
  const next = clone(schema);
  const [field] = next.sections[a.s].fields.splice(a.f[0], 1);
  next.sections[toSection].fields.push(field);
  return { schema: next, addr: { s: toSection, f: [next.sections[toSection].fields.length - 1] } };
}

export function duplicateField(schema: FormSchema, a: FieldAddr): { schema: FormSchema; addr: FieldAddr } {
  const next = clone(schema);
  const list = siblings(next, a);
  const i = a.f[a.f.length - 1];
  const copy = clone(list[i]);
  const taken = a.f.length === 1 ? topLevelKeys(next) : new Set(list.map(f => f.key));
  copy.key = keyFromLabel(copy.label, taken);
  delete copy.sourceRef;
  list.splice(i + 1, 0, copy);
  return { schema: next, addr: { s: a.s, f: [...a.f.slice(0, -1), i + 1] } };
}

/** Questions whose rules mention `key`. Deleting `key` would leave them pointing at nothing. */
export function dependentsOf(schema: FormSchema, key: string): string[] {
  const out: string[] = [];
  const check = (f: Field, scope: string) => {
    const refs = [...conditionRefs(f.showWhen), ...conditionRefs(f.requiredWhen)].map(r => r.replace(/^.*\[\]\./, ''));
    if (refs.includes(key) || f.otherSpecifyField === key) out.push(f.label || scope + f.key);
    f.children?.forEach(c => check(c, `${f.key}[].`));
  };
  for (const s of schema.sections) {
    if (conditionRefs(s.showWhen).includes(key)) out.push(`Section "${s.title}"`);
    s.fields.forEach(f => check(f, ''));
  }
  return out;
}

export function deleteField(schema: FormSchema, a: FieldAddr): { schema: FormSchema; blockedBy: string[] } {
  const f = getField(schema, a);
  if (!f) return { schema, blockedBy: [] };
  const deps = dependentsOf(schema, f.key).filter(d => d !== f.label);
  if (deps.length) return { schema, blockedBy: deps };
  const next = clone(schema);
  siblings(next, a).splice(a.f[a.f.length - 1], 1);
  return { schema: next, blockedBy: [] };
}

export function addSection(schema: FormSchema, title: string): FormSchema {
  const next = clone(schema);
  const ids = new Set(next.sections.map(s => s.id));
  let id = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
  let n = 2;
  while (ids.has(id)) id = `${id.replace(/-\d+$/, '')}-${n++}`;
  next.sections.push({ id, title, fields: [] });
  return next;
}

export function updateSection(schema: FormSchema, s: number, patch: Partial<Section>): FormSchema {
  const next = clone(schema);
  Object.assign(next.sections[s], patch);
  return next;
}

export function moveSection(schema: FormSchema, s: number, delta: -1 | 1): FormSchema {
  const j = s + delta;
  if (j < 0 || j >= schema.sections.length) return schema;
  const next = clone(schema);
  [next.sections[s], next.sections[j]] = [next.sections[j], next.sections[s]];
  return next;
}

export function deleteSection(schema: FormSchema, s: number): { schema: FormSchema; blockedBy: string[] } {
  const sec = schema.sections[s];
  if (sec.fields.length) return { schema, blockedBy: [`"${sec.title}" still has ${sec.fields.length} questions`] };
  if (schema.sections.length === 1) return { schema, blockedBy: ['A form needs at least one section'] };
  const next = clone(schema);
  next.sections.splice(s, 1);
  return { schema: next, blockedBy: [] };
}

/** Readable condition, e.g. 'Was anyone injured? is "Yes"'. */
export function describeCondition(schema: FormSchema, c: Condition | undefined): string {
  if (!c) return 'Always';
  if ('all' in c) return c.all.map(x => describeCondition(schema, x)).join(' and ');
  if ('any' in c) return c.any.map(x => describeCondition(schema, x)).join(' or ');
  const key = c.field.replace(/^.*\[\]\./, '');
  const f = schema.sections.flatMap(s => s.fields.flatMap(x => [x, ...(x.children ?? [])])).find(x => x.key === key);
  const name = f?.label ?? c.field;
  const opt = (v: unknown) => {
    const o = (f?.options as { value: string; label: string }[] | undefined)?.find(o => String(o.value) === String(v));
    return `"${o?.label ?? String(v)}"`;
  };
  switch (c.op) {
    case 'eq': return `${name} is ${opt(c.value)}`;
    case 'neq': return `${name} is not ${opt(c.value)}`;
    case 'in': return `${name} is one of ${(Array.isArray(c.value) ? c.value : [c.value]).map(opt).join(', ')}`;
    case 'contains': return `${name} includes ${opt(c.value)}`;
    case 'truthy': return `${name} is answered`;
    case 'falsy': return `${name} is not answered`;
    case 'gt': return `${name} is more than ${String(c.value)}`;
    case 'lt': return `${name} is less than ${String(c.value)}`;
    default: return 'Custom rule';
  }
}
