'use strict';

/**
 * Form CMS rules, kept free of Express/Firestore so they can be unit-tested.
 *
 * Roles (normalised): 'claims', 'compliance', 'admin', 'super admin'.
 *  - claims       edit drafts of claims forms
 *  - compliance   edit drafts of KYC/CDD/NFIU/identity forms; approve them
 *  - admin, super admin   edit anything; publish
 * KYC/CDD/NFIU/identity forms need a second person's approval before publishing: someone with
 * compliance/admin/super admin who is not the person who last edited the draft.
 * Field keys that were ever published cannot change type, because stored answers use them.
 * Forms whose customer page is drawn from the published schema (liveEngineForms.cjs) are stricter:
 * a publish can't add, remove, rename or retype any stored answer key.
 */

const engine = require('../src/lib/formEngine.generated.cjs');
const live = require('./liveEngineForms.cjs');

const COMPLIANCE_CATEGORIES = new Set(['kyc', 'cdd', 'nfiu', 'identity']);
const EDITORS = { claims: ['claims'], kyc: ['compliance'], cdd: ['compliance'], nfiu: ['compliance'], identity: ['compliance'], other: [] };
const ADMINS = new Set(['admin', 'super admin']);

const needsSecondApproval = (category) => COMPLIANCE_CATEGORIES.has(category);

function canEdit(role, category) {
  return ADMINS.has(role) || (EDITORS[category] || []).includes(role);
}

const canPublish = (role) => ADMINS.has(role);

function canApprove(role, category, approverUid, draft) {
  if (!needsSecondApproval(category)) return { ok: false, reason: 'This form does not need a second approval' };
  if (!(role === 'compliance' || ADMINS.has(role))) return { ok: false, reason: 'Only compliance or admins can approve' };
  if (draft && draft.updatedBy === approverUid) return { ok: false, reason: 'The person who made the changes cannot approve them' };
  return { ok: true };
}

/** Flatten field paths to types, e.g. { "directors[].nin": "nin" }. */
function fieldTypes(schema) {
  const out = {};
  const walk = (fields, prefix) => {
    for (const f of fields || []) {
      out[prefix + f.key] = f.type;
      if (f.children) walk(f.children, `${prefix}${f.key}[].`);
    }
  };
  for (const s of (schema && schema.sections) || []) walk(s.fields, '');
  return out;
}

/** Keys published before whose type changed in the draft (would misread stored answers). */
function lockedKeyViolations(publishedSchemas, draftSchema) {
  const draft = fieldTypes(draftSchema);
  const problems = [];
  const seen = new Set();
  for (const pub of publishedSchemas) {
    const types = fieldTypes(pub);
    for (const [path, type] of Object.entries(types)) {
      if (path in draft && draft[path] !== type && !seen.has(path)) {
        seen.add(path);
        problems.push({ level: 'error', path, message: `"${path}" was published as ${type}; stored answers would be misread as ${draft[path]}. Add a new question instead.` });
      }
    }
  }
  return problems;
}

/** Minimal shape check before anything is stored. Returns a list of problems. */
function shapeErrors(schema) {
  const errs = [];
  if (!schema || typeof schema !== 'object') return ['Schema is missing'];
  for (const k of ['id', 'title', 'category', 'collection']) if (typeof schema[k] !== 'string' || !schema[k]) errs.push(`Schema needs "${k}"`);
  if (!Array.isArray(schema.sections) || schema.sections.length === 0) errs.push('Schema needs at least one section');
  const walk = (fields, where) => {
    if (!Array.isArray(fields)) { errs.push(`${where}: fields must be a list`); return; }
    for (const f of fields) {
      // Stored answers need safe property names. Display-only ("static") fields are never stored,
      // and some legacy ones have descriptive keys such as "(not stored) declaration date".
      const keyOk = f && typeof f.key === 'string' && (f.type === 'static' ? f.key.trim().length > 0 && f.key !== '__proto__'
        // Numbered file keys (pictureOfLoss{n} -> pictureOfLoss1, 2, …) match the legacy storage shape.
        : (f.type === 'files' ? /^[A-Za-z_][\w]*(\{n\})?$/ : /^[A-Za-z_][\w]*$/).test(f.key));
      if (!keyOk) errs.push(`${where}: invalid field key ${JSON.stringify(f && f.key)}`);
      if (!f || typeof f.label !== 'string') errs.push(`${where}/${f && f.key}: label is required`);
      if (!f || typeof f.required !== 'boolean') errs.push(`${where}/${f && f.key}: required must be true or false`);
      if (f && f.children) walk(f.children, `${where}/${f.key}`);
    }
  };
  for (const s of schema.sections || []) walk(s && s.fields, `section ${s && s.id}`);
  return errs;
}

/** All checks for a draft about to be published. Errors block publishing. */
function publishChecks({ draft, publishedSchemas, publisherRole, publisherUid }) {
  const blocking = [];
  if (!canPublish(publisherRole)) blocking.push('Only admins can publish');
  const shape = shapeErrors(draft.schema);
  blocking.push(...shape);
  if (!shape.length) {
    for (const i of engine.lintSchema(draft.schema)) if (i.level === 'error') blocking.push(`${i.path}: ${i.message}`);
    for (const i of lockedKeyViolations(publishedSchemas, draft.schema)) blocking.push(i.message);
    blocking.push(...live.liveKeyViolations(draft.formId || draft.schema.id, draft.schema));
  }
  if (needsSecondApproval(draft.schema.category)) {
    const approved = draft.approvedBy && draft.approvedRevisionHash === hashSchema(draft.schema);
    if (!approved) blocking.push('A compliance officer must approve these exact changes before publishing');
    else if (draft.approvedBy === publisherUid && draft.updatedBy === publisherUid) blocking.push('Approval must come from a different person');
  }
  return blocking;
}

/** Stable hash so an approval only covers the exact schema that was approved. */
function hashSchema(schema) {
  return require('crypto').createHash('sha256').update(engine.stable(schema)).digest('hex');
}

module.exports = {
  engine,
  canEdit,
  canPublish,
  canApprove,
  needsSecondApproval,
  lockedKeyViolations,
  shapeErrors,
  publishChecks,
  hashSchema,
  fieldTypes,
  live,
};
