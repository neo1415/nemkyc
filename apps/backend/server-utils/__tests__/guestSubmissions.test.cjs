'use strict';

// Audit L-01 (registration wall): a guest can always submit, an account is only ever created from
// the emailed link, and a guest's form never falls to someone who has not proven the email.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createGuestSubmissions,
  guestOwnerFields,
  isUnclaimedGuestSubmission,
  INDEX_COLLECTION,
  LINK_COLLECTION,
  LINK_TTL_MS,
  MAX_OPEN_LINKS_PER_EMAIL,
} = require('../../src/lib/guestSubmissions.cjs');

/** Just enough Firestore for the module: documents by path, equality queries, batches. */
function fakeDb() {
  const store = new Map(); // "collection/id" -> data
  const docRef = (collection, id) => {
    const key = `${collection}/${id}`;
    const ref = {
      id,
      get: async () => ({ exists: store.has(key), data: () => store.get(key), ref }),
      set: async (data) => { store.set(key, { ...data }); },
      update: async (data) => {
        if (!store.has(key)) throw new Error('NOT_FOUND');
        store.set(key, { ...store.get(key), ...data });
      },
      delete: async () => { store.delete(key); },
    };
    return ref;
  };
  const query = (collection, filters = [], max = Infinity) => ({
    where: (field, _op, value) => query(collection, [...filters, [field, value]], max),
    limit: (n) => query(collection, filters, n),
    get: async () => {
      const docs = [...store.entries()]
        .filter(([key, data]) => key.startsWith(`${collection}/`) && filters.every(([f, v]) => data[f] === v))
        .slice(0, max)
        .map(([key, data]) => ({ id: key.split('/')[1], data: () => data, ref: docRef(collection, key.split('/')[1]) }));
      return { docs, empty: docs.length === 0 };
    },
  });
  return {
    store,
    collection: (name) => ({ doc: (id) => docRef(name, id), ...query(name) }),
    batch: () => {
      const writes = [];
      return { set: (ref, data) => writes.push(() => ref.set(data)), commit: async () => { for (const w of writes) await w(); } };
    },
  };
}

/** Firebase Auth with a list of existing users; records every createUser call. */
function fakeAuth(users = []) {
  const created = [];
  return {
    created,
    getUserByEmail: async (email) => {
      const user = users.find((u) => u.email === email);
      if (!user) throw Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
      return user;
    },
    createUser: async (props) => {
      const user = { uid: `new-${created.length + 1}`, ...props };
      created.push(user);
      users.push(user);
      return user;
    },
  };
}

function setup({ users = [] } = {}) {
  const db = fakeDb();
  const auth = fakeAuth(users);
  const clock = { now: 1_000_000 };
  const guests = createGuestSubmissions({ db, auth, serverTimestamp: () => 'ts', now: () => clock.now });
  /** What POST /api/submit-form writes for a guest. */
  const submitAsGuest = async (id, guest, formData = {}) => {
    await db.collection('motor-claims').doc(id).set({ ...formData, status: 'pending', ...guestOwnerFields(guest) });
    await guests.indexRef('motor-claims', id).set(guests.indexEntry(guest, 'motor-claims', id));
  };
  const record = (id) => db.store.get(`motor-claims/${id}`);
  return { db, auth, clock, guests, submitAsGuest, record };
}

const ADA = { email: ' Ada@Example.com ', name: 'Ada Obi' };

test('a guest record has no owner, and keeps the typed email and name for staff', () => {
  assert.deepEqual(guestOwnerFields(ADA), {
    submittedBy: null, submittedByUid: null, userUid: null, guestEmail: 'ada@example.com', guestName: 'Ada Obi',
  });
});

test('a guest can submit a second time with the same email: nothing looks up or creates an account', async () => {
  const { auth, submitAsGuest, record, db } = setup({ users: [{ uid: 'u1', email: 'ada@example.com', emailVerified: true }] });
  auth.getUserByEmail = async () => { throw new Error('submission must not look up accounts'); };
  await submitAsGuest('first', ADA);
  await submitAsGuest('second', ADA);
  assert.equal(record('first').guestEmail, 'ada@example.com');
  assert.equal(record('second').guestEmail, 'ada@example.com');
  assert.equal(auth.created.length, 0);
  assert.equal([...db.store.keys()].filter((k) => k.startsWith(INDEX_COLLECTION)).length, 2);
});

test('emails typed into an unclaimed guest record grant no access; a claimed record behaves as before', () => {
  assert.equal(isUnclaimedGuestSubmission({ guestEmail: 'ada@example.com', submittedByUid: null, email: 'ada@example.com' }), true);
  assert.equal(isUnclaimedGuestSubmission({ guestEmail: 'ada@example.com', submittedByUid: 'u1' }), false);
  assert.equal(isUnclaimedGuestSubmission({ submittedBy: 'ada@example.com' }), false); // signed-in and old records
  assert.equal(isUnclaimedGuestSubmission(undefined), false);
});

test('a verified sign-in collects that email\'s guest records and nobody else\'s', async () => {
  const { guests, submitAsGuest, record, db } = setup();
  await submitAsGuest('mine-1', ADA);
  await submitAsGuest('mine-2', ADA);
  await submitAsGuest('other', { email: 'bola@example.com', name: 'Bola' });

  assert.equal(await guests.claimForVerifiedEmail({ email: 'ADA@example.com', uid: 'u1' }), 2);
  for (const id of ['mine-1', 'mine-2']) {
    assert.equal(record(id).submittedBy, 'ada@example.com');
    assert.equal(record(id).submittedByUid, 'u1');
    assert.equal(record(id).userUid, 'u1');
    assert.equal(record(id).guestEmail, 'ada@example.com', 'the typed email is kept');
  }
  assert.equal(record('other').submittedBy, null);
  assert.equal(record('other').submittedByUid, null);
  assert.deepEqual([...db.store.keys()].filter((k) => k.startsWith(INDEX_COLLECTION)), [`${INDEX_COLLECTION}/motor-claims__other`]);
  assert.equal(await guests.claimForVerifiedEmail({ email: 'ada@example.com', uid: 'u1' }), 0, 'second call finds nothing');
});

test('claiming skips a record staff deleted and never re-owns one that already has an owner', async () => {
  const { guests, submitAsGuest, record, db } = setup();
  await submitAsGuest('gone', ADA);
  await submitAsGuest('taken', ADA);
  db.store.delete('motor-claims/gone');
  db.store.set('motor-claims/taken', { ...record('taken'), submittedByUid: 'someone-else' });

  assert.equal(await guests.claimForVerifiedEmail({ email: 'ada@example.com', uid: 'u1' }), 0);
  assert.equal(record('gone'), undefined);
  assert.equal(record('taken').submittedByUid, 'someone-else');
});

test('an account link is only issued when that email has a guest record waiting', async () => {
  const { guests, submitAsGuest, db } = setup();
  assert.equal(await guests.requestAccountLink({ email: 'stranger@example.com', name: 'X' }), null);
  assert.equal([...db.store.keys()].filter((k) => k.startsWith(LINK_COLLECTION)).length, 0);

  await submitAsGuest('s1', ADA);
  const token = await guests.requestAccountLink(ADA);
  assert.match(token, /^[\w-]{40,}$/);
  assert.ok(![...db.store.keys()].some((k) => k.includes(token)), 'only the hash of the token is stored');
});

test('one email cannot be sent link after link', async () => {
  const { guests, submitAsGuest, clock } = setup();
  await submitAsGuest('s1', ADA);
  for (let i = 0; i < MAX_OPEN_LINKS_PER_EMAIL; i += 1) assert.ok(await guests.requestAccountLink(ADA));
  assert.equal(await guests.requestAccountLink(ADA), null);
  clock.now += LINK_TTL_MS + 1;
  assert.ok(await guests.requestAccountLink(ADA), 'expired links no longer count');
});

test('opening the link creates the account, verified, and attaches the guest records', async () => {
  const { guests, submitAsGuest, auth, record, db } = setup();
  await submitAsGuest('s1', ADA);
  const token = await guests.requestAccountLink(ADA);
  assert.equal(auth.created.length, 0, 'asking for the link creates nothing');

  const result = await guests.confirmAccountLink(token);
  assert.deepEqual(result, { status: 'created', email: 'ada@example.com', uid: 'new-1' });
  assert.equal(auth.created[0].emailVerified, true);
  assert.equal(auth.created[0].displayName, 'Ada Obi');
  assert.equal(db.store.get('userroles/new-1').role, 'default');
  assert.equal(db.store.get('users/new-1').role, 'default');
  assert.equal(record('s1').submittedByUid, 'new-1');
  assert.deepEqual(await guests.confirmAccountLink(token), { status: 'invalid' }, 'the link works once');
});

test('a wrong, missing or expired link does nothing', async () => {
  const { guests, submitAsGuest, auth, clock, record } = setup();
  await submitAsGuest('s1', ADA);
  const token = await guests.requestAccountLink(ADA);
  assert.deepEqual(await guests.confirmAccountLink('not-the-token'), { status: 'invalid' });
  assert.deepEqual(await guests.confirmAccountLink(undefined), { status: 'invalid' });
  clock.now += LINK_TTL_MS + 1;
  assert.deepEqual(await guests.confirmAccountLink(token), { status: 'invalid' });
  assert.equal(auth.created.length, 0);
  assert.equal(record('s1').submittedByUid, null);
});

test('an existing verified account gets the records and no second account is made', async () => {
  const { guests, submitAsGuest, auth, record } = setup({ users: [{ uid: 'u1', email: 'ada@example.com', emailVerified: true }] });
  await submitAsGuest('s1', ADA);
  const result = await guests.confirmAccountLink(await guests.requestAccountLink(ADA));
  assert.deepEqual(result, { status: 'linked', email: 'ada@example.com', uid: 'u1' });
  assert.equal(auth.created.length, 0);
  assert.equal(record('s1').submittedByUid, 'u1');
});

test('an existing account that never proved the email gets nothing until its password is reset', async () => {
  // Anyone can register someone else's address. Handing that account the guest's form would give
  // the form to whoever chose its password.
  const { guests, submitAsGuest, auth, record } = setup({ users: [{ uid: 'squatter', email: 'ada@example.com', emailVerified: false }] });
  await submitAsGuest('s1', ADA);
  const result = await guests.confirmAccountLink(await guests.requestAccountLink(ADA));
  assert.deepEqual(result, { status: 'unverified', email: 'ada@example.com', uid: 'squatter' });
  assert.equal(auth.created.length, 0);
  assert.equal(record('s1').submittedByUid, null);
  assert.equal(record('s1').submittedBy, null);

  // After the real owner sets a new password Firebase marks the email verified; sign-in attaches.
  assert.equal(await guests.claimForVerifiedEmail({ email: 'ada@example.com', uid: 'squatter' }), 1);
});
