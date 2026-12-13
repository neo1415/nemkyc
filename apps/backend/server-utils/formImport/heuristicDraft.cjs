'use strict';

/**
 * The local, free form reader (FORM_AI_PROVIDER=mock). Deterministic: the same text always gives
 * the same draft, so the whole import flow can be tested without an AI service.
 *
 * It reads a paper form line by line:
 *   - CAPITALISED short lines (or "Section 2", "Part B") start a new step;
 *   - "Question: ____", "Question?", "[ ] A  [ ] B", "Title: Mr / Mrs / Dr" are questions;
 *   - "Yes / No" or "[ ] Yes [ ] No" make a yes/no question;
 *   - "If yes, ..." / "If no, ..." lines are shown only for that answer of the last yes/no question;
 *   - words in the question pick the answer type (date, amount, phone, email, upload, signature...);
 *   - "*" marks a required question when the form uses stars; otherwise every question is required
 *     except uploads, and that guess is listed in the notes.
 * Other text becomes the step's description. Anything it guessed is marked unsure.
 */

const YES_NO = /\[\s?\]\s*yes\b[\s\S]*\[\s?\]\s*no\b|\byes\s*\/\s*no\b|\(\s*yes\s*\/\s*no\s*\)|\byes\s{2,}no\b/i;
const IF_ANSWER = /^if\s+(yes|no|so)\b[\s,:;.-]*(.*)$/i;
const BLANKS = /_{3,}|\.{5,}/;
const BOX = /\[\s?\]|☐|□/;

function isHeading(line) {
  if (/^(section|part)\s+[\dA-Z]+\b/i.test(line) && line.length <= 80) return true;
  if (line.length > 60 || BLANKS.test(line) || BOX.test(line) || /\?/.test(line)) return false;
  const letters = line.replace(/[^A-Za-z]/g, '');
  if (letters.length < 3) return false;
  const upper = letters.replace(/[^A-Z]/g, '').length;
  return upper / letters.length >= 0.85;
}

function inferType(label) {
  const l = label.toLowerCase();
  if (/\b(upload|attach|enclose|photos?|photographs?|copy of|scan of|picture)\b/.test(l)) return 'file';
  if (/\bsignature\b|\bsigned\b|\bsign here\b/.test(l)) return 'signature';
  if (/e-?mail/.test(l)) return 'email';
  if (/\b(phone|telephone|mobile|gsm|tel)\b/.test(l)) return 'phone';
  if (/\bdate\b|\bd\.?o\.?b\b|\bborn\b/.test(l)) return 'date';
  if (/^time\b|\btime of\b|\btime\s*\(/.test(l)) return 'time';
  if (/\b(amount|cost|value|price|premium|sum insured|estimate|estimated)\b|₦|\(n\)|\bnaira\b|\bngn\b/.test(l)) return 'currency';
  if (/\b(how many|year of|age|quantity|no\. of|number of (persons|people|vehicles|items|passengers))\b/.test(l)) return 'number';
  if (/\b(describe|description|details|explain|circumstances|how (did|the)|give full|particulars|address|names of the|reasons?)\b/.test(l)) return 'textarea';
  return 'text';
}

const sentence = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const ACRONYMS = /\b(kyc|cdd|nfiu|nin|bvn|cac|id|nem|pep|gsm|rc)\b/gi;
/** "MOTOR CLAIM FORM (KYC)" -> "Motor claim form (KYC)"; mixed-case text is left alone. */
const unshout = (s) => (/[a-z]/.test(s) ? s : sentence(s.toLowerCase()).replace(ACRONYMS, m => m.toUpperCase()));

/** "give names of the injured persons" -> "Names of the injured persons". */
function followUpLabel(rest) {
  const r = rest.replace(/^(please\s+)?(give|state|provide|enter|write|supply)\s+(the\s+)?/i, '');
  return sentence(r.trim());
}

function splitQuestion(line) {
  // Label is everything before the answer space, the choices or the first colon.
  const cuts = [line.search(BLANKS), line.search(BOX)].filter(i => i > 0);
  const colon = line.indexOf(':');
  const q = line.indexOf('?');
  if (q > 0) cuts.push(q + 1);
  if (colon > 0) cuts.push(colon);
  const at = cuts.length ? Math.min(...cuts) : line.length;
  return { label: line.slice(0, at), rest: line.slice(at).replace(/^[?:\s]+/, '') };
}

function heuristicDraft(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.replace(/\s+$/, '').trim()).filter(Boolean);
  const starMode = /\*/.test(text) && /\bmarked\s*\*|\*\s*(=|means)|\*[^\n]*required|required[^\n]*\*/i.test(text) || (text.match(/\*/g) || []).length >= 3;
  const notes = [];
  let title = '';
  const sections = [];
  let current = null;
  let lastYesNo = null;
  let idn = 0;
  const startSection = (t) => { current = { title: t, description: '', fields: [] }; sections.push(current); };

  for (const raw of lines) {
    if (!title) { title = unshout(raw.replace(/\s+/g, ' ')); continue; }
    if (isHeading(raw)) { startSection(unshout(raw)); continue; }
    if (!current) startSection('Details');
    const line = raw.replace(/\s+/g, (m) => (m.length > 1 ? '  ' : ' '));
    const starred = /\*/.test(line);
    const plain = line.replace(/\*/g, '');
    const ifm = plain.match(IF_ANSWER);
    const looksLikeQuestion = ifm || BLANKS.test(plain) || BOX.test(plain) || YES_NO.test(plain) || /\?\s*$/.test(plain) || /:\s*$/.test(plain)
      || /:\s*\S+(\s*\/\s*\S+){1,}/.test(plain);
    if (!looksLikeQuestion) {
      // Instructions under the title, or declaration wording.
      if (!sections.length || (sections.length === 1 && !current.fields.length && current.title === 'Details' && !current.description && raw.length < 120)) {
        if (!current.description) current.description = raw;
      } else {
        current.description = `${current.description ? current.description + ' ' : ''}${raw}`;
      }
      continue;
    }
    const id = `f${++idn}`;
    const field = { id, label: '', type: 'text', required: starMode ? starred : true };

    // A single tick box with a statement: a declaration checkbox.
    const boxes = (plain.match(/\[\s?\]|☐|□/g) || []).length;
    if (boxes === 1 && BOX.test(plain.slice(0, 4))) {
      field.label = plain.replace(BOX, '').trim();
      field.type = 'checkbox';
      current.fields.push(field);
      continue;
    }

    if (ifm) {
      const { label } = splitQuestion(ifm[2] || '');
      field.label = followUpLabel(label || ifm[2]) || 'Please give details';
      field.type = inferType(field.label);
      if (field.type === 'text' && field.label.length > 50) field.type = 'textarea';
      if (lastYesNo) {
        field.showWhen = { field: lastYesNo.id, equals: /no/i.test(ifm[1]) ? 'no' : 'yes' };
        // Asked only when it applies, so it is required when shown if its question was.
        if (!starMode || !starred) field.required = starred || lastYesNo.required;
      } else {
        field.uncertain = true;
        field.reason = `"If ${ifm[1].toLowerCase()}" but no yes/no question came before it.`;
      }
      current.fields.push(field);
      continue;
    }

    const { label, rest } = splitQuestion(plain);
    field.label = label.trim();
    if (YES_NO.test(plain)) {
      field.type = 'yesno';
      field.label = field.label.replace(/\(?\s*yes\s*\/\s*no\s*\)?/i, '').trim();
      lastYesNo = field;
      current.fields.push(field);
      continue;
    }
    const boxOptions = rest.split(/\[\s?\]|☐|□/).map(s => s.trim()).filter(Boolean);
    const slashOptions = !BLANKS.test(rest) && /\S\s*\/\s*\S/.test(rest) ? rest.split('/').map(s => s.trim()).filter(Boolean) : [];
    const options = boxes >= 2 ? boxOptions : slashOptions.length >= 2 && slashOptions.every(o => o.length <= 40) ? slashOptions : [];
    if (options.length >= 2) {
      field.type = options.length >= 4 ? 'select' : 'radio';
      field.options = options;
      current.fields.push(field);
      continue;
    }
    field.type = inferType(field.label);
    if (field.type === 'file' && !starMode) field.required = false;
    if (!BLANKS.test(plain) && !/:\s*$/.test(plain) && /\?\s*$/.test(plain) && field.type === 'text') {
      field.type = 'textarea';
      field.uncertain = true;
      field.reason = 'No answer space or choices were found next to this question; set to a long answer.';
    }
    if (field.label.length > 120) { field.uncertain = true; field.reason = 'Very long question: check the wording.'; }
    current.fields.push(field);
  }

  if (!starMode && sections.some(s => s.fields.length)) notes.push('The document does not mark which questions must be answered, so every question except uploads was set to required. Check this before publishing.');
  return { title: title || 'Imported form', sections: sections.filter(s => s.fields.length || s.description), notes };
}

module.exports = { heuristicDraft, inferType, isHeading };
