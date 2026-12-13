'use strict';

/**
 * Turns a form reader's draft (from Gemini or the local mock) into a form-engine schema
 * (src/formEngine/types.ts). Whatever the reader returns passes through here, so this is where
 * the output is made safe: only known field types, unique storable keys, real choices, and show
 * rules that point at an earlier yes/no or choice question. Anything changed or dropped is listed
 * as "unsure" for the reviewer.
 *
 * Draft shape (both providers):
 *   { title, sections: [{ title, description?, fields: [{ id, label, type, required, options?,
 *     showWhen?: { field, equals } | showWhenField?, showWhenEquals?, helpText?, uncertain?, reason? }] }],
 *     notes?: string[] }
 */

const { collectionForCategory } = require('../cmsSubmissions.cjs');

const FIELD_TYPES = new Set(['text', 'textarea', 'email', 'phone', 'number', 'currency', 'date', 'time',
  'select', 'multiselect', 'radio', 'yesno', 'checkbox', 'file', 'signature']);
const CHOICE_TYPES = new Set(['select', 'radio', 'multiselect']);
const ALIASES = { string: 'text', shorttext: 'text', longtext: 'textarea', paragraph: 'textarea', integer: 'number', amount: 'currency', money: 'currency',
  dropdown: 'select', choice: 'radio', boolean: 'yesno', yes_no: 'yesno', 'yes/no': 'yesno', upload: 'file', attachment: 'file', tel: 'phone', datetime: 'date' };
/** Keys the submission path writes itself; a question must not use them. */
const RESERVED = new Set(['id', 'formId', 'formType', 'ticketId', 'status', 'claim', 'timestamp', 'createdAt', 'submittedAt', 'submittedBy',
  'userUid', 'submittedByUid', 'revision', 'answers', 'constructor', 'prototype', 'toString', 'hasOwnProperty']);
const MAX_FIELDS = 300;
const MAX_OPTIONS = 60;
const MAX_LABEL = 200;
const FILE_RULES = { accept: ['.pdf', '.jpg', '.jpeg', '.png'], maxSizeMB: 10 };

const clean = (s, max = MAX_LABEL) => String(s == null ? '' : s)
  .replace(/[\u0000-\u001f]/g, ' ')
  .replace(/_{2,}/g, ' ')
  .replace(/\s*\*+\s*/g, ' ')
  .replace(/\s+/g, ' ')
  .replace(/[\s:]+$/, '')
  .trim()
  .slice(0, max);

function camelKey(s) {
  // Already a camelCase identifier (a reader's id such as "anyoneInjured"): keep it.
  if (/^[a-z][A-Za-z0-9]*$/.test(String(s || '')) && /[A-Z]/.test(s)) return s.slice(0, 40);
  const words = String(s || '').normalize('NFKD').replace(/[^\w\s]/g, ' ').replace(/_/g, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 6);
  let key = words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join('');
  if (!key) key = 'question';
  if (/^\d/.test(key)) key = `q${key}`;
  return key.slice(0, 40);
}

const optionValue = (label) => camelKey(label).slice(0, 40) || 'option';

function normaliseType(raw) {
  const t = String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
  if (FIELD_TYPES.has(t)) return { type: t, known: true };
  if (ALIASES[t]) return { type: ALIASES[t], known: true };
  if (t === 'multiselect' || t === 'checkboxes') return { type: 'multiselect', known: true };
  return { type: 'text', known: false };
}

/** Yes/no answers are stored as "true"/"false" (FieldControl's default choices). */
function yesNoValue(v) {
  const s = String(v).trim().toLowerCase();
  if (['yes', 'y', 'true', '1'].includes(s)) return 'true';
  if (['no', 'n', 'false', '0'].includes(s)) return 'false';
  return null;
}

/**
 * @param {object} draft  the reader's output
 * @param {{ formId: string, category?: string, title?: string }} opts
 * @returns {{ schema: object, uncertain: {key: string, label: string, reason: string}[], notes: string[] }}
 */
function draftToSchema(draft, { formId, category = 'other', title } = {}) {
  const uncertain = [];
  const notes = Array.isArray(draft && draft.notes) ? draft.notes.map(n => clean(n, 300)).filter(Boolean).slice(0, 20) : [];
  const flag = (key, label, reason) => { if (!uncertain.some(u => u.key === key && u.reason === reason)) uncertain.push({ key, label, reason: clean(reason, 300) }); };
  const used = new Set();
  const byRef = new Map(); // reader id or lower-case label -> placed field
  const placed = [];
  const sections = [];
  let total = 0;

  const uniqueKey = (base) => {
    let k = RESERVED.has(base) ? `${base}Answer` : base;
    if (!/^[A-Za-z_]\w*$/.test(k)) k = 'question';
    let n = 2;
    const root = k;
    while (used.has(k)) k = `${root}${n++}`;
    used.add(k);
    return k;
  };

  const rawSections = Array.isArray(draft && draft.sections) ? draft.sections : [];
  rawSections.forEach((rs, si) => {
    const fields = [];
    for (const rf of Array.isArray(rs && rs.fields) ? rs.fields : []) {
      if (total >= MAX_FIELDS) { if (!notes.includes('The form had more than 300 questions; the rest were left out.')) notes.push('The form had more than 300 questions; the rest were left out.'); break; }
      const label = clean(rf && rf.label);
      if (!label) continue;
      const { type: t0, known } = normaliseType(rf.type);
      let type = t0;
      // A reader's id makes the key only when it is descriptive ("anyoneInjured", not "f12").
      const descriptiveId = typeof rf.id === 'string' && /^[A-Za-z][A-Za-z0-9_]{3,39}$/.test(rf.id) && !/^(f|q|field|question)_?\d+$/i.test(rf.id);
      const key = uniqueKey(camelKey(descriptiveId ? rf.id : label));
      const field = { key, label, type, required: rf.required === true };
      if (!known) flag(key, label, `The reader suggested an unknown answer type ("${clean(rf.type, 30)}"); set to a short answer.`);
      if (rf.uncertain === true) flag(key, label, rf.reason ? clean(rf.reason, 300) : 'The reader was not sure about this question.');
      if (String(rf.label).length > MAX_LABEL) flag(key, label, 'The question was very long and has been shortened.');

      if (CHOICE_TYPES.has(type)) {
        const seen = new Set();
        const options = (Array.isArray(rf.options) ? rf.options : [])
          .map(o => clean(typeof o === 'object' && o ? o.label || o.value : o, 120))
          .filter(o => o && !seen.has(o.toLowerCase()) && seen.add(o.toLowerCase()))
          .slice(0, MAX_OPTIONS);
        const yn = options.length === 2 && yesNoValue(options[0]) === 'true' && yesNoValue(options[1]) === 'false';
        if (yn) type = field.type = 'yesno';
        else if (options.length < 2) {
          type = field.type = 'text';
          flag(key, label, 'It looked like a choice question but fewer than two choices were found; set to a short answer.');
        } else {
          const values = new Set();
          field.options = options.map(o => {
            let v = optionValue(o); let n = 2; const base = v;
            while (values.has(v)) v = `${base}${n++}`;
            values.add(v);
            return { value: v, label: o };
          });
        }
      }
      if (type === 'file') field.validation = { ...FILE_RULES };
      const help = clean(rf.helpText, 300);
      if (help) field.helpText = help;

      // Show rule: resolved after the field is known, against questions placed before it.
      const cond = rf.showWhen && typeof rf.showWhen === 'object' ? rf.showWhen : (rf.showWhenField ? { field: rf.showWhenField, equals: rf.showWhenEquals } : null);
      if (cond && cond.field) {
        const target = byRef.get(String(cond.field)) || byRef.get(String(cond.field).toLowerCase());
        let rule = null;
        if (target && target.type === 'yesno') {
          const v = yesNoValue(cond.equals === undefined ? 'yes' : cond.equals);
          if (v) rule = { field: target.key, op: 'eq', value: v };
        } else if (target && target.type === 'checkbox') {
          rule = { field: target.key, op: yesNoValue(cond.equals) === 'false' ? 'falsy' : 'truthy' };
        } else if (target && CHOICE_TYPES.has(target.type)) {
          const want = String(cond.equals || '').trim().toLowerCase();
          const opt = (target.options || []).find(o => o.value.toLowerCase() === want || o.label.toLowerCase() === want);
          if (opt) rule = { field: target.key, op: target.type === 'multiselect' ? 'contains' : 'eq', value: opt.value };
        }
        if (rule) field.showWhen = rule;
        else flag(key, label, 'Its "show only if" rule did not match an earlier yes/no or choice question, so it always shows. Add the rule by hand if needed.');
      }

      fields.push(field);
      placed.push(field);
      total++;
      if (rf.id) byRef.set(String(rf.id), field);
      byRef.set(label.toLowerCase(), field);
      byRef.set(key, field);
    }
    if (!fields.length) return;
    const section = { id: `s${sections.length + 1}`, title: clean(rs.title, 120) || (si === 0 ? 'Details' : `Part ${sections.length + 1}`), fields };
    const desc = clean(rs.description, 1000);
    if (desc) section.description = desc;
    sections.push(section);
  });

  if (!sections.length) sections.push({ id: 's1', title: 'Details', fields: [] });
  const labels = new Map();
  for (const f of placed) {
    const l = f.label.toLowerCase();
    if (labels.has(l)) flag(f.key, f.label, 'Another question has the same wording. Check both are needed.');
    labels.set(l, f);
  }

  const schema = {
    id: formId,
    title: clean(title || (draft && draft.title), 120) || 'Imported form',
    category,
    audience: 'any',
    route: `/forms/${formId}`,
    collection: collectionForCategory(category),
    authRequired: false,
    sections,
    postSubmit: { emailToCustomer: false, emailToAdmins: false, pdfGenerated: false, notes: `Created from an uploaded document. Answers are stored in ${collectionForCategory(category)}.` },
  };
  return { schema, uncertain, notes };
}

/**
 * Removes show rules the engine's checks reject (missing target, loops) and lists them as unsure.
 * `lint` is engine.lintSchema. Returns the remaining lint errors.
 */
function repairWithLint(schema, uncertain, lint) {
  for (let pass = 0; pass < 3; pass++) {
    const errors = lint(schema).filter(i => i.level === 'error');
    if (!errors.length) return [];
    let changed = false;
    for (const e of errors) {
      for (const s of schema.sections) {
        for (const f of s.fields) {
          if (f.key === e.path && f.showWhen) {
            delete f.showWhen;
            changed = true;
            uncertain.push({ key: f.key, label: f.label, reason: 'Its "show only if" rule was removed because it did not pass the form checks.' });
          }
        }
      }
    }
    if (!changed) return errors;
  }
  return lint(schema).filter(i => i.level === 'error');
}

module.exports = { draftToSchema, repairWithLint, camelKey, FIELD_TYPES };
