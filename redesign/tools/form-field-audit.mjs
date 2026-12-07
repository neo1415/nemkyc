#!/usr/bin/env node
// Checks that the form inventories (redesign/inventory/*.json), and therefore the Form CMS
// schemas built from them, hold every field the live legacy form pages collect.
//
// It reads each legacy page's source text directly (not the inventory's notes) and collects the
// field names it can see: yup schema keys, defaultValues keys, name="..." props, register()/watch()
// calls, step field lists and file-upload keys. It then reports:
//   - MISSING: a name the page uses that no inventory field has (possible data loss);
//   - UNSEEN:  an inventory field whose key never appears in the page source (possible invention).
// Known non-field names (UI state, declaration checkboxes handled by the declaration block, etc.)
// are listed in IGNORE with the reason. Exit code 1 if anything is unexplained.
//
// Run from the repo root: node redesign/tools/form-field-audit.mjs [--verbose]
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const INV = path.join(ROOT, 'redesign/inventory');
const verbose = process.argv.includes('--verbose');

// Names that appear like fields in the page source but are not customer data fields of the form.
// Each entry needs a reason; keep this list short and specific.
const IGNORE = new Map(Object.entries({
  // Declaration block (inventory `declaration.checkboxes`, signature, date): stored, but modelled
  // on the declaration rather than as section fields.
  agreeToDataPrivacy: 'declaration checkbox',
  declarationTrue: 'declaration checkbox',
  declarationAdditionalInfo: 'declaration checkbox',
  declarationDocuments: 'declaration checkbox',
  signature: 'declaration signature',
  signatureDate: 'declaration date',
  dateOfSignature: 'declaration date',
  declarationDate: 'declaration date',
}));

// Names a specific page uses that are not separate answers, checked by hand against the source.
const EXPLAINED = {
  'partners-cdd': {
    employerPhone: 'in the directors yup schema and defaults, but the page renders no input; always saved empty (NAICOM Partners CDD collects it)',
    taxIdNumber: 'in the directors yup schema and defaults, but the page renders no input; always saved empty (NAICOM Partners CDD collects it)',
  },
  'fire-special-perils-claim': {
    picturesOfLoss: 'list of blank slots that only counts upload boxes; the files are saved as pictureOfLoss1, pictureOfLoss2, ... (inventory: pictureOfLoss{n})',
    additionalDocuments: 'list of blank slots that only counts upload boxes; the files are saved as additionalDocument1, ... (inventory: additionalDocument{n})',
  },
};

// Field types that are display text only and hold no answer.
const DISPLAY_ONLY = new Set(['static', 'heading', 'note']);

const flat = (fields) => fields.flatMap(f => [f, ...flat(f.children ?? [])]);

function inventoryForms() {
  return fs.readdirSync(INV).filter(f => f.endsWith('.json')).flatMap(f => {
    let d; try { d = JSON.parse(fs.readFileSync(path.join(INV, f), 'utf8')); } catch { return []; }
    if (!d || !Array.isArray(d.sections)) return [];
    if (!['claims', 'kyc', 'cdd', 'nfiu', 'identity'].includes(d.category) || /chooser|landing/.test(d.id)) return [];
    return [d];
  });
}

/** Field names visible in a legacy page's source. */
function sourceNames(src) {
  const names = new Set();
  const add = (s) => { for (const part of s.split('.')) if (/^[A-Za-z_]\w*$/.test(part)) names.add(part); };
  // name="x", name='x', name={`list.${i}.x`}, name={"x"}
  for (const m of src.matchAll(/\bname=\{?\s*["'`]([^"'`]+)["'`]/g)) add(m[1].replace(/\$\{[^}]*\}/g, ''));
  // register('x'), watch('x'), setValue('x', getValues('x'), trigger('x'), useFieldArray({ name: 'x' })
  for (const m of src.matchAll(/\b(?:register|watch|setValue|getValues|trigger|clearErrors|resetField)\(\s*["'`]([^"'`]+)["'`]/g)) add(m[1].replace(/\$\{[^}]*\}/g, ''));
  for (const m of src.matchAll(/useFieldArray\(\{[^}]*name:\s*["'`](\w+)["'`]/g)) add(m[1]);
  // yup schema keys and defaultValues keys: "  key: yup." / "  key: createXValidation(" / "  key: '',"
  for (const block of objectBlocks(src, /(?:yup\.object\(\)(?:\.shape)?\(|yup\.object\(|defaultValues[^=]*=\s*|defaultValues:\s*)\{/g)) {
    for (const m of block.matchAll(/^\s*["']?([A-Za-z_]\w*)["']?\s*:/gm)) names.add(m[1]);
  }
  // File keys merged into the submission: uploadedFiles.x, handleFileSelect('x'), fileUrls.x / ['x']
  for (const m of src.matchAll(/\b(?:uploadedFiles|fileUrls|files)\s*(?:\.\s*(\w+)|\[\s*["'](\w+)["']\s*\])/g)) names.add(m[1] || m[2]);
  for (const m of src.matchAll(/\b(?:handleFileSelect|handleFileUpload|handleFileChange|onFileSelect|setFile)\w*\(\s*["'](\w+)["']/g)) names.add(m[1]);
  return names;
}

/** Text of each `{...}` object literal that starts right after a match of `opener`. */
function objectBlocks(src, opener) {
  const out = [];
  for (const m of src.matchAll(opener)) {
    let i = m.index + m[0].length, depth = 1;
    const start = i;
    while (i < src.length && depth > 0) { const c = src[i++]; if (c === '{') depth++; else if (c === '}') depth--; }
    // Only top-level keys of this block: drop nested object bodies.
    let body = src.slice(start, i - 1), prev;
    do { prev = body; body = body.replace(/\{[^{}]*\}/g, '{}'); } while (body !== prev);
    out.push(body);
  }
  return out;
}

const VALIDATION_WORDS = new Set(['is', 'then', 'otherwise', 'required', 'message', 'test', 'name', 'params', 'excludeEmptyString', 'abortEarly']);

let problems = 0;
const summary = [];
for (const form of inventoryForms().sort((a, b) => a.id.localeCompare(b.id))) {
  const page = form.sourceFiles?.[0];
  if (!page || !fs.existsSync(path.join(ROOT, page))) { console.log(`${form.id}: legacy page not found (${page})`); problems++; continue; }
  // Commented-out code collects nothing, so drop comments before looking for names.
  const src = fs.readFileSync(path.join(ROOT, page), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  const fields = form.sections.flatMap(s => flat(s.fields)).filter(f => !DISPLAY_ONLY.has(f.type));
  const invKeys = new Set(fields.map(f => f.key));
  for (const f of fields) if (f.otherSpecifyField) invKeys.add(f.otherSpecifyField);

  const seen = sourceNames(src);
  // A source name is only interesting if it is used as a form value somewhere (appears in a
  // name=/register/schema/default position). sourceNames already restricts to those positions.
  const explained = EXPLAINED[form.id] ?? {};
  const missing = [...seen].filter(n => !invKeys.has(n) && !IGNORE.has(n) && !VALIDATION_WORDS.has(n) && !explained[n]);
  // A numbered file list key "x{n}" appears in the source as a template: `x${index + 1}`.
  const unseen = [...invKeys].filter(k => !new RegExp(`\\b${k.replace('{n}', '(?:\\$\\{|\\d)')}`).test(src));

  summary.push({ form: form.id, inventory: invKeys.size, missing, unseen });
  if (missing.length || unseen.length || verbose) {
    console.log(`\n${form.id}  (${page}; ${invKeys.size} inventory fields)`);
    if (missing.length) console.log(`  MISSING from inventory: ${missing.join(', ')}`);
    if (unseen.length) console.log(`  UNSEEN in page source:  ${unseen.join(', ')}`);
  }
  problems += missing.length + unseen.length;
}
console.log(`\n${summary.length} forms checked, ${summary.reduce((n, s) => n + s.inventory, 0)} inventory fields, ${problems} names to explain.`);
process.exit(problems ? 1 : 0);
