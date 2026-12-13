'use strict';

/**
 * Support tickets: the parts with no I/O (validation, references, status rules, who is emailed,
 * what the emails say, what each audience may see). The routes are in src/routes/support.cjs.
 */
const crypto = require('node:crypto');
const { renderEmail, formatWatDate } = require('./emailLayout.cjs');
const { detectFileType } = require('./fileSignature.cjs');

const COLLECTION = 'support-tickets';
// 'open' is shown to staff as "New". 'waiting' (waiting on the customer) came with the board; old
// tickets only hold the first three, so they read as before.
const STATUSES = Object.freeze(['open', 'in_progress', 'waiting', 'resolved']);
const STATUS_LABELS = Object.freeze({ open: 'New', in_progress: 'In progress', waiting: 'Waiting on customer', resolved: 'Resolved' });
const CATEGORIES = Object.freeze(['technical', 'inquiry', 'submission', 'account', 'other']);
const CATEGORY_LABELS = Object.freeze({
  technical: 'Technical problem',
  inquiry: 'Inquiry',
  submission: 'Problem with a submission',
  account: 'Account / sign-in',
  other: 'Other',
});
const LIMITS = Object.freeze({ description: 4000, reply: 4000, page: 200, name: 120, email: 254, messages: 100, history: 400 });

// Files people attach: screenshots and PDFs, checked by their first bytes, not by what the browser says.
const ATTACHMENT_ROOT = 'support-attachments';
const ATTACHMENTS = Object.freeze({
  perMessage: 5,
  perTicket: 25,
  maxBytes: 10 * 1024 * 1024,
  types: Object.freeze(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf']),
});
const ATTACHMENT_LIMIT_TEXT = 'Attach up to 5 screenshots or PDFs (JPG, PNG, GIF, WebP or PDF), 10 MB each';
// Links in emails stay valid for 7 days; links on the staff and customer pages for an hour.
const EMAIL_LINK_SECONDS = 7 * 24 * 60 * 60;
const PAGE_LINK_SECONDS = 60 * 60;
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

const isCategory = (value) => CATEGORIES.includes(value);
/** Tickets from before categories existed read as "Other". */
const categoryOf = (ticket) => (isCategory(ticket && ticket.category) ? ticket.category : 'other');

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

  const category = typeof input.category === 'string' ? input.category.trim() : '';
  if (!isCategory(category)) errors.category = 'Choose what your message is about.';

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      category,
      description,
      email,
      page: cleanLine(input.page, LIMITS.page),
      name: cleanLine(user ? user.name : input.name, LIMITS.name),
    },
  };
}

/** A reply needs text, unless files come with it (`hasFiles`): a screenshot alone is a fine answer. */
function validateReply(body, { hasFiles = false } = {}) {
  const raw = body && typeof body === 'object' ? body.text : '';
  if (typeof raw === 'string' && raw.length > LIMITS.reply) {
    return { ok: false, error: `Please keep this under ${LIMITS.reply} characters.` };
  }
  const text = cleanText(raw, LIMITS.reply);
  return text || hasFiles ? { ok: true, value: { text } } : { ok: false, error: 'Write a message first.' };
}

/** Staff may move a ticket to any other status (the board lets them drag it anywhere). */
const canChangeStatus = (from, to) => STATUSES.includes(from) && STATUSES.includes(to) && from !== to;

// ---------- attachments ----------

// WebP is not one of the form upload types, so its signature lives here: "RIFF" .... "WEBP".
const isWebp = (buffer) => buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';

/** The type the file's bytes show when it is one we accept, otherwise null. */
function attachmentType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (isWebp(buffer)) return 'image/webp';
  const detected = detectFileType(buffer);
  return ATTACHMENTS.types.includes(detected) ? detected : null;
}

const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/** A file name that is safe in a storage path, a header and an email: letters, digits, dot, dash. */
function safeFileName(name, contentType) {
  const base = String(name || '').split(/[\\/]/).pop()
    .normalize('NFKD')
    .replace(/[^\w.\- ]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 80);
  const ext = EXTENSIONS[contentType] || 'bin';
  const stem = base.replace(/\.[^.]*$/, '') || 'file';
  return `${stem}.${ext}`;
}

/**
 * Checks the files sent with a report or reply (multer memory files). `already` is how many the
 * ticket holds. Returns { ok: true, files: [{ name, contentType, size, buffer }] } or { ok: false, error }.
 */
function checkAttachments(files = [], { already = 0 } = {}) {
  const list = Array.isArray(files) ? files : [];
  if (list.length > ATTACHMENTS.perMessage) return { ok: false, error: `Attach up to ${ATTACHMENTS.perMessage} files at a time.` };
  if (already + list.length > ATTACHMENTS.perTicket) {
    return { ok: false, error: `A ticket can hold up to ${ATTACHMENTS.perTicket} files. Describe the rest in words, or send a new report.` };
  }
  const checked = [];
  for (const file of list) {
    const label = cleanLine(file && file.originalname, 80) || 'A file';
    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) return { ok: false, error: `${label} is empty.` };
    if (file.buffer.length > ATTACHMENTS.maxBytes) return { ok: false, error: `${label} is larger than 10 MB.` };
    const contentType = attachmentType(file.buffer);
    if (!contentType) return { ok: false, error: `${label} is not a screenshot or PDF we can accept. ${ATTACHMENT_LIMIT_TEXT}.` };
    checked.push({ name: safeFileName(file.originalname, contentType), contentType, size: file.buffer.length, buffer: file.buffer });
  }
  return { ok: true, files: checked };
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------- signed links to attachments ----------
// A link carries the ticket, the file and an expiry, signed with a server secret, so a super admin
// can open a screenshot from the email without signing in, and nobody can guess another file's link.

const TOKEN_PATTERN = /^(NEM-T-\d{4,9})\.([0-9a-f-]{36})\.(\d{10})\.([A-Za-z0-9_-]{43})$/;

const signature = (payload, secret) => crypto.createHmac('sha256', `support-attachment-link:${secret}`).update(payload).digest('base64url');

function signAttachmentToken({ ref, id, expiresAt }, secret) {
  const payload = `${ref}.${id}.${Math.floor(expiresAt / 1000)}`;
  return `${payload}.${signature(payload, secret)}`;
}

/** { ref, id } when the token is ours and not expired, otherwise null. */
function verifyAttachmentToken(token, secret, now = Date.now()) {
  const match = TOKEN_PATTERN.exec(String(token || ''));
  if (!match || !secret) return null;
  const [, ref, id, exp, sig] = match;
  const expected = signature(`${ref}.${id}.${exp}`, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (Number(exp) * 1000 < now) return null;
  return { ref, id };
}

// ---------- history ----------

/**
 * The ticket's history: who did what and when. Tickets from before the history existed get one
 * made from their conversation, so they read the same way.
 */
function historyOf(ticket) {
  if (Array.isArray(ticket.history)) return ticket.history;
  const customer = ticket.name || ticket.email || 'Customer';
  const derived = [{ type: 'created', at: ticket.createdAt || null, byName: customer, byRole: ticket.uid ? 'customer' : 'guest' }];
  for (const message of ticket.messages || []) {
    if (message.kind === 'status') derived.push({ type: 'status', to: message.status, at: message.at || null, byName: message.authorName || 'Staff', byUid: message.authorUid || null, byRole: 'staff' });
    else if (message.kind === 'staff') derived.push({ type: 'staff_reply', at: message.at || null, byName: message.authorName || 'Staff', byUid: message.authorUid || null, byRole: 'staff' });
    else if (message.kind === 'customer') derived.push({ type: 'customer_reply', at: message.at || null, byName: customer, byRole: ticket.uid ? 'customer' : 'guest' });
  }
  return derived;
}

/** The history with `entries` added at the end, keeping at most LIMITS.history entries. */
const withHistory = (ticket, ...entries) => [...historyOf(ticket), ...entries.filter(Boolean)].slice(-LIMITS.history);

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

/**
 * A file as a page shows it. `sign(attachment)` gives the link token; without it there is no link.
 * The storage path never leaves the server.
 */
const attachmentView = (attachment, sign) => ({
  id: attachment.id,
  name: attachment.name,
  contentType: attachment.contentType,
  size: attachment.size,
  from: attachment.from === 'staff' ? 'staff' : 'customer',
  at: toIso(attachment.at),
  token: sign ? sign(attachment) : null,
});

/** The conversation: the report itself first, then replies and status changes in order. */
function conversation(ticket, { forCustomer, sign }) {
  const files = ticket.attachments || [];
  const filesOf = (index) => files.filter((f) => (f.messageIndex ?? -1) === index).map((f) => attachmentView(f, sign));
  const first = { kind: 'customer', author: ticket.name || ticket.email, text: ticket.description, at: toIso(ticket.createdAt), attachments: filesOf(-1) };
  const rest = (ticket.messages || []).map((message, index) => ({
    kind: message.kind,
    // Customers see "NEM Insurance support", not which member of staff wrote.
    author: message.kind === 'customer' ? (ticket.name || ticket.email) : forCustomer ? SUPPORT_NAME : message.authorName || SUPPORT_NAME,
    text: message.text || '',
    ...(message.kind === 'status' ? { status: message.status } : {}),
    at: toIso(message.at),
    attachments: filesOf(index),
  }));
  return [first, ...rest];
}

function baseView(ticket) {
  return {
    ref: ticket.ref,
    status: STATUSES.includes(ticket.status) ? ticket.status : 'open',
    category: categoryOf(ticket),
    summary: summarise(ticket.description),
    page: ticket.page || '',
    createdAt: toIso(ticket.createdAt),
    updatedAt: toIso(ticket.updatedAt),
  };
}

/** What a customer may see of their own ticket. */
const toCustomerView = (ticket, { sign = null } = {}) => ({ ...baseView(ticket), messages: conversation(ticket, { forCustomer: true, sign }) });

const historyView = (entry) => ({
  type: entry.type,
  at: toIso(entry.at),
  by: entry.byName || (entry.byRole === 'system' ? 'NEM Forms' : 'Someone'),
  byRole: entry.byRole || 'staff',
  ...(entry.from ? { from: entry.from } : {}),
  ...(entry.to ? { to: entry.to } : {}),
  ...(entry.type === 'assigned' ? { assignee: entry.assigneeName || null } : {}),
  ...(entry.files ? { files: entry.files } : {}),
});

/**
 * What staff see. The list (`withMessages: false`) has one line per ticket plus the full text for
 * searching; the ticket page adds the conversation, the files and the history.
 */
function toStaffView(ticket, { withMessages = true, sign = null } = {}) {
  const status = STATUSES.includes(ticket.status) ? ticket.status : 'open';
  return {
    ...baseView(ticket),
    email: ticket.email,
    name: ticket.name || '',
    hasAccount: Boolean(ticket.uid),
    waitingOn: status === 'resolved' ? null : status === 'waiting' || ticket.lastMessageFrom === 'staff' ? 'customer' : 'staff',
    assignee: ticket.assignee && ticket.assignee.uid ? { uid: ticket.assignee.uid, name: ticket.assignee.name || 'Staff' } : null,
    attachmentCount: (ticket.attachments || []).length,
    ...(withMessages
      ? {
        messages: conversation(ticket, { forCustomer: false, sign }),
        history: historyOf(ticket).map(historyView),
      }
      : { description: ticket.description || '' }),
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

const attachmentLinkUrl = (token, frontendUrl) => `${baseUrl(frontendUrl)}/support/file/${token}`;

/**
 * To each super admin: a new ticket, or a customer's follow-up on one. It carries the whole issue,
 * so nobody needs to sign in to understand it. `files` are the attachments to list, each with a
 * signed `url` that works without signing in (see signAttachmentToken).
 */
function buildStaffEmail({ ticket, kind = 'new', text = ticket.description, files = [], frontendUrl }) {
  const isNew = kind === 'new';
  const heading = isNew ? `New support ticket ${ticket.ref}` : `Customer replied on ${ticket.ref}`;
  const sentAt = ticket.createdAt ? formatWatDate(toIso(ticket.createdAt)) : '';
  const linkBlock = files.length
    ? [
      { heading: files.length === 1 ? 'Attached file' : `Attached files (${files.length})` },
      { links: files.map((file) => [file.name, file.url, `${file.contentType === 'application/pdf' ? 'PDF' : 'image'}, ${formatBytes(file.size)}`]) },
      { small: 'These links open the files without signing in and stop working after 7 days. Open the ticket to see them later.' },
    ]
    : [];
  const mail = renderEmail({
    title: heading,
    preheader: summarise(text, 90),
    blocks: [
      {
        facts: [
          ['Reference', ticket.ref, { mono: true }],
          ['Category', CATEGORY_LABELS[categoryOf(ticket)]],
          ['Name', ticket.name || 'Not given'],
          ['Email', ticket.email],
          ['Account', ticket.uid ? 'Signed in (has an account)' : 'Guest (not signed in)'],
          ['Page or form', ticket.page || 'Not given'],
          ['Sent', sentAt],
        ],
      },
      { heading: isNew ? 'Their message' : 'Their reply' },
      text ? { quote: text } : { small: 'No text, only files.' },
      ...(isNew ? [] : [{ heading: 'Their first report' }, { quote: ticket.description }]),
      ...linkBlock,
    ],
    button: { label: 'Open in staff panel', url: adminTicketUrl(ticket.ref, frontendUrl) },
    after: [{ link: adminTicketUrl(ticket.ref, frontendUrl) }],
    footer: 'Sent to super admins. Staff alert, not shown to customers.',
  });
  const subjectText = summarise(text || ticket.description, 70);
  return { subject: `[${ticket.ref}] ${CATEGORY_LABELS[categoryOf(ticket)]}: ${subjectText}`, ...mail };
}

/** To the customer: staff replied, or marked the ticket resolved. */
function buildCustomerEmail({ ticket, kind, text = '', files = [], frontendUrl }) {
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
      files.length ? { links: files.map((file) => [file.name, file.url, formatBytes(file.size)]) } : null,
      files.length ? { small: 'The file links stop working after 7 days.' } : null,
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
  ATTACHMENTS,
  ATTACHMENT_LIMIT_TEXT,
  ATTACHMENT_ROOT,
  CATEGORIES,
  CATEGORY_LABELS,
  COLLECTION,
  EMAIL_LINK_SECONDS,
  FIRST_NUMBER,
  LIMITS,
  PAGE_LINK_SECONDS,
  STATUSES,
  STATUS_LABELS,
  SUPER_ADMIN_ROLE_VARIANTS,
  SUPPORT_NAME,
  adminTicketUrl,
  attachmentLinkUrl,
  attachmentType,
  buildCustomerEmail,
  categoryOf,
  checkAttachments,
  formatBytes,
  historyOf,
  safeFileName,
  signAttachmentToken,
  verifyAttachmentToken,
  withHistory,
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
