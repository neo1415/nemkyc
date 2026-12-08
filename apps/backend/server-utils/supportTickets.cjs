'use strict';

/**
 * Support tickets: the parts with no I/O (validation, references, status rules, who is emailed,
 * what the emails say, what each audience may see). The routes are in src/routes/support.cjs.
 */
const { renderEmail } = require('./emailLayout.cjs');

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

/** To each super admin: a new ticket, or a customer's follow-up on one. */
function buildStaffEmail({ ticket, kind = 'new', text = ticket.description, frontendUrl }) {
  const who = ticket.name ? `${ticket.name} (${ticket.email})` : ticket.email;
  const heading = kind === 'new' ? `New support ticket ${ticket.ref}` : `Customer replied on ${ticket.ref}`;
  const mail = renderEmail({
    title: heading,
    preheader: summarise(text, 90),
    blocks: [
      { facts: [['From', `${who}${ticket.uid ? '' : ' (no account)'}`], ['Page', ticket.page || '']] },
      { quote: text },
    ],
    button: { label: 'Open the ticket', url: adminTicketUrl(ticket.ref, frontendUrl) },
    footer: 'Sent to super admins. Staff alert, not shown to customers.',
  });
  return { subject: `[${ticket.ref}] ${summarise(text, 80)}`, ...mail };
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
  const mail = renderEmail({
    title: heading,
    preheader: resolved ? 'Tell us if it is not sorted' : summarise(text, 90),
    blocks: [
      { p: intro },
      text ? { quote: text } : null,
      { p: [{ b: 'You told us: ' }, summarise(ticket.description)] },
      { p: again },
    ],
    button: { label: next.label, url: next.url },
  });
  return {
    subject: resolved ? `Resolved: your NEM Forms support request ${ticket.ref}` : `Reply to your NEM Forms support request ${ticket.ref}`,
    ...mail,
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
