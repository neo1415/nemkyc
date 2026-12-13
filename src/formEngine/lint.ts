import { allFields, conditionRefs } from './conditions';
import { usablePattern } from './validate';
import type { Condition, Field, FormSchema } from './types';

export type LintIssue = { level: 'error' | 'warning'; path: string; message: string };

/**
 * Checks run on save and before publish. Errors block publishing.
 * `externalRefs` are page-state names a condition may legitimately use (e.g. "selectedForm").
 */
export function lintSchema(schema: FormSchema, externalRefs: string[] = []): LintIssue[] {
  const issues: LintIssue[] = [];
  const entries = allFields(schema);
  const topKeys = new Set(entries.filter(e => !e.parent).map(e => e.field.key));
  const childKeys = new Map<string, Set<string>>();
  for (const e of entries) if (e.parent) {
    if (!childKeys.has(e.parent.key)) childKeys.set(e.parent.key, new Set());
    childKeys.get(e.parent.key)!.add(e.field.key);
  }

  const refOk = (ref: string, parent?: Field) => {
    const row = ref.match(/^([^[\]]+)\[\]\.(.+)$/);
    if (row) return childKeys.get(row[1])?.has(row[2]) ?? false;
    if (parent && childKeys.get(parent.key)?.has(ref)) return true;
    return topKeys.has(ref) || externalRefs.includes(ref);
  };

  // Duplicate keys in one scope would overwrite each other's answers.
  const seen = new Map<string, number>();
  for (const e of entries) {
    const scope = (e.parent ? e.parent.key + '[].' : '') + e.field.key;
    seen.set(scope, (seen.get(scope) ?? 0) + 1);
  }
  for (const [k, n] of seen) if (n > 1) {
    const sameCondition = entries.filter(e => (e.parent ? e.parent.key + '[].' : '') + e.field.key === k);
    // Allowed only when the duplicates are mutually exclusive alternatives (different showWhen).
    const distinct = new Set(sameCondition.map(e => JSON.stringify(e.field.showWhen ?? null)));
    if (distinct.size < n || distinct.has('null')) issues.push({ level: 'error', path: k, message: `"${k}" is used by ${n} fields; answers would overwrite each other` });
  }

  for (const { field: f, parent } of entries) {
    const path = (parent ? parent.key + '[].' : '') + f.key;
    for (const [name, c] of [['show', f.showWhen], ['required', f.requiredWhen]] as [string, Condition | undefined][]) {
      for (const ref of conditionRefs(c)) {
        if (!refOk(ref, parent)) issues.push({ level: 'error', path, message: `The ${name} rule points at "${ref}", which isn't a question on this form` });
        if (ref === f.key) issues.push({ level: 'error', path, message: `The ${name} rule depends on the field itself` });
      }
    }
    if ((f.type === 'select' || f.type === 'radio' || f.type === 'multiselect') && !f.options?.length) {
      issues.push({ level: 'error', path, message: `"${f.label}" has no options to choose from` });
    }
    if (f.validation?.pattern && !usablePattern(f.validation.pattern)) {
      issues.push({ level: 'warning', path, message: `"${f.label}" has a format rule that can't be checked` });
    }
    if ((f.type === 'file' || f.type === 'files') && !f.validation?.maxSizeMB) {
      issues.push({ level: 'warning', path, message: `"${f.label}" has no file size limit` });
    }
    if (f.otherSpecifyField && !refOk(f.otherSpecifyField, parent)) {
      issues.push({ level: 'error', path, message: `"Please specify" field "${f.otherSpecifyField}" is missing` });
    }
  }

  // Cycles: A shown when B, B shown when A.
  const deps = new Map<string, string[]>();
  for (const { field: f } of entries) {
    const refs = [...conditionRefs(f.showWhen), ...conditionRefs(f.requiredWhen)].map(r => r.replace(/^.*\[\]\./, ''));
    deps.set(f.key, [...(deps.get(f.key) ?? []), ...refs]);
  }
  const state = new Map<string, 0 | 1 | 2>();
  const visit = (k: string, trail: string[]): void => {
    if (state.get(k) === 2) return;
    if (state.get(k) === 1) { issues.push({ level: 'error', path: k, message: `Rules loop: ${[...trail, k].join(' → ')}` }); return; }
    state.set(k, 1);
    for (const d of deps.get(k) ?? []) if (deps.has(d)) visit(d, [...trail, k]);
    state.set(k, 2);
  };
  for (const k of deps.keys()) visit(k, []);
  return issues;
}
