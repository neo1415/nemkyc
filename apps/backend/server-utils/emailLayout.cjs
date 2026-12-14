'use strict';

/**
 * The one layout every NEM Forms email uses (redesign/design-canvas/project/Emails.dc.html).
 *
 * Plain, single column, at most one button. Every email is built from a list of blocks and
 * comes back as both HTML and plain text, so the two never drift apart. Every value is escaped
 * here; callers pass plain strings and never HTML.
 *
 * Blocks:
 *   { p: text }                      a paragraph; text may be a string or an array of
 *                                    strings and { b: 'bold part' } pieces
 *   { facts: [[label, value], ...] } a short label/value table (empty values are skipped);
 *                                    [label, value, { mono: true }] sets a value in monospace
 *   { list: [text, ...], ordered }   a bulleted or numbered list
 *   { quote: text, tone }            a boxed passage (tone: 'accent' | 'warn'), line breaks kept
 *   { small: text }                  grey small print
 *   { heading: text }                a sub-heading inside the body
 *   { link: url }                    the button's address written out, for clients that hide buttons
 *   { links: [[label, url, note], ...] } a list of links (e.g. attached files); note is grey text after
 */

const COLORS = {
  ink: '#1a1a1a',
  body: '#3a3a3a',
  muted: '#595959',
  page: '#fafafa',
  card: '#ffffff',
  rule: '#e8e8e8',
  accent: '#822627',
  warn: '#e8ca33',
};

const FONT = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, Menlo, Consolas, 'Courier New', monospace";

const { NEM_CONTACTS } = require('./nemContacts.cjs');

const COMPANY_LINE = `NEM Insurance Plc · ${NEM_CONTACTS.address}`;

function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/** Only http(s) and mailto addresses go into an href; anything else becomes '#'. */
function safeUrl(url) {
  const text = String(url || '').trim();
  return /^(https?:\/\/|mailto:)/i.test(text) ? text : '#';
}

const pieces = (text) => (Array.isArray(text) ? text : [text]).filter((piece) => piece !== null && piece !== undefined && piece !== '');

function inlineHtml(text) {
  return pieces(text)
    .map((piece) => (typeof piece === 'object' ? `<strong style="color:${COLORS.ink};">${escapeHtml(piece.b)}</strong>` : escapeHtml(piece)))
    .join('');
}

function inlineText(text) {
  return pieces(text).map((piece) => (typeof piece === 'object' ? piece.b : String(piece))).join('');
}

const linesHtml = (text) => escapeHtml(text).replace(/\r?\n/g, '<br>');

const P_STYLE = `margin:0 0 16px 0;color:${COLORS.body};font-size:16px;line-height:1.6;`;

function blockHtml(block) {
  if (block.p !== undefined) return `<p style="${P_STYLE}">${inlineHtml(block.p)}</p>`;
  if (block.heading !== undefined) {
    return `<p style="margin:24px 0 8px 0;color:${COLORS.ink};font-size:16px;font-weight:bold;">${escapeHtml(block.heading)}</p>`;
  }
  if (block.facts) {
    const rows = block.facts.filter(([, value]) => value !== null && value !== undefined && String(value) !== '');
    if (!rows.length) return '';
    return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 16px 0;border-top:1px solid ${COLORS.rule};">${rows
      .map(([label, value, options = {}]) => `<tr><td style="padding:8px 12px 8px 0;border-bottom:1px solid ${COLORS.rule};color:${COLORS.muted};font-size:14px;width:38%;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:8px 0;border-bottom:1px solid ${COLORS.rule};color:${COLORS.ink};font-size:${options.mono ? '16px' : '14px'};vertical-align:top;word-break:break-word;${options.mono ? `font-family:${MONO};letter-spacing:0.04em;` : ''}">${linesHtml(value)}</td></tr>`)
      .join('')}</table>`;
  }
  if (block.list) {
    const items = block.list.filter(Boolean);
    if (!items.length) return '';
    const tag = block.ordered ? 'ol' : 'ul';
    return `<${tag} style="margin:0 0 16px 0;padding-left:22px;color:${COLORS.body};font-size:16px;line-height:1.6;">${items
      .map((item) => `<li style="margin:0 0 4px 0;">${inlineHtml(item)}</li>`)
      .join('')}</${tag}>`;
  }
  if (block.quote !== undefined) {
    const edge = block.tone === 'warn' ? COLORS.warn : COLORS.accent;
    return `<div style="margin:0 0 16px 0;padding:12px 16px;background:${COLORS.page};border-left:3px solid ${edge};color:${COLORS.ink};font-size:15px;line-height:1.6;">${linesHtml(block.quote)}</div>`;
  }
  if (block.small !== undefined) {
    return `<p style="margin:0 0 12px 0;color:${COLORS.muted};font-size:13px;line-height:1.5;">${inlineHtml(block.small)}</p>`;
  }
  if (block.links) {
    const items = block.links.filter((item) => item && item[0]);
    if (!items.length) return '';
    return `<ul style="margin:0 0 16px 0;padding-left:22px;color:${COLORS.body};font-size:15px;line-height:1.6;">${items
      .map(([label, url, note]) => `<li style="margin:0 0 4px 0;"><a href="${escapeHtml(safeUrl(url))}" style="color:${COLORS.accent};word-break:break-all;">${escapeHtml(label)}</a>${note ? ` <span style="color:${COLORS.muted};font-size:13px;">${escapeHtml(note)}</span>` : ''}</li>`)
      .join('')}</ul>`;
  }
  if (block.link !== undefined) {
    const url = safeUrl(block.link);
    return `<p style="margin:0 0 16px 0;color:${COLORS.muted};font-size:13px;line-height:1.5;">If the button does not work, copy this address into your browser:<br><a href="${escapeHtml(url)}" style="color:${COLORS.accent};word-break:break-all;">${escapeHtml(url)}</a></p>`;
  }
  throw new Error(`Unknown email block: ${JSON.stringify(Object.keys(block))}`);
}

function blockText(block) {
  if (block.p !== undefined) return inlineText(block.p);
  if (block.heading !== undefined) return String(block.heading).toUpperCase();
  if (block.facts) {
    return block.facts
      .filter(([, value]) => value !== null && value !== undefined && String(value) !== '')
      .map(([label, value]) => `${label}: ${value}`)
      .join('\n');
  }
  if (block.list) return block.list.filter(Boolean).map((item, i) => `${block.ordered ? `${i + 1}.` : '-'} ${inlineText(item)}`).join('\n');
  if (block.quote !== undefined) return String(block.quote).split(/\r?\n/).map((line) => `> ${line}`).join('\n');
  if (block.small !== undefined) return inlineText(block.small);
  if (block.links) {
    return block.links.filter((item) => item && item[0])
      .map(([label, url, note]) => `- ${label}${note ? ` (${note})` : ''}: ${safeUrl(url)}`).join('\n');
  }
  if (block.link !== undefined) return '';
  return '';
}

/**
 * @param {object} spec
 * @param {string} spec.title     the heading at the top of the email
 * @param {string} [spec.preheader] the line inbox lists show after the subject
 * @param {string} [spec.greeting]  e.g. "Hello Adaeze,"
 * @param {Array}  spec.blocks
 * @param {{label: string, url: string}} [spec.button]
 * @param {Array}  [spec.after]     blocks under the button
 * @param {string} [spec.footer]    an extra footer line (who gets this email and why)
 * @returns {{html: string, text: string}}
 */
function renderEmail({ title, preheader = '', greeting = '', blocks = [], button = null, after = [], footer = '' }) {
  const buttonHtml = button
    ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:8px 0 24px 0;"><tr><td style="background:${COLORS.accent};border-radius:6px;"><a href="${escapeHtml(safeUrl(button.url))}" style="display:inline-block;padding:12px 24px;color:${COLORS.card};font-size:16px;font-weight:bold;text-decoration:none;border-radius:6px;">${escapeHtml(button.label)}</a></td></tr></table>`
    : '';
  const footerLines = [footer, COMPANY_LINE].filter(Boolean);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.page};font-family:${FONT};">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${COLORS.page};">${escapeHtml(preheader)}</div>` : ''}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${COLORS.page};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background:${COLORS.card};border:1px solid ${COLORS.rule};border-top:3px solid ${COLORS.accent};border-radius:6px;">
<tr><td style="padding:20px 28px 0 28px;color:${COLORS.accent};font-size:14px;font-weight:bold;letter-spacing:0.02em;">NEM Insurance</td></tr>
<tr><td style="padding:12px 28px 8px 28px;">
<h1 style="margin:0 0 16px 0;color:${COLORS.ink};font-size:22px;line-height:1.3;font-weight:bold;">${escapeHtml(title)}</h1>
${greeting ? `<p style="${P_STYLE}">${escapeHtml(greeting)}</p>` : ''}
${blocks.filter(Boolean).map(blockHtml).join('\n')}
${buttonHtml}
${after.filter(Boolean).map(blockHtml).join('\n')}
</td></tr>
<tr><td style="padding:16px 28px 20px 28px;border-top:1px solid ${COLORS.rule};">
${footerLines.map((line) => `<p style="margin:0 0 4px 0;color:${COLORS.muted};font-size:12px;line-height:1.5;">${escapeHtml(line)}</p>`).join('')}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const textParts = [
    title,
    '',
    greeting,
    ...blocks.filter(Boolean).map(blockText),
    button ? `${button.label}: ${safeUrl(button.url)}` : '',
    ...after.filter(Boolean).map(blockText),
    '--',
    ...footerLines,
  ];
  const text = textParts
    .filter((part) => part !== null && part !== undefined)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { html, text };
}

/** Dates in emails are written out in Lagos time, e.g. "Saturday 14 March 2026, 10:49 WAT". */
function formatWatDate(value, { time = true } = {}) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date).replace(',', '');
  if (!time) return day;
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  return `${day}, ${clock} WAT`;
}

module.exports = { COLORS, COMPANY_LINE, escapeHtml, formatWatDate, renderEmail, safeUrl };
