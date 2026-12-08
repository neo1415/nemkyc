'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const tickets = require('../supportTickets.cjs');
const { loadApp } = require('./helpers/loadApp.cjs');

const GUEST = { description: 'The motor claim form would not send.', email: ' Ada@Example.com ', name: 'Ada  Okafor', page: '/claims/motor' };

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
    value: { description: 'The motor claim form would not send.', email: 'ada@example.com', name: 'Ada Okafor', page: '/claims/motor' },
  });
});

test('a guest must say what went wrong and give an email we can reply to', () => {
  const result = tickets.validateNewTicket({ description: '  hi ', email: 'not-an-email' });
  assert.equal(result.ok, false);
  assert.deepEqual(Object.keys(result.errors).sort(), ['description', 'email']);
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

test('status moves open -> in progress -> resolved, and a resolved ticket can only be reopened', () => {
  const allowed = [['open', 'in_progress'], ['open', 'resolved'], ['in_progress', 'resolved'], ['in_progress', 'open'], ['resolved', 'open']];
  for (const from of tickets.STATUSES) {
    for (const to of tickets.STATUSES) {
      const expected = allowed.some(([a, b]) => a === from && b === to);
      assert.equal(tickets.canChangeStatus(from, to), expected, `${from} -> ${to}`);
    }
  }
  assert.equal(tickets.canChangeStatus('open', 'deleted'), false);
  assert.equal(tickets.canChangeStatus(undefined, 'open'), false);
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
  assert.ok(mail.html.includes('(no account)'));
  assert.equal(mail.subject.includes('\n'), false);
  assert.ok(mail.subject.startsWith('[NEM-T-1042] Line one'));
  assert.ok(mail.text.includes('https://nemforms.com/signin?redirect=%2Fadmin%2Fsupport%2FNEM-T-1042'));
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
  assert.deepEqual(view.messages[0], { kind: 'customer', author: 'Ada Okafor', text: STORED.description, at: '2026-12-01T10:00:00.000Z' });
  assert.equal(view.messages[1].author, tickets.SUPPORT_NAME);
  assert.equal(view.messages[2].status, 'in_progress');
  assert.equal(view.summary, 'The form would not send.');
  assert.equal(view.updatedAt, '2026-12-02T09:00:00.000Z');
});

test('staff see who wrote, who the customer is and whose turn it is', () => {
  const view = tickets.toStaffView(STORED);
  assert.equal(view.email, 'ada@example.com');
  assert.equal(view.hasAccount, true);
  assert.equal(view.waitingOn, 'customer');
  assert.equal(view.messages[1].author, 'Ifeoma Chukwu');
  assert.equal(tickets.toStaffView({ ...STORED, lastMessageFrom: 'customer' }).waitingOn, 'staff');
  assert.equal(tickets.toStaffView({ ...STORED, status: 'resolved' }).waitingOn, null);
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
  for (const [method, route] of [['GET', '/api/support-tickets'], ['GET', '/api/support-tickets/:ref'], ['POST', '/api/support-tickets/:ref/messages'], ['POST', '/api/support-tickets/:ref/status']]) {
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
