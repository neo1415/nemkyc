"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
function resolveRef(ref, answers, row, context) {
  const rowRef = ref.match(/^[^[\]]+\[\]\.(.+)$/);
  if (rowRef) return row ? row[rowRef[1]] : void 0;
  if (row && ref in row) return row[ref];
  if (ref in answers) return answers[ref];
  return context ? context[ref] : void 0;
}
const isEmpty$1 = (v) => v === void 0 || v === null || v === "" || v === false || Array.isArray(v) && v.length === 0;
function looseEq(a, b) {
  if (a === b) return true;
  if (typeof a === "boolean" && typeof b === "string") return String(a) === b;
  if (typeof b === "boolean" && typeof a === "string") return String(b) === a;
  return false;
}
function evalLeaf(c, answers, row, context) {
  const v = resolveRef(c.field, answers, row, context);
  switch (c.op) {
    case "eq":
      return looseEq(v, c.value);
    case "neq":
      return !looseEq(v, c.value);
    case "truthy":
      return !isEmpty$1(v);
    case "falsy":
      return isEmpty$1(v);
    case "in": {
      const list = Array.isArray(c.value) ? c.value : [c.value];
      if (Array.isArray(v)) return v.some((x) => list.some((l) => looseEq(x, l)));
      return list.some((l) => looseEq(v, l));
    }
    case "contains":
      return Array.isArray(v) ? v.some((x) => looseEq(x, c.value)) : looseEq(v, c.value);
    case "gt":
      return Number(v) > Number(c.value);
    case "lt":
      return Number(v) < Number(c.value);
    default:
      return false;
  }
}
function evaluate(c, answers, row, context) {
  if (!c) return true;
  if ("all" in c) return c.all.every((x) => evaluate(x, answers, row, context));
  if ("any" in c) return c.any.some((x) => evaluate(x, answers, row, context));
  return evalLeaf(c, answers, row, context);
}
const isSectionVisible = (s, a, ctx) => evaluate(s.showWhen, a, void 0, ctx);
const isFieldVisible = (f, a, row, ctx) => evaluate(f.showWhen, a, row, ctx);
function isFieldRequired(f, a, row, ctx) {
  if (!isFieldVisible(f, a, row, ctx)) return false;
  if (f.required) return true;
  return f.requiredWhen ? evaluate(f.requiredWhen, a, row, ctx) : false;
}
function conditionRefs(c) {
  if (!c) return [];
  if ("all" in c) return c.all.flatMap(conditionRefs);
  if ("any" in c) return c.any.flatMap(conditionRefs);
  return [c.field];
}
function allFields(schema) {
  const out = [];
  const walk = (fs, section, parent) => {
    for (const f of fs) {
      out.push({ field: f, section, parent });
      if (f.children) walk(f.children, section, f);
    }
  };
  for (const s of schema.sections) walk(s.fields, s);
  return out;
}
function pruneHidden(schema, answers, ctx) {
  const out = {};
  const keep = (fs, src, dst, row) => {
    for (const f of fs) {
      if (!isFieldVisible(f, answers, row, ctx)) continue;
      if (!(f.key in src)) continue;
      const v = src[f.key];
      if (f.children && Array.isArray(v)) {
        dst[f.key] = v.map((r) => {
          const rowOut = {};
          keep(f.children, r ?? {}, rowOut, r ?? {});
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
function normaliseOptions(field) {
  const raw = field.options ?? [];
  return raw.map((o) => typeof o === "string" ? { value: o, label: o } : o);
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const blank = (v) => v === void 0 || v === null || typeof v === "string" && v.trim() === "" || Array.isArray(v) && v.length === 0;
function usablePattern(p) {
  if (!p || !p.startsWith("^") || !p.endsWith("$")) return null;
  try {
    return new RegExp(p);
  } catch {
    return null;
  }
}
function resolveDateToken(token, now = /* @__PURE__ */ new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (token === "today") return d;
  if (token === "tomorrow") {
    d.setDate(d.getDate() + 1);
    return d;
  }
  const m = token.match(/^today-(\d+)y$/);
  if (m) {
    d.setFullYear(d.getFullYear() - Number(m[1]));
    return d;
  }
  const iso = new Date(token);
  return isNaN(iso.getTime()) ? null : iso;
}
function toDate(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  if (typeof v === "string" || typeof v === "number") {
    const day = typeof v === "string" ? v.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
    const d = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  if (v && typeof v.toDate === "function") return v.toDate();
  return null;
}
const dayOnly = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
function checkValue(f, v, now = /* @__PURE__ */ new Date()) {
  const rules = f.validation ?? {};
  const str = typeof v === "string" ? v.trim() : v;
  if (f.type === "email" && typeof str === "string" && !EMAIL.test(str)) return "Enter an email address like name@example.com";
  if (typeof str === "string") {
    if (rules.minLength !== void 0 && str.length < rules.minLength) return `Enter at least ${rules.minLength} characters`;
    if (rules.maxLength !== void 0 && str.length > rules.maxLength) return `Enter no more than ${rules.maxLength} characters`;
    const re = usablePattern(rules.pattern);
    if (re && !re.test(str)) return patternMessage(f);
    if (rules.minDigits !== void 0 && str.replace(/\D/g, "").length < rules.minDigits) return `Enter at least ${rules.minDigits} digits`;
  }
  if (f.type === "number" || f.type === "currency" || f.type === "percent") {
    const n = typeof str === "number" ? str : Number(String(str).replace(/,/g, ""));
    if (!Number.isFinite(n)) return "Enter a number";
    if (rules.min !== void 0 && n < rules.min) return `Enter ${rules.min} or more`;
    if (rules.max !== void 0 && n > rules.max) return `Enter ${rules.max} or less`;
  }
  if (f.type === "date" || f.type === "datetime") {
    const d = toDate(v);
    if (!d) return "Enter a real date";
    const min = rules.minDate ? resolveDateToken(rules.minDate, now) : null;
    const max = rules.maxDate ? resolveDateToken(rules.maxDate, now) : null;
    if (min && dayOnly(d) < dayOnly(min)) return rules.minDate === "tomorrow" ? "Date must be in the future" : "Date is too early";
    if (max && dayOnly(d) > dayOnly(max)) {
      if (rules.maxDate === "today") return "Date cannot be in the future";
      if (/^today-\d+y$/.test(rules.maxDate)) return `Must be at least ${rules.maxDate.match(/\d+/)[0]} years ago`;
      return "Date is too late";
    }
  }
  const opts = normaliseOptions(f);
  if ((f.type === "select" || f.type === "radio") && opts.length && typeof str === "string") {
    if (!opts.some((o) => o.value === str)) return "Choose one of the options";
  }
  if (f.type === "multiselect" && opts.length && Array.isArray(v)) {
    if (v.some((x) => !opts.some((o) => o.value === x))) return "Choose from the options";
  }
  return null;
}
function patternMessage(f) {
  switch (f.type) {
    case "phone":
      return "Enter a phone number like 0803 123 4567 or +234 803 123 4567";
    case "nin":
      return "NIN is 11 digits";
    case "bvn":
      return "BVN is 11 digits";
    case "accountNumber":
      return "Account number is digits only";
    case "email":
      return "Enter an email address like name@example.com";
    default:
      return `Check the format of ${f.label}`;
  }
}
function requiredMessage(f) {
  if (f.type === "checkbox") return "Tick this box to continue";
  if (f.type === "file" || f.type === "files") return `Add ${f.label.toLowerCase()}`;
  if (f.type === "select" || f.type === "radio" || f.type === "yesno") return `Choose an answer for "${f.label}"`;
  return `Enter ${f.label.replace(/\s*\*$/, "")}`;
}
function validateFields(fields, answers, values, prefix, out, now, row, ctx) {
  for (const f of fields) {
    if (f.type === "static") continue;
    const path = prefix + f.key;
    const v = values[f.key];
    const required = isFieldRequired(f, answers, row, ctx);
    const empty = f.type === "checkbox" ? v !== true && v !== "true" : blank(v);
    if (f.type === "repeater" || f.type === "table") {
      const rows = Array.isArray(v) ? v : [];
      const min = required ? Math.max(1, f.minItems ?? 1) : 0;
      if (rows.length < min) out.push({ path, key: f.key, label: f.label, message: min > 1 ? `Add at least ${min}` : `Add at least one entry to "${f.label}"` });
      if (f.maxItems !== void 0 && rows.length > f.maxItems) out.push({ path, key: f.key, label: f.label, message: `No more than ${f.maxItems}` });
      rows.forEach((r, i) => validateFields(f.children ?? [], answers, r ?? {}, `${path}[${i}].`, out, now, r ?? {}, ctx));
      continue;
    }
    if (empty) {
      if (required) out.push({ path, key: f.key, label: f.label, message: requiredMessage(f) });
      continue;
    }
    if (!isFieldVisible(f, answers, row, ctx)) continue;
    const msg = checkValue(f, v, now);
    if (msg) out.push({ path, key: f.key, label: f.label, message: msg });
  }
}
function validate(schema, answers, opts = {}) {
  const out = [];
  const now = opts.now ?? /* @__PURE__ */ new Date();
  const sections = opts.section ? [opts.section] : schema.sections;
  for (const s of sections) {
    if (!isSectionVisible(s, answers, opts.context)) continue;
    validateFields(s.fields, answers, answers, "", out, now, void 0, opts.context);
  }
  return out;
}
const LEGACY_PHONE_REGEX = "^(\\+\\d{1,4}|0)[\\d\\s\\-\\(\\)]{9,}$";
const clone = (v) => v === void 0 ? v : JSON.parse(JSON.stringify(v));
function normaliseCondition(c, where, notes) {
  if (!c) return c;
  if ("all" in c) return { all: c.all.map((x) => normaliseCondition(x, where, notes)) };
  if ("any" in c) return { any: c.any.map((x) => normaliseCondition(x, where, notes)) };
  if (c.op === "in" && !Array.isArray(c.value)) {
    notes.push(`${where}: condition "${c.field} in '${String(c.value)}'" stored as "contains" (legacy code used array.includes).`);
    return { field: c.field, op: "contains", value: c.value };
  }
  return { ...c };
}
function normaliseDate(token, where, notes) {
  if (!token) return token;
  const t = token.trim().toLowerCase();
  if (t === "today" || t === "tomorrow") return t;
  const m = t.match(/^today\s*(?:minus|-)\s*(\d+)\s*(?:years?|y)$/);
  if (m) {
    const out = `today-${m[1]}y`;
    if (out !== token) notes.push(`${where}: date limit "${token}" stored as "${out}".`);
    return out;
  }
  return token;
}
const mentionsTenDigits = (s) => !!s && /(>=\s*10 digits|at least 10 digits|validatePhone)/i.test(s);
function normaliseValidation(f, where, notes) {
  const v = f.validation;
  if (!v) return;
  v.minDate = normaliseDate(v.minDate, where, notes);
  v.maxDate = normaliseDate(v.maxDate, where, notes);
  if (v.minDate === void 0) delete v.minDate;
  if (v.maxDate === void 0) delete v.maxDate;
  const p = v.pattern;
  const anchored = !!p && p.startsWith("^") && p.endsWith("$");
  if (p && !anchored) {
    if (mentionsTenDigits(p)) {
      v.pattern = LEGACY_PHONE_REGEX;
      v.minDigits = 10;
      notes.push(`${where}: phone rule "${p}" stored as pattern ${LEGACY_PHONE_REGEX} + at least 10 digits (validatePhone).`);
    } else {
      delete v.pattern;
      notes.push(`${where}: note "${p}" was not a rule; no pattern applied (keypress filter only).`);
    }
  } else if (f.type === "phone" && anchored && mentionsTenDigits(v.message) && v.minDigits === void 0) {
    v.minDigits = 10;
    notes.push(`${where}: "at least 10 digits" from createPhoneValidation stored as minDigits: 10.`);
  }
}
function convertField(f, formId, notes, scope) {
  const out = clone(f);
  const where = `${formId}/${scope}${f.key}`;
  out.showWhen = normaliseCondition(f.showWhen, where, notes);
  out.requiredWhen = normaliseCondition(f.requiredWhen, where, notes);
  if (out.showWhen === void 0) delete out.showWhen;
  if (out.requiredWhen === void 0) delete out.requiredWhen;
  normaliseValidation(out, where, notes);
  if (f.children) out.children = f.children.map((c) => convertField(c, formId, notes, `${scope}${f.key}[].`));
  return out;
}
function fromInventory(inv, opts = {}) {
  const notes = [];
  const { sourceFiles, discrepancies, ...rest } = inv;
  const schema = clone(rest);
  schema.sections = inv.sections.map((s) => {
    const sec = { ...clone(s), fields: s.fields.map((f) => convertField(f, inv.id, notes, "")) };
    sec.showWhen = normaliseCondition(s.showWhen, `${inv.id}/section:${s.id}`, notes);
    if (sec.showWhen === void 0) delete sec.showWhen;
    return sec;
  });
  return {
    formId: inv.id,
    revision: 1,
    status: "draft",
    schema,
    changeNote: "Moved from code; must match the old form exactly",
    createdBy: opts.createdBy ?? "migration",
    createdAt: opts.createdAt ?? (/* @__PURE__ */ new Date()).toISOString(),
    migrationNotes: notes,
    legacy: { sourceFiles: sourceFiles ?? [], discrepancies: discrepancies ?? [] }
  };
}
const FIELD_PROPS = [
  "label",
  "type",
  "required",
  "requiredWhen",
  "showWhen",
  "options",
  "otherSpecifyField",
  "validation",
  "verification",
  "autofillFrom",
  "placeholder",
  "helpText",
  "defaultValue",
  "minItems",
  "maxItems"
];
function stable(v) {
  if (v === void 0) return "undefined";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  const o = v;
  return `{${Object.keys(o).filter((k) => o[k] !== void 0).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
}
function index(schema) {
  const m = /* @__PURE__ */ new Map();
  const walk = (fs, prefix, location) => {
    fs.forEach((f, i) => {
      const path = prefix + f.key;
      let p = path, n = 2;
      while (m.has(p)) p = `${path}#${n++}`;
      m.set(p, { field: f, location: `${location}#${i}` });
      if (f.children) walk(f.children, `${path}[].`, `${location}/${f.key}`);
    });
  };
  schema.sections.forEach((s) => walk(s.fields, "", s.id));
  return m;
}
function diffSchemas(before, after) {
  const out = [];
  for (const prop of ["title", "collection", "authRequired", "declaration", "postSubmit"]) {
    if (stable(before[prop]) !== stable(after[prop])) out.push({ kind: "form", property: prop, before: before[prop], after: after[prop] });
  }
  const sb = stable(before.sections.map((s) => ({ id: s.id, title: s.title, description: s.description, showWhen: s.showWhen })));
  const sa = stable(after.sections.map((s) => ({ id: s.id, title: s.title, description: s.description, showWhen: s.showWhen })));
  if (sb !== sa) out.push({ kind: "form", property: "sections", before: before.sections.map((s) => s.title), after: after.sections.map((s) => s.title) });
  const a = index(before), b = index(after);
  for (const [path, { field }] of a) if (!b.has(path)) out.push({ kind: "removed", path, label: field.label });
  for (const [path, { field, location }] of b) {
    const old = a.get(path);
    if (!old) {
      out.push({ kind: "added", path, label: field.label });
      continue;
    }
    for (const p of FIELD_PROPS) {
      if (stable(old.field[p]) !== stable(field[p])) out.push({ kind: "changed", path, label: field.label, property: p, before: old.field[p], after: field[p] });
    }
    if (old.location !== location) out.push({ kind: "moved", path, label: field.label, before: old.location, after: location });
  }
  return out;
}
function legacyParity(schema, legacy) {
  return diffSchemas(fromInventory(legacy).schema, schema);
}
function lintSchema(schema, externalRefs = []) {
  const issues = [];
  const entries = allFields(schema);
  const topKeys = new Set(entries.filter((e) => !e.parent).map((e) => e.field.key));
  const childKeys = /* @__PURE__ */ new Map();
  for (const e of entries) if (e.parent) {
    if (!childKeys.has(e.parent.key)) childKeys.set(e.parent.key, /* @__PURE__ */ new Set());
    childKeys.get(e.parent.key).add(e.field.key);
  }
  const refOk = (ref, parent) => {
    const row = ref.match(/^([^[\]]+)\[\]\.(.+)$/);
    if (row) return childKeys.get(row[1])?.has(row[2]) ?? false;
    if (parent && childKeys.get(parent.key)?.has(ref)) return true;
    return topKeys.has(ref) || externalRefs.includes(ref);
  };
  const seen = /* @__PURE__ */ new Map();
  for (const e of entries) {
    const scope = (e.parent ? e.parent.key + "[]." : "") + e.field.key;
    seen.set(scope, (seen.get(scope) ?? 0) + 1);
  }
  for (const [k, n] of seen) if (n > 1) {
    const sameCondition = entries.filter((e) => (e.parent ? e.parent.key + "[]." : "") + e.field.key === k);
    const distinct = new Set(sameCondition.map((e) => JSON.stringify(e.field.showWhen ?? null)));
    if (distinct.size < n || distinct.has("null")) issues.push({ level: "error", path: k, message: `"${k}" is used by ${n} fields; answers would overwrite each other` });
  }
  for (const { field: f, parent } of entries) {
    const path = (parent ? parent.key + "[]." : "") + f.key;
    for (const [name, c] of [["show", f.showWhen], ["required", f.requiredWhen]]) {
      for (const ref of conditionRefs(c)) {
        if (!refOk(ref, parent)) issues.push({ level: "error", path, message: `The ${name} rule points at "${ref}", which isn't a question on this form` });
        if (ref === f.key) issues.push({ level: "error", path, message: `The ${name} rule depends on the field itself` });
      }
    }
    if ((f.type === "select" || f.type === "radio" || f.type === "multiselect") && !f.options?.length) {
      issues.push({ level: "error", path, message: `"${f.label}" has no options to choose from` });
    }
    if (f.validation?.pattern && !usablePattern(f.validation.pattern)) {
      issues.push({ level: "warning", path, message: `"${f.label}" has a format rule that can't be checked` });
    }
    if ((f.type === "file" || f.type === "files") && !f.validation?.maxSizeMB) {
      issues.push({ level: "warning", path, message: `"${f.label}" has no file size limit` });
    }
    if (f.otherSpecifyField && !refOk(f.otherSpecifyField, parent)) {
      issues.push({ level: "error", path, message: `"Please specify" field "${f.otherSpecifyField}" is missing` });
    }
  }
  const deps = /* @__PURE__ */ new Map();
  for (const { field: f } of entries) {
    const refs = [...conditionRefs(f.showWhen), ...conditionRefs(f.requiredWhen)].map((r) => r.replace(/^.*\[\]\./, ""));
    deps.set(f.key, [...deps.get(f.key) ?? [], ...refs]);
  }
  const state = /* @__PURE__ */ new Map();
  const visit = (k, trail) => {
    if (state.get(k) === 2) return;
    if (state.get(k) === 1) {
      issues.push({ level: "error", path: k, message: `Rules loop: ${[...trail, k].join(" → ")}` });
      return;
    }
    state.set(k, 1);
    for (const d of deps.get(k) ?? []) if (deps.has(d)) visit(d, [...trail, k]);
    state.set(k, 2);
  };
  for (const k of deps.keys()) visit(k, []);
  return issues;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function formatDate(v, withTime = false) {
  let d = null;
  if (v instanceof Date) d = v;
  else if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, day] = v.split("-").map(Number);
    d = new Date(y, m - 1, day);
  } else if (typeof v === "string" || typeof v === "number") d = new Date(v);
  else if (v && typeof v.toDate === "function") d = v.toDate();
  if (!d || isNaN(d.getTime())) return String(v ?? "");
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  return withTime ? `${base}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : base;
}
const formatNaira = (v) => {
  const n = Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}` : String(v);
};
const maskId = (v, keep = 4) => {
  const s = String(v ?? "");
  return s.length <= keep ? s : "•".repeat(s.length - keep) + s.slice(-keep);
};
const SENSITIVE = ["nin", "bvn", "accountNumber", "password"];
function formatAnswer(f, v, opts = {}) {
  if (v === void 0 || v === null || v === "" || Array.isArray(v) && v.length === 0) return null;
  if (f.type === "password") return "••••••";
  if (opts.mask && SENSITIVE.includes(f.type)) return maskId(v);
  const options = normaliseOptions(f);
  const labelOf = (x) => options.find((o) => o.value === String(x))?.label ?? String(x);
  switch (f.type) {
    case "checkbox":
      return v === true || v === "true" ? "Yes" : "No";
    case "yesno":
      return options.length ? labelOf(v) : v === true || v === "true" || v === "yes" ? "Yes" : "No";
    case "select":
    case "radio":
      return labelOf(v);
    case "multiselect":
      return (Array.isArray(v) ? v : [v]).map(labelOf).join(", ");
    case "date":
      return formatDate(v);
    case "datetime":
      return formatDate(v, true);
    case "currency":
      return formatNaira(v);
    case "percent":
      return `${v}%`;
    case "file":
    case "files": {
      const files = Array.isArray(v) ? v : [v];
      return files.map((x) => x?.name ?? "file").join(", ");
    }
    case "repeater":
    case "table":
      return `${v.length} added`;
    default:
      return String(v);
  }
}
function answerSummary(schema, answers, opts = {}) {
  const rowsFor = (fields, values, row) => fields.filter((f) => f.type !== "static" && f.type !== "password" && isFieldVisible(f, answers, row, opts.context)).map((f) => {
    const v = values[f.key];
    const out = { key: f.key, label: f.label, value: formatAnswer(f, v, opts) };
    if ((f.type === "repeater" || f.type === "table") && Array.isArray(v)) {
      out.children = v.map((r) => rowsFor(f.children ?? [], r ?? {}, r ?? {}));
    }
    return out;
  });
  return schema.sections.filter((s) => isSectionVisible(s, answers, opts.context)).map((s) => ({ id: s.id, title: s.title, rows: rowsFor(s.fields, answers) }));
}
const INDEXED = /^([A-Za-z_]\w*)\{n\}$/;
const isIndexedKey = (key) => INDEXED.test(key);
function toStored(schema, answers) {
  const out = { ...answers };
  for (const { field, parent } of allFields(schema)) {
    if (parent) continue;
    const m = field.key.match(INDEXED);
    if (!m || !(field.key in out)) continue;
    const list = Array.isArray(out[field.key]) ? out[field.key] : [out[field.key]];
    delete out[field.key];
    list.forEach((v, i) => {
      out[`${m[1]}${i + 1}`] = v;
    });
  }
  return out;
}
function fromStored(schema, doc) {
  const out = { ...doc };
  for (const { field, parent } of allFields(schema)) {
    if (parent) continue;
    const m = field.key.match(INDEXED);
    if (!m) continue;
    const re = new RegExp(`^${m[1]}(\\d+)$`);
    const found = Object.keys(out).map((k) => [k, k.match(re)]).filter(([, x]) => x).sort((a, b) => Number(a[1][1]) - Number(b[1][1]));
    if (!found.length) continue;
    out[field.key] = found.map(([k]) => out[k]);
    for (const [k] of found) delete out[k];
  }
  return out;
}
function answerKeyShape(schema) {
  const out = {};
  for (const { field, parent } of allFields(schema)) {
    if (field.type === "static") continue;
    out[parent ? `${parent.key}[].${field.key}` : field.key] = field.type;
  }
  return out;
}
function answerKeyChanges(baseline, next) {
  const problems = [];
  for (const prop of ["id", "collection"]) {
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
const isEmpty = (v) => v === void 0 || v === null || v === "" || v === false || Array.isArray(v) && v.length === 0;
function missingRequired(schema, answers) {
  const missing = [];
  const walk = (fields, values, prefix, row) => {
    for (const f of fields) {
      if (f.type === "static") continue;
      const value = values[f.key];
      if (isFieldRequired(f, answers, row) && isEmpty(value)) missing.push({ path: prefix + f.key, label: f.label });
      if (f.children && Array.isArray(value)) {
        value.forEach((r, i) => {
          const rowValues = r && typeof r === "object" ? r : {};
          walk(f.children, rowValues, `${prefix}${f.key}[${i}].`, rowValues);
        });
      }
    }
  };
  for (const s of schema.sections) if (isSectionVisible(s, answers)) walk(s.fields, answers, "");
  return missing;
}
exports.LEGACY_PHONE_REGEX = LEGACY_PHONE_REGEX;
exports.allFields = allFields;
exports.answerKeyChanges = answerKeyChanges;
exports.answerKeyShape = answerKeyShape;
exports.answerSummary = answerSummary;
exports.checkValue = checkValue;
exports.conditionRefs = conditionRefs;
exports.diffSchemas = diffSchemas;
exports.evaluate = evaluate;
exports.formatAnswer = formatAnswer;
exports.formatDate = formatDate;
exports.formatNaira = formatNaira;
exports.fromInventory = fromInventory;
exports.fromStored = fromStored;
exports.isFieldRequired = isFieldRequired;
exports.isFieldVisible = isFieldVisible;
exports.isIndexedKey = isIndexedKey;
exports.isSectionVisible = isSectionVisible;
exports.legacyParity = legacyParity;
exports.lintSchema = lintSchema;
exports.maskId = maskId;
exports.missingRequired = missingRequired;
exports.normaliseOptions = normaliseOptions;
exports.pruneHidden = pruneHidden;
exports.resolveDateToken = resolveDateToken;
exports.resolveRef = resolveRef;
exports.stable = stable;
exports.toStored = toStored;
exports.usablePattern = usablePattern;
exports.validate = validate;
