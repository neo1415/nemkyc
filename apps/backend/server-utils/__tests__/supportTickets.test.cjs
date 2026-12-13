'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const tickets = require('../supportTickets.cjs');
const { loadApp } = require('./helpers/loadApp.cjs');

const GUEST = { category: 'technical', description: 'The motor claim form would not send.', email: ' Ada@Example.com ', name: 'Ada  Okafor', page: '/claims/motor' };

test('references are readable, start at NEM-T-1001 and count up', () => {
  assert.equal(tickets.nextNumber(undefined), 1001);
  assert.equal(tickets.nextNumber(null), 1001);
  assert.equal(tickets.nextNumber('1005'), 1001); // a damaged counter starts again rather than guessing
  assert.equal(tickets.nextNumber(1042), 1043);
  assert.equal(tickets.formatRef(1042), 'NEM-T-1042');
  assert.ok(tickets.isTicketRef('NEM-T-1042'));
  for (const bad of ['NEM-T-12', 'nem-t-1042', 'NEM-T-1042/../x', 'mine', '', null, 1042]) {
    assert.equal(tickets.isTicketRef(bad), false, String(bad));
  }
});

test('a guest report is cleaned and its email lower-cased', () => {
  const result = tickets.validateNewTicket(GUEST);
  assert.deepEqual(result, {
    ok: true,
    value: { category: 'technical', description: 'The motor claim form would not send.', email: 'ada@example.com', name: 'Ada Okafor', page: '/claims/motor' },
  });
});

test('a guest must say what went wrong and give an email we can reply to', () => {
  const result = tickets.validateNewTicket({ description: '  hi ', email: 'not-an-email' });
  assert.equal(result.ok, false);
  assert.deepEqual(Object.keys(result.errors).sort(), ['category', 'description', 'email']);
  for (const email of ['a@b', 'a b@c.com', 'a@b.com\nBcc: x@y.com', 'a@b.com, x@y.com', '<a@b.com>', `${'a'.repeat(250)}@b.com`]) {
    assert.equal(tickets.validateNewTicket({ ...GUEST, email }).ok, false, email);
  }
  assert.equal(tickets.validateNewTicket(null).ok, false);
  assert.equal(tickets.validateNewTicket({ ...GUEST, description: ['array'] }).ok, false);
});

test('a signed-in report uses the account email and name, whatever the request says', () => {
  const result = tickets.validateNewTicket(
    { ...GUEST, email: 'someone.else@example.com', name: 'Someone Else' },
    { uid: 'u1', email: 'Me@Example.com', name: 'Real Name' },
  );
  assert.equal(result.value.email, 'me@example.com');
  assert.equal(result.value.name, 'Real Name');
});

test('text is length-limited, and control characters and blank-line runs are removed', () => {
  assert.equal(tickets.validateNewTicket({ ...GUEST, description: 'x'.repeat(tickets.LIMITS.description + 1) }).ok, false);
  assert.equal(tickets.cleanText('a\r\nb\u0000\u0007\n\n\n\n\nc\t d ', 100), 'a\nb\n\nc\t d');
  const long = tickets.validateNewTicket({ ...GUEST, page: `/claims/${'x'.repeat(500)}`, name: 'n'.repeat(500) }).value;
  assert.equal(long.page.length, tickets.LIMITS.page);
  assert.equal(long.name.length, tickets.LIMITS.name);
  assert.equal(tickets.validateNewTicket({ ...GUEST, page: 'a\nb' }).value.page, 'a b');
});

test('a reply needs some text and has a length limit', () => {
  assert.deepEqual(tickets.validateReply({ text: '  Thanks, fixed.  ' }), { ok: true, value: { text: 'Thanks, fixed.' } });
  assert.equal(tickets.validateReply({ text: '   ' }).ok, false);
  assert.equal(tickets.validateReply({}).ok, false);
  assert.equal(tickets.validateReply({ text: 'x'.repeat(tickets.LIMITS.reply + 1) }).ok, false);
});

test('every ticket has one of the five categories, and old tickets read as Other', () => {
  assert.deepEqual([...tickets.CATEGORIES], ['technical', 'inquiry', 'submission', 'account', 'other']);
  assert.equal(tickets.CATEGORY_LABELS.account, 'Account / sign-in');
  for (const category of tickets.CATEGORIES) assert.equal(tickets.validateNewTicket({ ...GUEST, category }).ok, true, category);
  for (const bad of [undefined, '', 'Technical problem', 'billing', ['technical'], 'technical '.repeat(3)]) {
    const result = tickets.validateNewTicket({ ...GUEST, category: bad });
    assert.equal(result.ok, false, String(bad));
    assert.equal(result.errors.category, 'Choose what your message is about.');
  }
  assert.equal(tickets.categoryOf({}), 'other');
  assert.equal(tickets.categoryOf({ category: 'inquiry' }), 'inquiry');
  assert.equal(tickets.categoryOf({ category: 'nonsense' }), 'other');
});

test('staff can move a ticket to any other status, so the board can drop it in any column', () => {
  assert.deepEqual([...tickets.STATUSES], ['open', 'in_progress', 'waiting', 'resolved']);
  assert.equal(tickets.STATUS_LABELS.open, 'New');
  assert.equal(tickets.STATUS_LABELS.waiting, 'Waiting on customer');
  for (const from of tickets.STATUSES) {
    for (const to of tickets.STATUSES) assert.equal(tickets.canChangeStatus(from, to), from !== to, `${from} -> ${to}`);
  }
  assert.equal(tickets.canChangeStatus('open', 'deleted'), false);
  assert.equal(tickets.canChangeStatus(undefined, 'open'), false);
});

test('a reply may be only files, but never empty', () => {
  assert.deepEqual(tickets.validateReply({ text: '' }, { hasFiles: true }), { ok: true, value: { text: '' } });
  assert.equal(tickets.validateReply({ text: '  ' }).ok, false);
});

// ---------- attachments ----------

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const file = (buffer, originalname = 'screen.png', mimetype = 'image/png') => ({ buffer, originalname, mimetype, size: buffer.length });

test('screenshots and PDFs are accepted by what their bytes are, whatever the browser says', () => {
  const result = tickets.checkAttachments([
    file(PNG, 'Screen Shot 1.png'),
    file(JPEG, 'photo.jpeg', 'application/octet-stream'),
    file(PDF, 'statement.pdf', 'application/pdf'),
    file(WEBP, 'phone.webp', 'image/webp'),
    file(PNG, 'wrong-name.pdf', 'application/pdf'),
  ]);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.files.map((f) => [f.name, f.contentType]), [
    ['Screen-Shot-1.png', 'image/png'],
    ['photo.jpg', 'image/jpeg'],
    ['statement.pdf', 'application/pdf'],
    ['phone.webp', 'image/webp'],
    ['wrong-name.png', 'image/png'],
  ]);
});

test('anything else is refused, even when it is named and labelled as an image', () => {
  const html = Buffer.from('<html><script>alert(1)</script></html>');
  const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
  const docx = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  for (const [buffer, name] of [[html, 'shot.png'], [exe, 'shot.jpg'], [docx, 'letter.pdf'], [svg, 'logo.svg'], [Buffer.alloc(0), 'empty.png']]) {
    const result = tickets.checkAttachments([file(buffer, name)]);
    assert.equal(result.ok, false, name);
  }
  assert.match(tickets.checkAttachments([file(html, 'shot.png')]).error, /^shot\.png is not a screenshot or PDF/);
});

test('at most 5 files at a time, 10 MB each, 25 on a ticket', () => {
  assert.match(tickets.checkAttachments(Array.from({ length: 6 }, () => file(PNG))).error, /up to 5 files/);
  const big = Buffer.concat([PNG, Buffer.alloc(tickets.ATTACHMENTS.maxBytes)]);
  assert.match(tickets.checkAttachments([file(big, 'huge.png')]).error, /huge\.png is larger than 10 MB/);
  assert.equal(tickets.checkAttachments([file(PNG)], { already: 24 }).ok, true);
  assert.match(tickets.checkAttachments([file(PNG), file(PNG)], { already: 24 }).error, /up to 25 files/);
  assert.deepEqual(tickets.checkAttachments(undefined), { ok: true, files: [] });
});

test('file names are made safe for storage paths, headers and emails', () => {
  assert.equal(tickets.safeFileName('../../etc/passwd', 'application/pdf'), 'passwd.pdf');
  assert.equal(tickets.safeFileName('C:\\Users\\me\\Résumé "final".PDF', 'application/pdf'), 'Resume-final.pdf');
  assert.equal(tickets.safeFileName('<script>.png', 'image/png'), 'script.png');
  assert.equal(tickets.safeFileName('', 'image/jpeg'), 'file.jpg');
  assert.equal(tickets.safeFileName('.htaccess', 'image/png'), 'htaccess.png');
});

test('file links are signed, tied to one file of one ticket, and expire', () => {
  const secret = 'test-secret';
  const id = '0b8f3a52-1c1e-4d43-9a7e-2f1a5b6c7d8e';
  const now = Date.UTC(2026, 11, 13, 10);
  const token = tickets.signAttachmentToken({ ref: 'NEM-T-1042', id, expiresAt: now + 7 * 86400000 }, secret);
  assert.deepEqual(tickets.verifyAttachmentToken(token, secret, now), { ref: 'NEM-T-1042', id });
  assert.deepEqual(tickets.verifyAttachmentToken(token, secret, now + 7 * 86400000 - 1000), { ref: 'NEM-T-1042', id });
  assert.equal(tickets.verifyAttachmentToken(token, secret, now + 7 * 86400000 + 1000), null, 'expired');
  assert.equal(tickets.verifyAttachmentToken(token, 'other-secret', now), null, 'another secret');
  assert.equal(tickets.verifyAttachmentToken(token.replace('NEM-T-1042', 'NEM-T-1043'), secret, now), null, 'another ticket');
  assert.equal(tickets.verifyAttachmentToken(token.replace(id, id.replace('0b8f', '0b8e')), secret, now), null, 'another file');
  const [ref, fileId, , sig] = token.split('.');
  assert.equal(tickets.verifyAttachmentToken(`${ref}.${fileId}.9999999999.${sig}`, secret, now), null, 'a longer expiry');
  for (const bad of ['', null, 'x', `${token}x`, token.slice(0, -1), '../../etc']) assert.equal(tickets.verifyAttachmentToken(bad, secret, now), null, String(bad));
  assert.equal(tickets.verifyAttachmentToken(token, '', now), null);
  assert.equal(tickets.attachmentLinkUrl(token, 'https://nemforms.com/'), `https://nemforms.com/support/file/${token}`);
});

test('only super admins who are not disabled are emailed, once each', () => {
  const emails = tickets.pickSuperAdminEmails([
    { email: 'Boss@nem-insurance.com', role: 'super admin' },
    { email: 'boss@nem-insurance.com', role: 'Super-Admin' },
    { email: 'second@nem-insurance.com', role: 'superadmin' },
    { email: 'gone@nem-insurance.com', role: 'super admin', disabled: true },
    { email: 'admin@nem-insurance.com', role: 'admin' },
    { email: 'claims@nem-insurance.com', role: 'claims' },
    { email: 'customer@example.com', role: 'default' },
    { email: 'not an email', role: 'super admin' },
    { role: 'super admin' },
    null,
  ]);
  assert.deepEqual(emails, ['boss@nem-insurance.com', 'second@nem-insurance.com']);
  assert.deepEqual(tickets.pickSuperAdminEmails([]), []);
});

test('the summary is the first non-empty line, shortened', () => {
  assert.equal(tickets.summarise('\n\n  First line.  \nSecond line.'), 'First line.');
  const long = tickets.summarise('word '.repeat(60), 40);
  assert.equal(long.length <= 40, true);
  assert.ok(long.endsWith('…'));
});

const HOSTILE = {
  ref: 'NEM-T-1042',
  uid: null,
  email: 'ada@example.com',
  name: '<img src=x onerror=alert(1)>',
  page: '"><script>alert(2)</script>',
  description: 'Line one <b>bold</b> & "quotes"\nLine two <a href="https://evil.example">click</a>',
};

test('the staff email escapes everything the customer typed and links to the admin ticket page', () => {
  const mail = tickets.buildStaffEmail({ ticket: HOSTILE, frontendUrl: 'https://nemforms.com/' });
  assert.ok(!/<script|<img|<b>|<a href="https:\/\/evil/.test(mail.html), mail.html);
  assert.ok(mail.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(mail.html.includes('Line one &lt;b&gt;bold&lt;/b&gt; &amp; &quot;quotes&quot;<br>Line two'));
  assert.ok(mail.html.includes('href="https://nemforms.com/signin?redirect=%2Fadmin%2Fsupport%2FNEM-T-1042"'));
  assert.ok(mail.html.includes('Guest (not signed in)'));
  assert.ok(mail.html.includes('Open in staff panel'));
  assert.equal(mail.subject.includes('\n'), false);
  assert.ok(mail.subject.startsWith('[NEM-T-1042] Other: Line one'), mail.subject);
  assert.ok(mail.text.includes('https://nemforms.com/signin?redirect=%2Fadmin%2Fsupport%2FNEM-T-1042'));
});

test('the super admin email carries the whole issue, so nobody needs to sign in to understand it', () => {
  const longMessage = `${'The Submit button on step 4 does nothing. '.repeat(40)}\nLast line of the message.`;
  const ticket = {
    ref: 'NEM-T-1050', uid: 'u9', email: 'kemi@example.com', name: 'Kemi Bankole', category: 'submission',
    page: '/claims/burglary', description: longMessage, createdAt: new Date('2026-12-13T09:05:00Z'),
  };
  const files = [
    { name: 'step-4<x>.png', contentType: 'image/png', size: 245760, url: 'https://nemforms.com/support/file/NEM-T-1050.abc' },
    { name: 'receipt.pdf', contentType: 'application/pdf', size: 1572864, url: 'https://nemforms.com/support/file/NEM-T-1050.def' },
  ];
  const mail = tickets.buildStaffEmail({ ticket, files, frontendUrl: 'https://nemforms.com' });
  for (const piece of ['NEM-T-1050', 'Problem with a submission', 'Kemi Bankole', 'kemi@example.com', 'Signed in (has an account)', '/claims/burglary', 'Sunday 13 December 2026, 10:05 WAT']) {
    assert.ok(mail.html.includes(piece), piece);
    assert.ok(mail.text.includes(piece), `text: ${piece}`);
  }
  assert.ok(mail.text.includes('Last line of the message.'), 'the whole message, not a summary');
  assert.ok(mail.html.includes('Last line of the message.'));
  assert.ok(mail.html.includes('href="https://nemforms.com/support/file/NEM-T-1050.abc"'));
  assert.ok(mail.html.includes('step-4&lt;x&gt;.png'), 'file names are escaped');
  assert.ok(!mail.html.includes('step-4<x>'));
  assert.ok(mail.html.includes('image, 240 KB') && mail.html.includes('PDF, 1.5 MB'));
  assert.ok(mail.text.includes('- receipt.pdf (PDF, 1.5 MB): https://nemforms.com/support/file/NEM-T-1050.def'));
  assert.ok(mail.html.includes('stop working after 7 days'));
  assert.ok(mail.subject.startsWith('[NEM-T-1050] Problem with a submission: The Submit button'));

  const reply = tickets.buildStaffEmail({ ticket, kind: 'reply', text: 'Here is another screenshot.', files: files.slice(0, 1), frontendUrl: 'https://nemforms.com' });
  assert.ok(reply.html.includes('Customer replied on NEM-T-1050'));
  assert.ok(reply.html.includes('Here is another screenshot.'));
  assert.ok(reply.text.includes('Last line of the message.'), 'a reply email repeats the first report');
  assert.ok(reply.html.includes('Attached file<'));
  const filesOnly = tickets.buildStaffEmail({ ticket, kind: 'reply', text: '', files, frontendUrl: 'https://nemforms.com' });
  assert.ok(filesOnly.html.includes('No text, only files.'));
});

test('the customer email escapes the staff reply and tells guests and account holders how to answer', () => {
  const guest = tickets.buildCustomerEmail({ ticket: HOSTILE, kind: 'reply', text: 'Try <again> now', frontendUrl: 'https://nemforms.com' });
  assert.ok(guest.html.includes('Try &lt;again&gt; now'));
  assert.ok(!guest.html.includes('<again>'));
  assert.ok(guest.html.includes('send a new report and mention NEM-T-1042'));
  assert.ok(guest.html.includes('href="https://nemforms.com/support"'));
  assert.ok(guest.subject.includes('NEM-T-1042'));

  const account = tickets.buildCustomerEmail({ ticket: { ...HOSTILE, uid: 'u1' }, kind: 'resolved', frontendUrl: 'https://nemforms.com' });
  assert.ok(account.subject.startsWith('Resolved:'));
  assert.ok(account.html.includes('href="https://nemforms.com/signin?redirect=%2Fsupport%2Frequests%2FNEM-T-1042"'));
  assert.ok(account.html.includes('If it is not sorted, open the conversation and write a reply.'));
});

const STORED = {
  ref: 'NEM-T-1042', uid: 'u1', email: 'ada@example.com', name: 'Ada Okafor', page: '/claims/motor', status: 'in_progress',
  description: 'The form would not send.\nIt said "try again".',
  lastMessageFrom: 'staff',
  createdAt: new Date('2026-12-01T10:00:00Z'),
  updatedAt: { toDate: () => new Date('2026-12-02T09:00:00Z') },
  staffNotice: { recipients: ['boss@nem-insurance.com'] },
  messages: [
    { kind: 'staff', text: 'Which phone do you use?', authorUid: 's1', authorName: 'Ifeoma Chukwu', at: new Date('2026-12-02T09:00:00Z') },
    { kind: 'status', status: 'in_progress', authorUid: 's1', authorName: 'Ifeoma Chukwu', at: new Date('2026-12-02T09:00:01Z') },
  ],
};

test('a customer sees the conversation but not staff names, staff ids or who was emailed', () => {
  const view = tickets.toCustomerView(STORED);
  const json = JSON.stringify(view);
  assert.ok(!json.includes('Ifeoma'));
  assert.ok(!json.includes('s1'));
  assert.ok(!json.includes('boss@nem-insurance.com'));
  assert.equal(view.messages.length, 3);
  assert.deepEqual(view.messages[0], { kind: 'customer', author: 'Ada Okafor', text: STORED.description, at: '2026-12-01T10:00:00.000Z', attachments: [] });
  assert.equal(view.messages[1].author, tickets.SUPPORT_NAME);
  assert.equal(view.messages[2].status, 'in_progress');
  assert.equal(view.summary, 'The form would not send.');
  assert.equal(view.updatedAt, '2026-12-02T09:00:00.000Z');
});

test('files show with a link and a name, never their storage path; old tickets get a history from their conversation', () => {
  const withFiles = {
    ...STORED,
    category: 'technical',
    attachments: [
      { id: 'a1', name: 'shot.png', contentType: 'image/png', size: 10, path: 'support-attachments/a1/shot.png', from: 'customer', messageIndex: -1, at: new Date('2026-12-01T10:00:00Z') },
      { id: 'a2', name: 'fix.pdf', contentType: 'application/pdf', size: 20, path: 'support-attachments/a2/fix.pdf', from: 'staff', messageIndex: 0, at: new Date('2026-12-02T09:00:00Z') },
    ],
  };
  const sign = (a) => `token-${a.id}`;
  const staff = tickets.toStaffView(withFiles, { sign });
  const customer = tickets.toCustomerView(withFiles, { sign });
  for (const view of [staff, customer]) {
    assert.ok(!JSON.stringify(view).includes('support-attachments/'), 'no storage paths');
    assert.deepEqual(view.messages[0].attachments.map((a) => [a.name, a.token]), [['shot.png', 'token-a1']]);
    assert.deepEqual(view.messages[1].attachments.map((a) => [a.name, a.from]), [['fix.pdf', 'staff']]);
    assert.equal(view.category, 'technical');
  }
  assert.equal(staff.attachmentCount, 2);
  assert.equal(tickets.toStaffView(withFiles).messages[0].attachments[0].token, null);
  assert.ok(!('history' in customer), 'customers see the conversation, not the staff history');

  assert.deepEqual(staff.history.map((h) => [h.type, h.by, h.to || null]), [
    ['created', 'Ada Okafor', null],
    ['staff_reply', 'Ifeoma Chukwu', null],
    ['status', 'Ifeoma Chukwu', 'in_progress'],
  ]);
  const list = tickets.toStaffView(withFiles, { withMessages: false });
  assert.equal(list.description, withFiles.description, 'the list carries the text for searching');
  assert.ok(!('history' in list));
});

test('the history is kept on the ticket, newest last, with who and when', () => {
  const at = new Date('2026-12-03T08:00:00Z');
  const history = tickets.withHistory(STORED, { type: 'assigned', assigneeName: 'Tunde', byName: 'Ifeoma Chukwu', byRole: 'staff', at }, null);
  assert.equal(history.length, 4);
  assert.deepEqual(history[3], { type: 'assigned', assigneeName: 'Tunde', byName: 'Ifeoma Chukwu', byRole: 'staff', at });
  const stored = { ...STORED, history };
  assert.equal(tickets.historyOf(stored), history, 'a stored history is used as it is');
  const view = tickets.toStaffView(stored).history[3];
  assert.deepEqual(view, { type: 'assigned', at: '2026-12-03T08:00:00.000Z', by: 'Ifeoma Chukwu', byRole: 'staff', assignee: 'Tunde' });
  const capped = tickets.withHistory({ ...STORED, history: Array.from({ length: tickets.LIMITS.history }, () => ({ type: 'status' })) }, { type: 'staff_reply' });
  assert.equal(capped.length, tickets.LIMITS.history);
  assert.equal(capped.at(-1).type, 'staff_reply');
});

test('staff see who wrote, who the customer is and whose turn it is', () => {
  const view = tickets.toStaffView(STORED);
  assert.equal(view.email, 'ada@example.com');
  assert.equal(view.hasAccount, true);
  assert.equal(view.waitingOn, 'customer');
  assert.equal(view.messages[1].author, 'Ifeoma Chukwu');
  assert.equal(tickets.toStaffView({ ...STORED, lastMessageFrom: 'customer' }).waitingOn, 'staff');
  assert.equal(tickets.toStaffView({ ...STORED, status: 'resolved' }).waitingOn, null);
  assert.equal(tickets.toStaffView({ ...STORED, status: 'waiting', lastMessageFrom: 'customer' }).waitingOn, 'customer');
  assert.equal(tickets.toStaffView({ ...STORED, assignee: { uid: 's2', name: 'Tunde' } }).assignee.name, 'Tunde');
  assert.equal(tickets.toStaffView(STORED).assignee, null);
  assert.equal('messages' in tickets.toStaffView(STORED, { withMessages: false }), false);
});

test('ticket routes: reporting is public and rate limited; reading and replying need the right account', () => {
  const { find } = loadApp();
  const create = find('POST', '/api/public/support-tickets');
  assert.ok(create, 'POST /api/public/support-tickets is registered');
  assert.ok(create.names.includes('bearerOnlyAuth') && create.names.includes('requireHumanCheck'), create.names.join(', '));
  assert.ok(!create.names.includes('requireAuth'));

  for (const [method, route] of [['GET', '/api/support-tickets/mine'], ['GET', '/api/support-tickets/mine/:ref'], ['POST', '/api/support-tickets/mine/:ref/messages']]) {
    const found = find(method, route);
    assert.ok(found && found.names.includes('requireAuth'), `${method} ${route} requires sign-in`);
    assert.deepEqual(found.roles, [], `${method} ${route} is for any signed-in customer`);
  }
  const file = find('GET', '/api/public/support-attachments/:token');
  assert.ok(file, 'the signed file link route is registered');
  assert.ok(!file.names.includes('requireAuth'), 'a signed link works without signing in');
  for (const [method, route] of [
    ['GET', '/api/support-tickets'], ['GET', '/api/support-tickets/summary'], ['GET', '/api/support-tickets/staff-members'],
    ['GET', '/api/support-tickets/:ref'], ['POST', '/api/support-tickets/:ref/messages'], ['POST', '/api/support-tickets/:ref/status'],
    ['POST', '/api/support-tickets/:ref/assign'],
  ]) {
    const found = find(method, route);
    assert.ok(found && found.names.includes('requireAuth'), `${method} ${route} requires sign-in`);
    assert.deepEqual([...found.roles].sort(), ['admin', 'super admin'], `${method} ${route} is staff only`);
  }
});

test('browsers cannot read or write tickets directly (firestore.rules)', () => {
  const rules = fs.readFileSync(path.resolve(__dirname, '../../../../firestore.rules'), 'utf8');
  for (const name of ['support-tickets', 'support-ticket-counters']) {
    assert.match(rules, new RegExp(`match /${name}/\\{docId\\} \\{\\s*allow read, write: if false;\\s*\\}`));
  }
});

test('attached files can be read only by staff, and written by nobody but the server (storage.rules)', () => {
  const rules = fs.readFileSync(path.resolve(__dirname, '../../../../storage.rules'), 'utf8');
  const block = rules.match(/match \/support-attachments\/\{folder\}\/\{fileName\} \{([^}]*)\}/);
  assert.ok(block, 'support-attachments has its own match');
  assert.match(block[1], /allow read: if isAdminOrSuperAdmin\(\);/);
  assert.match(block[1], /allow create: if false;/);
  assert.match(block[1], /allow update: if false;/);
  assert.match(block[1], /allow delete: if false;/);
  assert.ok(rules.indexOf('match /support-attachments/') < rules.indexOf('// ========== Deny Everything Else'));
});
