'use strict';

/**
 * Support tickets: the parts with no I/O (validation, references, status rules, who is emailed,
 * what the emails say, what each audience may see). The routes are in src/routes/support.cjs.
 */
const { escapeHtml } = require('./emailTemplates.cjs');

const COLLECTION = 'support-tickets';
const STATUSES = Object.freeze(['open', 'in_progress', 'resolved']);
const STATUS_LABELS = Object.freeze({ open: 'Open', in_progress: 'In progress', resolved: 'Resolved' });
// open -> in progress -> resolved; a resolved ticket can only be reopened.
const NEXT_STATUSES = Object.freeze({
  open: ['in_progress', 'resolved'],
  in_progress: ['resolved', 'open'],
  resolved: ['open'],
});
const LIMITS = Object.freeze({ description: 4000, reply: 4000, page: 200, name: 120, email: 254, messages: 100 });
const MIN_DESCRIPTION = 10;
const FIRST_NUMBER = 1001;
const REF_PATTERN = /^NEM-T-\d{4,9}$/;
const EMAIL_PATTERN = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
// Every spelling of the role that userroles has held (see normalizeRole in middleware/auth.cjs).
const SUPER_ADMIN_ROLE_VARIANTS = Object.freeze([
  'super admin', 'super-admin', 'super_admin', 'superadmin', 'Super Admin', 'superAdmin', 'SuperAdmin',
]);
const SUPPORT_NAME = 'NEM Insurance support';

const formatRef = (number) => `NEM-T-${number}`;
const isTicketRef = (value) => typeof value === 'string' && REF_PATTERN.test(value);
/** The number after `last` (the counter document's value, or nothing for the first ticket). */
const nextNumber = (last) => (Number.isInteger(last) && last >= FIRST_NUMBER ? last + 1 : FIRST_NUMBER);

/** Plain text only: no control characters, Unix newlines, no runs of blank lines, at most `max` long. */
function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

const cleanLine = (value, max) => cleanText(value, max).replace(/\s+/g, ' ');

const normaliseEmail = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');
const isEmail = (value) => value.length <= LIMITS.email && EMAIL_PATTERN.test(value);

/**
 * Checks a new report. A signed-in person's email and name come from their account, never from
 * the request, so a ticket cannot be filed in someone else's name.
 * Returns { ok: true, value } or { ok: false, errors: { field: message } }.
 */
function validateNewTicket(body, user = null) {
  const input = body && typeof body === 'object' ? body : {};
  const errors = {};

  if (typeof input.description === 'string' && input.description.length > LIMITS.description) {
    errors.description = `Please keep this under ${LIMITS.description} characters.`;
  }
  const description = cleanText(input.description, LIMITS.description);
  if (!errors.description && description.length < MIN_DESCRIPTION) {
    errors.description = 'Tell us what went wrong, in a sentence or two.';
  }

  const email = normaliseEmail(user ? user.email : input.email);
  if (!isEmail(email)) errors.email = 'Enter an email address we can reply to.';

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      description,
      email,
      page: cleanLine(input.page, LIMITS.page),
      name: cleanLine(user ? user.name : input.name, LIMITS.name),
    },
  };
}

function validateReply(body) {
  const raw = body && typeof body === 'object' ? body.text : '';
  if (typeof raw === 'string' && raw.length > LIMITS.reply) {
    return { ok: false, error: `Please keep this under ${LIMITS.reply} characters.` };
  }
  const text = cleanText(raw, LIMITS.reply);
  return text ? { ok: true, value: { text } } : { ok: false, error: 'Write a message first.' };
}

const canChangeStatus = (from, to) => (NEXT_STATUSES[from] || []).includes(to);

/** Email addresses of the accounts that are super admins and not disabled; lower case, no repeats. */
function pickSuperAdminEmails(accounts = []) {
  const wanted = new Set(SUPER_ADMIN_ROLE_VARIANTS.map((role) => role.toLowerCase()));
  const emails = accounts
    .filter((account) => account && account.disabled !== true && wanted.has(String(account.role || '').trim().toLowerCase()))
    .map((account) => normaliseEmail(account.email))
    .filter(isEmail);
  return [...new Set(emails)];
}

/** First line of the problem, for the one-line list and email subjects. */
function summarise(description, max = 120) {
  const firstLine = String(description || '').split('\n').find((line) => line.trim()) || '';
  const line = firstLine.trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

const toIso = (value) => {
  if (!value) return null;
  const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/** The conversation: the report itself first, then replies and status changes in order. */
function conversation(ticket, { forCustomer }) {
  const first = { kind: 'customer', author: ticket.name || ticket.email, text: ticket.description, at: toIso(ticket.createdAt) };
  const rest = (ticket.messages || []).map((message) => ({
    kind: message.kind,
    // Customers see "NEM Insurance support", not which member of staff wrote.
    author: message.kind === 'customer' ? (ticket.name || ticket.email) : forCustomer ? SUPPORT_NAME : message.authorName || SUPPORT_NAME,
    text: message.text || '',
    ...(message.kind === 'status' ? { status: message.status } : {}),
    at: toIso(message.at),
  }));
  return [first, ...rest];
}

function baseView(ticket) {
  return {
    ref: ticket.ref,
    status: ticket.status,
    summary: summarise(ticket.description),
    page: ticket.page || '',
    createdAt: toIso(ticket.createdAt),
    updatedAt: toIso(ticket.updatedAt),
  };
}

/** What a customer may see of their own ticket. */
const toCustomerView = (ticket) => ({ ...baseView(ticket), messages: conversation(ticket, { forCustomer: true }) });

/** What staff see. `withMessages` is false for the list, which shows one line per ticket. */
function toStaffView(ticket, { withMessages = true } = {}) {
  return {
    ...baseView(ticket),
    email: ticket.email,
    name: ticket.name || '',
    hasAccount: Boolean(ticket.uid),
    waitingOn: ticket.status === 'resolved' ? null : ticket.lastMessageFrom === 'staff' ? 'customer' : 'staff',
    ...(withMessages ? { messages: conversation(ticket, { forCustomer: false }) } : {}),
  };
}

// ---------- emails ----------

const baseUrl = (frontendUrl) => String(frontendUrl || 'https://nemforms.com').replace(/\/+$/, '');
// Through the sign-in page, like the other staff emails: it sends a signed-in person straight on
// and anyone else to the page after they sign in.
const viaSignIn = (path, frontendUrl) => `${baseUrl(frontendUrl)}/signin?redirect=${encodeURIComponent(path)}`;
const adminTicketUrl = (ref, frontendUrl) => viaSignIn(`/admin/support/${ref}`, frontendUrl);
const customerTicketUrl = (ref, frontendUrl) => viaSignIn(`/support/requests/${ref}`, frontendUrl);
const reportUrl = (frontendUrl) => `${baseUrl(frontendUrl)}/support`;

/** Escaped text with line breaks kept. */
const htmlLines = (text) => escapeHtml(text).replace(/\n/g, '<br>');

/** Same look as the templates in emailTemplates.cjs: burgundy heading, one button, plain footer. */
function layout({ heading, bodyHtml, button }) {
  const buttonHtml = button
    ? `<div style="text-align: center; margin: 30px 0;">
        <a href="${escapeHtml(button.url)}" style="display: inline-block; background-color: #800020; color: #ffffff; padding: 14px 32px; text-decoration: none; border-radius: 5px; font-size: 16px; font-weight: bold;">${escapeHtml(button.label)}</a>
      </div>`
    : '';
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(heading)}</title>
</head>
<body style="margin: 0; padding: 0; font-family: Arial, sans-serif; background-color: #f4f4f4;">
  <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff;">
    <div style="background-color: #800020; padding: 24px 20px; text-align: center;">
      <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: bold;">${escapeHtml(heading)}</h1>
    </div>
    <div style="padding: 32px 30px; color: #333333; font-size: 16px; line-height: 1.6;">
      ${bodyHtml}
      ${buttonHtml}
    </div>
    <div style="background-color: #f8f8f8; padding: 20px 30px; text-align: center; border-top: 1px solid #e0e0e0;">
      <p style="color: #999999; font-size: 12px; margin: 0;">NEM Insurance Plc &middot; 199 Ikorodu Road, Obanikoro, Lagos</p>
    </div>
  </div>
</body>
</html>`.trim();
}

const quote = (text) => `<div style="background-color: #f5f5f5; border-left: 4px solid #800020; padding: 14px 16px; margin: 16px 0;">${htmlLines(text)}</div>`;

/** To each super admin: a new ticket, or a customer's follow-up on one. */
function buildStaffEmail({ ticket, kind = 'new', text = ticket.description, frontendUrl }) {
  const who = ticket.name ? `${ticket.name} (${ticket.email})` : ticket.email;
  const heading = kind === 'new' ? `New support ticket ${ticket.ref}` : `Customer replied on ${ticket.ref}`;
  const url = adminTicketUrl(ticket.ref, frontendUrl);
  const page = ticket.page ? `<p style="margin: 0 0 8px 0;"><strong>Page:</strong> ${escapeHtml(ticket.page)}</p>` : '';
  return {
    subject: `[${ticket.ref}] ${summarise(text, 80)}`,
    html: layout({
      heading,
      bodyHtml: `<p style="margin: 0 0 8px 0;"><strong>From:</strong> ${escapeHtml(who)}${ticket.uid ? '' : ' (no account)'}</p>
      ${page}
      ${quote(text)}`,
      button: { label: 'Open the ticket', url },
    }),
    text: [heading, `From: ${who}`, ticket.page ? `Page: ${ticket.page}` : null, '', text, '', `Open the ticket: ${url}`]
      .filter((line) => line !== null).join('\n'),
  };
}

/** To the customer: staff replied, or marked the ticket resolved. */
function buildCustomerEmail({ ticket, kind, text = '', frontendUrl }) {
  const resolved = kind === 'resolved';
  const heading = resolved ? `Your support request ${ticket.ref} is resolved` : `We replied to your support request ${ticket.ref}`;
  // Only an account holder can open the ticket page; a guest answers with a new report.
  const next = ticket.uid
    ? { label: 'See the conversation', url: customerTicketUrl(ticket.ref, frontendUrl), how: 'open the conversation and write a reply' }
    : { label: 'Report a problem', url: reportUrl(frontendUrl), how: `send a new report and mention ${ticket.ref}` };
  const intro = resolved
    ? 'We have marked your support request as resolved.'
    : 'A member of the NEM Insurance support team wrote:';
  const again = resolved ? `If it is not sorted, ${next.how}.` : `To answer, ${next.how}.`;
  return {
    subject: resolved ? `Resolved: your NEM Forms support request ${ticket.ref}` : `Reply to your NEM Forms support request ${ticket.ref}`,
    html: layout({
      heading,
      bodyHtml: `<p style="margin: 0 0 8px 0;">${escapeHtml(intro)}</p>
      ${text ? quote(text) : ''}
      <p style="margin: 16px 0 0 0;"><strong>You told us:</strong> ${escapeHtml(summarise(ticket.description))}</p>
      <p style="margin: 16px 0 0 0;">${escapeHtml(again)}</p>`,
      button: { label: next.label, url: next.url },
    }),
    text: [heading, '', intro, text || null, '', `You told us: ${summarise(ticket.description)}`, '', again, `${next.label}: ${next.url}`]
      .filter((line) => line !== null).join('\n'),
  };
}

module.exports = {
  COLLECTION,
  FIRST_NUMBER,
  LIMITS,
  NEXT_STATUSES,
  STATUSES,
  STATUS_LABELS,
  SUPER_ADMIN_ROLE_VARIANTS,
  SUPPORT_NAME,
  adminTicketUrl,
  buildCustomerEmail,
  buildStaffEmail,
  canChangeStatus,
  cleanText,
  formatRef,
  isTicketRef,
  nextNumber,
  normaliseEmail,
  pickSuperAdminEmails,
  summarise,
  toCustomerView,
  toStaffView,
  validateNewTicket,
  validateReply,
};
