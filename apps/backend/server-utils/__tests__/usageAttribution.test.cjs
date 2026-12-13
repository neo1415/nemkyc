'use strict';

// Who a paid call is credited to, and how the screens name them (server-utils/usageAttribution.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../usageAttribution.cjs');
const usage = require('../usageMetrics.cjs');
const scan = require('../auditLogScan.cjs');
const { createGuestProtection } = require('../../src/middleware/guestProtection.cjs');

test('callerFields: a signed-in user, or a guest with their session and what they typed', () => {
  const signedIn = a.callerFields({ user: { uid: 'u1', email: 'U1@Example.com', name: 'User One' } });
  assert.deepEqual([signedIn.actorUid, signedIn.actorEmail, signedIn.actorName, signedIn.actorType], ['u1', 'u1@example.com', 'User One', 'user']);

  const subject = a.subjectFromBody({ match: { firstName: ' Ada ', lastName: 'Obi', companyName: 'Obi Ltd' }, contact: { email: 'ADA@example.com' } });
  assert.deepEqual(subject, { subjectName: 'Ada Obi', subjectEmail: 'ada@example.com', subjectCompany: 'Obi Ltd' });
  const guest = a.callerFields({}, { guestSessionId: 'abc123', subject });
  assert.deepEqual([guest.actorUid, guest.actorType, guest.guestSessionId, guest.subjectName], [null, 'guest', 'abc123', 'Ada Obi']);

  // Junk is dropped, not stored.
  assert.deepEqual(a.subjectFromBody({ contact: { email: 'not-an-email', name: 42 } }), { subjectName: null, subjectEmail: null, subjectCompany: null });
});

test('subjectFromEntry: the customer an identity-list link was for', () => {
  assert.deepEqual(
    a.subjectFromEntry({ email: 'Cust@Example.com', data: { 'First Name': 'Bola', Surname: 'Ade' } }),
    { subjectName: 'Bola Ade', subjectEmail: 'cust@example.com', subjectCompany: null },
  );
  assert.equal(a.subjectFromEntry({ data: { companyName: 'Ade Ventures' } }).subjectCompany, 'Ade Ventures');
});

test('usageDisplayName: account name, else typed name, company or email, else "Guest (no details given)"', () => {
  assert.equal(a.usageDisplayName({ userId: 'u1', userName: 'User One' }), 'User One');
  assert.equal(a.usageDisplayName({ userId: 'u1', userName: 'Unknown User', userEmail: 'u1@example.com' }), 'u1@example.com');
  assert.equal(a.usageDisplayName({ userId: 'unknown', subjectName: 'Ada Obi' }), 'Ada Obi');
  assert.equal(a.usageDisplayName({ userId: 'unknown', subjectCompany: 'Obi Ltd' }), 'Obi Ltd');
  assert.equal(a.usageDisplayName({ userId: 'unknown', subjectEmail: 'ada@example.com' }), 'ada@example.com');
  assert.equal(a.usageDisplayName({ userId: 'unknown', userName: 'Unknown User' }), a.GUEST_NO_DETAILS);
  assert.equal(a.usageDisplayName({ userId: 'anonymous', userName: 'Anonymous' }), a.GUEST_NO_DETAILS);
  assert.equal(a.GUEST_NO_DETAILS, 'Guest (no details given)');
});

test('groupByUser: accounts by uid, guests by session or typed email, the rest in one bucket', () => {
  const rows = [
    { userId: 'u1' }, { userId: 'u1' },
    { userId: 'unknown', guestSessionId: 's1' }, { userId: 'unknown', guestSessionId: 's1', subjectName: 'Ada' },
    { userId: 'unknown', subjectEmail: 'b@example.com' },
    { userId: 'unknown' }, { userId: 'anonymous' }, {},
  ];
  const groups = usage.groupByUser(rows);
  assert.deepEqual([...groups.keys()].sort(), ['guest-email:b@example.com', 'guest:s1', 'u1', 'unknown']);
  assert.equal(groups.get('unknown').length, 3);
  assert.equal(a.describeRows(groups.get('guest:s1')).name, 'Ada');
  assert.equal(a.describeRows(groups.get('unknown')).name, a.GUEST_NO_DETAILS);
});

test('linkUpdate: never moves a row already credited to an account or list owner', () => {
  assert.equal(a.linkUpdate({ userId: 'broker-1' }, { uid: 'u2', via: 'guest-session' }), null);
  assert.deepEqual(a.linkUpdate({ userId: 'unknown' }, { uid: 'u2', userEmail: 'u2@example.com', via: 'guest-session' }),
    { userId: 'u2', userEmail: 'u2@example.com', linkedVia: 'guest-session' });
  // Without an account, only missing details are filled in.
  assert.deepEqual(a.linkUpdate({ userId: 'unknown', subjectName: 'Ada' }, { subject: { subjectName: 'Other', subjectEmail: 'ada@example.com' } }),
    { subjectEmail: 'ada@example.com' });
  assert.equal(a.linkUpdate({ userId: 'unknown', subjectName: 'Ada' }, { subject: { subjectName: 'Other' } }), null);
});

test('guestSessionIdOf: only a genuine, unexpired guest session gives an id', () => {
  const gp = createGuestProtection({ rateLimit: () => (req, res, next) => next(), secret: 'secret-1' });
  const other = createGuestProtection({ rateLimit: () => (req, res, next) => next(), secret: 'secret-2' });
  const { token } = gp.issueGuestSession();
  const id = gp.guestSessionIdOf({ headers: { 'x-guest-session': token } });
  assert.match(id, /^[A-Za-z0-9_-]{6,32}$/);
  assert.equal(gp.guestSessionIdOf({ headers: { 'x-guest-session': token } }), id); // stable
  assert.equal(other.guestSessionIdOf({ headers: { 'x-guest-session': token } }), null); // forged
  assert.equal(gp.guestSessionIdOf({ headers: {} }), null);
  const old = gp.issueGuestSession(Date.now() - 3 * 60 * 60 * 1000).token;
  assert.equal(gp.guestSessionIdOf({ headers: { 'x-guest-session': old } }), null); // expired
});

test('audit log names: old "Anonymous" rows show the email or "Guest (no details given)"', () => {
  assert.equal(scan.auditDisplayName({ userName: 'Anonymous', userEmail: 'anonymous' }), a.GUEST_NO_DETAILS);
  assert.equal(scan.auditDisplayName({ userName: 'anonymous', userEmail: 'c@example.com' }), 'c@example.com');
  assert.equal(scan.auditDisplayName({ userName: 'Ada Obi' }), 'Ada Obi');
  assert.equal(scan.auditDisplayName({ userName: 'System' }), 'System');
});

test('linkGuestUsage needs a session or a proven email, and never throws', async () => {
  assert.equal(await a.linkGuestUsage(null, { guestSessionId: 's1' }), 0);
  assert.equal(await a.linkGuestUsage({}, {}), 0);
  const broken = { collection() { throw new Error('offline'); } };
  const saved = console.error;
  console.error = () => {};
  try {
    assert.equal(await a.linkGuestUsage(broken, { guestSessionId: 's1', uid: 'u1' }), 0);
  } finally { console.error = saved; }
});
