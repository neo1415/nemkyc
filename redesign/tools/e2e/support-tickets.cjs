// End-to-end checks for support tickets, against the local emulators and the backend (fake data
// only). A guest and a signed-in customer report a problem; every super admin (and nobody else) is
// emailed; a customer cannot see anyone else's ticket, through the API or straight from Firestore;
// staff reply and resolve; a customer's answer reopens the ticket; reports are rate limited.
// No mail leaves: the backend env suppresses every recipient, and the script checks that it did.
// Run from the repo root: node --env-file=<backend.env> redesign/tools/e2e/support-tickets.cjs
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore } = req('firebase-admin/firestore');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
const { getFirestore: clientFirestore, connectFirestoreEmulator, doc, getDoc, setDoc } = req('firebase/firestore');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
if (!process.env.EMAIL_SUPPRESS_PATTERN) {
  console.error('Refusing to run: EMAIL_SUPPRESS_PATTERN must be set so no mail can leave.');
  process.exit(2);
}
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
const PW = 'Support-Tickets-Pass-1!';
const EMAIL_LIMIT = parseInt(process.env.SUPPORT_TICKETS_PER_EMAIL_PER_HOUR || '5', 10);
adminInit({ projectId: 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, route, token, body) {
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${API}${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const stored = async (ref) => (await db.collection('support-tickets').doc(ref).get()).data();
/** Emails are sent after the response, so wait for the record of the attempt. */
async function notice(ref, field, kind) {
  for (let i = 0; i < 40; i++) {
    const found = (await stored(ref))?.[field];
    if (found && found.kind === kind) return found;
    await sleep(250);
  }
  return null;
}

(async () => {
  const tag = Date.now();
  const clients = {};
  async function account(key, role, extra = {}) {
    const email = `support.${key}.${tag}@example.com`;
    const user = await getAuth().createUser({ email, password: PW, displayName: `${key} (TEST)` });
    await db.collection('userroles').doc(user.uid).set({ email, name: `${key} (TEST)`, role, ...extra });
    const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-nemforms', authDomain: 'localhost' }, `${key}${tag}`);
    const auth = clientAuth(app);
    connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
    await signInWithEmailAndPassword(auth, email, PW);
    clients[key] = app;
    return { email, uid: user.uid, token: await auth.currentUser.getIdToken() };
  }
  const superOne = await account('super1', 'super admin');
  const superTwo = await account('super2', 'super-admin'); // an old spelling of the role
  const superGone = await account('supergone', 'super admin', { disabled: true });
  const adminUser = await account('admin', 'admin');
  const claims = await account('claims', 'claims');
  const ada = await account('ada', 'default');
  const ben = await account('ben', 'default');

  // ---------- a guest reports a problem ----------
  const guestEmail = `Support.Guest.${tag}@Example.com`;
  const problem = 'The motor claim form <b>would not send</b>.\nIt said "try again" & nothing else.';
  let r = await api('POST', '/api/public/support-tickets', null, { description: problem, email: guestEmail, name: 'Guest Person (TEST)', page: '/claims/motor' });
  const guestRef = r.body.ref;
  check('a guest can report a problem and gets a readable reference', r.status === 201 && /^NEM-T-\d{4,}$/.test(guestRef || ''), `${r.status} ${JSON.stringify(r.body)}`);
  check('the reply holds the reference and nothing else', JSON.stringify(Object.keys(r.body)) === '["ref"]');
  let ticket = await stored(guestRef);
  check('the ticket is saved open, without an account, with what was typed kept as plain text',
    ticket?.status === 'open' && ticket.uid === null && ticket.email === guestEmail.toLowerCase() && ticket.description === problem && ticket.page === '/claims/motor');

  let sent = await notice(guestRef, 'staffNotice', 'new');
  const everySuperAdmin = (await db.collection('userroles').get()).docs.map((d) => d.data())
    .filter((u) => ['super admin', 'super-admin', 'superadmin'].includes(String(u.role).toLowerCase()) && u.disabled !== true)
    .map((u) => u.email.toLowerCase()).sort();
  const recipients = [...(sent?.recipients || [])].sort();
  check('every super admin is emailed about the new ticket', JSON.stringify(recipients) === JSON.stringify(everySuperAdmin), `${recipients.length} of ${everySuperAdmin.length}`);
  check('both spellings of the super admin role are included', recipients.includes(superOne.email) && recipients.includes(superTwo.email));
  check('a disabled super admin, an admin, a claims officer and customers are not emailed',
    ![superGone, adminUser, claims, ada, ben].some((u) => recipients.includes(u.email)));
  check('no mail left the machine (every recipient was suppressed)', sent?.suppressed === recipients.length && sent?.sent === 0 && sent?.failed === 0, JSON.stringify({ ...sent, recipients: undefined, at: undefined }));

  r = await api('POST', '/api/public/support-tickets', null, { description: 'short', email: 'not-an-email' });
  check('a report without a real problem or email is refused with a message per field', r.status === 400 && r.body.fields?.description && r.body.fields?.email, `${r.status}`);
  r = await api('POST', '/api/public/support-tickets', null, { description: 'x'.repeat(4001), email: guestEmail });
  check('an over-long report is refused', r.status === 400 && Boolean(r.body.fields?.description), `${r.status}`);

  // ---------- a signed-in customer reports a problem ----------
  r = await api('POST', '/api/public/support-tickets', ada.token, { description: 'I cannot see my burglary claim on my dashboard.', email: 'someone.else@example.com', page: '/dashboard' });
  const adaRef = r.body.ref;
  ticket = await stored(adaRef);
  check('a signed-in report belongs to the account and uses its email, whatever the request says',
    r.status === 201 && ticket?.uid === ada.uid && ticket.email === ada.email, `${r.status} ${ticket?.email}`);
  check('references count up', Number(adaRef?.split('-')[2]) > Number(guestRef?.split('-')[2]), `${guestRef} then ${adaRef}`);

  r = await api('GET', '/api/support-tickets/mine', ada.token);
  check('a customer sees their own tickets', r.status === 200 && r.body.tickets.length === 1 && r.body.tickets[0].ref === adaRef);

  // ---------- nobody else can read it ----------
  r = await api('GET', '/api/support-tickets/mine', ben.token);
  check("another customer's list is empty", r.status === 200 && r.body.tickets.length === 0);
  r = await api('GET', `/api/support-tickets/mine/${adaRef}`, ben.token);
  check("another customer cannot open someone's ticket (404, same as a missing one)", r.status === 404, String(r.status));
  r = await api('GET', `/api/support-tickets/mine/${guestRef}`, ben.token);
  check("a customer cannot open a guest's ticket", r.status === 404, String(r.status));
  r = await api('POST', `/api/support-tickets/mine/${adaRef}/messages`, ben.token, { text: 'Let me in' });
  check("another customer cannot write on someone's ticket", r.status === 404 && (await stored(adaRef)).messages.length === 0, String(r.status));
  for (const [who, token] of [['a customer', ben.token], ['a claims officer', claims.token]]) {
    const list = await api('GET', '/api/support-tickets', token);
    const one = await api('GET', `/api/support-tickets/${adaRef}`, token);
    const reply = await api('POST', `/api/support-tickets/${adaRef}/messages`, token, { text: 'Hello' });
    const status = await api('POST', `/api/support-tickets/${adaRef}/status`, token, { status: 'resolved' });
    check(`${who} cannot use the staff ticket routes`, [list, one, reply, status].every((x) => x.status === 403), [list, one, reply, status].map((x) => x.status).join('/'));
  }
  r = await api('GET', '/api/support-tickets');
  const anonMine = await api('GET', '/api/support-tickets/mine');
  check('without signing in, no ticket can be read', r.status === 401 && anonMine.status === 401, `${r.status}/${anonMine.status}`);

  const direct = clientFirestore(clients.ada);
  const [fsHost, fsPort] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  connectFirestoreEmulator(direct, fsHost, Number(fsPort));
  const denied = (p) => p.then(() => false, (e) => e.code === 'permission-denied');
  check('the browser cannot read a ticket straight from Firestore, even its own', await denied(getDoc(doc(direct, 'support-tickets', adaRef))));
  check('the browser cannot write a ticket straight to Firestore', await denied(setDoc(doc(direct, 'support-tickets', 'NEM-T-9999'), { description: 'forged' })));

  // ---------- staff reply and resolve ----------
  r = await api('GET', '/api/support-tickets', adminUser.token);
  const refs = (r.body.tickets || []).map((t) => t.ref);
  check('an admin sees every ticket, newest first, without the conversations',
    r.status === 200 && refs.indexOf(adaRef) > -1 && refs.indexOf(adaRef) < refs.indexOf(guestRef) && !('messages' in r.body.tickets[0]) && r.body.counts.open >= 2);
  r = await api('GET', `/api/support-tickets/${guestRef}`, superOne.token);
  check('a super admin can open a ticket', r.status === 200 && r.body.ticket.email === guestEmail.toLowerCase() && r.body.ticket.hasAccount === false && r.body.ticket.messages.length === 1);

  r = await api('POST', `/api/support-tickets/${adaRef}/messages`, adminUser.token, { text: 'Thanks. Which phone are you using?' });
  check('staff can reply; the first reply marks the ticket in progress', r.status === 201 && r.body.ticket.status === 'in_progress' && r.body.ticket.waitingOn === 'customer', `${r.status} ${r.body.ticket?.status}`);
  sent = await notice(adaRef, 'customerNotice', 'reply');
  check('the customer is emailed the reply (suppressed here)', JSON.stringify(sent?.recipients) === JSON.stringify([ada.email]) && sent.suppressed === 1 && sent.sent === 0);
  r = await api('GET', `/api/support-tickets/mine/${adaRef}`, ada.token);
  const shown = JSON.stringify(r.body);
  check('the customer sees the reply, from "NEM Insurance support"', r.status === 200 && r.body.ticket.messages[1]?.text === 'Thanks. Which phone are you using?' && r.body.ticket.messages[1].author === 'NEM Insurance support');
  check('the customer is not shown staff names, staff emails or who was notified', !shown.includes(adminUser.email) && !shown.includes('admin (TEST)') && !shown.includes(superOne.email) && !shown.includes('staffNotice'));
  r = await api('GET', '/api/support-tickets?status=in_progress', adminUser.token);
  const filtered = r.body.tickets || [];
  check('the staff list filters by status', filtered.some((t) => t.ref === adaRef) && filtered.every((t) => t.status === 'in_progress'));

  r = await api('POST', `/api/support-tickets/${adaRef}/status`, superOne.token, { status: 'resolved' });
  check('staff can mark a ticket resolved', r.status === 200 && r.body.ticket.status === 'resolved', `${r.status}`);
  sent = await notice(adaRef, 'customerNotice', 'resolved');
  check('the customer is emailed that it is resolved (suppressed here)', sent?.recipients?.[0] === ada.email && sent.suppressed === 1);
  r = await api('POST', `/api/support-tickets/${adaRef}/status`, superOne.token, { status: 'in_progress' });
  check('a resolved ticket cannot jump back to in progress', r.status === 409, String(r.status));
  r = await api('POST', `/api/support-tickets/${adaRef}/status`, superOne.token, { status: 'deleted' });
  check('an unknown status is refused', r.status === 400, String(r.status));
  r = await api('POST', `/api/support-tickets/${adaRef}/messages`, adminUser.token, { text: '   ' });
  check('an empty reply is refused', r.status === 400, String(r.status));
  r = await api('GET', '/api/support-tickets/NEM-T-999999', adminUser.token);
  check('a missing ticket is a 404', r.status === 404, String(r.status));

  r = await api('POST', `/api/support-tickets/mine/${adaRef}/messages`, ada.token, { text: 'It is still not showing.' });
  check('a customer can answer; answering a resolved ticket reopens it', r.status === 201 && r.body.ticket.status === 'open', `${r.status} ${r.body.ticket?.status}`);
  sent = await notice(adaRef, 'staffNotice', 'reply');
  check("the super admins are emailed the customer's answer", JSON.stringify([...(sent?.recipients || [])].sort()) === JSON.stringify(everySuperAdmin) && sent.sent === 0);
  r = await api('POST', `/api/support-tickets/${adaRef}/status`, adminUser.token, { status: 'in_progress' });
  const again = await api('POST', `/api/support-tickets/${adaRef}/status`, adminUser.token, { status: 'resolved' });
  const reopened = await api('POST', `/api/support-tickets/${adaRef}/status`, adminUser.token, { status: 'open' });
  check('staff can walk a ticket open, in progress, resolved and reopen it', r.status === 200 && again.status === 200 && reopened.status === 200 && reopened.body.ticket.status === 'open');

  // ---------- rate limit ----------
  const floodEmail = `support.flood.${tag}@example.com`;
  const statuses = [];
  for (let i = 0; i <= EMAIL_LIMIT; i++) {
    statuses.push((await api('POST', '/api/public/support-tickets', null, { description: `Flood report number ${i} (TEST)`, email: floodEmail })).status);
  }
  check(`one email address can send ${EMAIL_LIMIT} reports an hour; the next is refused`,
    statuses.slice(0, EMAIL_LIMIT).every((s) => s === 201) && statuses[EMAIL_LIMIT] === 429, statuses.join('/'));
  r = await api('POST', '/api/public/support-tickets', null, { description: 'A report from somebody else (TEST)', email: `support.other.${tag}@example.com` });
  check('another address is not affected', r.status === 201, String(r.status));

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
