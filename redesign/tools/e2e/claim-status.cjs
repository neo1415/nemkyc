// End-to-end checks for claim status changes against the local emulators and a backend started by
// sweep-backend.cjs (mail goes only to its in-process SMTP sink, MAIL_DIR).
//
//   PORT_UNDER_TEST=3011 MAIL_DIR=/tmp/mail node --env-file=<backend.env> redesign/tools/e2e/sweep-backend.cjs &
//   PORT=3011 MAIL_DIR=/tmp/mail node --env-file=<backend.env> redesign/tools/e2e/claim-status.cjs
//
// Needs the seeded users (seed-emulator.cjs). Every claim, hand-written, form-engine or Form CMS,
// moves through the same steps by the same route; a double click moves it once and emails once; a
// change against a claim that moved since it was opened is refused; a decline needs a reason; the
// customer can read the status and its history; the old approve/reject PUT refuses claims; wrong
// roles are refused. Everything it creates is deleted at the end.
const path = require('path');
const fs = require('fs');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
const { getFirestore: clientDb, connectFirestoreEmulator, doc, getDoc, updateDoc, setLogLevel } = req('firebase/firestore');
const { waitForMail, readMail } = require('./mailbox.cjs');
setLogLevel('silent');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const MAIL_DIR = process.env.MAIL_DIR;
if (!MAIL_DIR) {
  console.error('Set MAIL_DIR to the folder sweep-backend.cjs writes captured mail to.');
  process.exit(2);
}
const API = `http://localhost:${process.env.PORT || 3011}`;
const seed = JSON.parse(fs.readFileSync(process.env.SEED_OUTPUT || path.join(ROOT, 'redesign/tools/.seed-output.json'), 'utf8'));
adminInit({ projectId: 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let n = 0;
async function signIn(key) {
  const user = seed.users[key];
  const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-nemforms', authDomain: 'localhost' }, `cs${n++}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, user.email, seed.password);
  const store = clientDb(app);
  const [h, p] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  connectFirestoreEmulator(store, h, Number(p));
  return { token: await auth.currentUser.getIdToken(), uid: user.uid, email: user.email, store };
}
async function call(method, route, token, body) {
  const r = await fetch(`${API}${route}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const denied = async (promise) => { try { await promise; return false; } catch (e) { return /permission/i.test(String(e.code || e.message)); } };

const created = [];

(async () => {
  const tag = Date.now();
  const claims = await signIn('claims');
  const motorOnly = await signIn('claims-motor');
  const compliance = await signIn('compliance');
  const customer = await signIn('customer');
  const owner = { submittedBy: customer.email, submittedByUid: customer.uid };
  const add = async (collection, data) => {
    const ref = await db.collection(collection).add({ ...owner, ...data });
    created.push(ref);
    return ref;
  };
  const move = (collection, id, token, body) => call('POST', `/api/claims/${collection}/${id}/transition`, token, body);
  const mailFor = (ticket) => (m) => m.to.includes(customer.email) && (m.subject + m.text).includes(ticket);

  // ---------- a hand-written claim from before the claim steps ----------
  const motorTicket = `MCL-CS-${tag}`;
  const motor = await add('motor-claims', { status: 'pending', formType: 'Motor Claim', ticketId: motorTicket, insuredName: 'Adaeze Okafor' });
  let mailStart = readMail(MAIL_DIR).length;
  const [a, b] = await Promise.all([
    move('motor-claims', motor.id, claims.token, { step: 'coverage_confirmed', expectedStep: 'registered', note: 'Policy in force on the day.' }),
    move('motor-claims', motor.id, claims.token, { step: 'coverage_confirmed', expectedStep: 'registered', note: 'Policy in force on the day.' }),
  ]);
  const statuses = [a.status, b.status].sort();
  check('a double click moves the claim once and refuses the second', statuses[0] === 200 && statuses[1] === 409, statuses.join(','));
  const refused = a.status === 409 ? a : b;
  check('the refusal tells the officer to reload', /changed since you opened it/i.test(refused.body.message || refused.body.error || ''), JSON.stringify(refused.body));
  let data = (await motor.get()).data();
  check('the history has the change once, with who made it and the note', data.claim.history.filter((h) => h.step === 'coverage_confirmed').length === 1
    && /Ngozi/.test(data.claim.history.slice(-1)[0].byName || '') && data.claim.history.slice(-1)[0].note === 'Policy in force on the day.', JSON.stringify(data.claim.history));
  await sleep(1500);
  const motorMail = (await waitForMail(MAIL_DIR, mailStart, mailFor(motorTicket))).length;
  check('the customer is emailed once about the change', motorMail === 1, String(motorMail));
  check('the reply says the email went', (a.status === 200 ? a : b).body.emailSent === true, JSON.stringify((a.status === 200 ? a : b).body.emailSent));

  let r = await move('motor-claims', motor.id, claims.token, { step: 'assessed', expectedStep: 'registered' });
  check('a change against a claim that moved since it was opened is refused', r.status === 409 && (await motor.get()).data().claim.step === 'coverage_confirmed', String(r.status));
  r = await move('motor-claims', motor.id, claims.token, { step: 'closed', expectedStep: 'coverage_confirmed' });
  check('a step the claim cannot move to is refused', r.status === 409 || r.status === 400, String(r.status));
  r = await move('motor-claims', motor.id, claims.token, { step: 'offer_accepted' });
  check('staff cannot take a step that belongs to the customer', r.status === 403, String(r.status));
  r = await move('motor-claims', motor.id, compliance.token, { step: 'assessed', expectedStep: 'coverage_confirmed' });
  check('compliance cannot move a claim', r.status === 403, String(r.status));

  // ---------- decline ----------
  r = await move('motor-claims', motor.id, claims.token, { step: 'declined', expectedStep: 'coverage_confirmed' });
  check('a decline without a reason is refused', r.status === 400, String(r.status));
  mailStart = readMail(MAIL_DIR).length;
  const reason = 'The loss happened before the policy started.';
  r = await move('motor-claims', motor.id, claims.token, { step: 'declined', expectedStep: 'coverage_confirmed', reason });
  data = (await motor.get()).data();
  check('a decline with a reason is saved with who declined', r.status === 200 && data.status === 'rejected' && data.claim.decision?.reason === reason && /Ngozi/.test(data.claim.decision?.byName || ''), JSON.stringify(data.claim.decision));
  await sleep(1000);
  const declineMail = await waitForMail(MAIL_DIR, mailStart, mailFor(motorTicket));
  check('the decline email goes once and carries the reason', declineMail.length === 1 && declineMail[0].text.includes(reason), String(declineMail.length));
  r = await move('motor-claims', motor.id, claims.token, { step: 'assessed', expectedStep: 'declined' });
  check('a declined claim cannot move again', r.status === 409 || r.status === 400, String(r.status));

  // ---------- the customer reads the status and its history ----------
  const mine = await getDoc(doc(customer.store, 'motor-claims', motor.id)).then((s) => s.data()).catch(() => null);
  check('the customer can read the status and the history', mine && mine.claim?.step === 'declined' && mine.claim.history.length >= 2 && mine.claim.decision?.reason === reason, JSON.stringify(mine && mine.claim && mine.claim.step));
  check('the customer cannot change the status themselves',
    await denied(updateDoc(doc(customer.store, 'motor-claims', motor.id), { claim: { ...mine.claim, step: 'closed' } }))
      && await denied(updateDoc(doc(customer.store, 'motor-claims', motor.id), { status: 'approved' })));

  // ---------- the old approve/reject PUT refuses claims ----------
  const putClaim = await add('motor-claims', { status: 'pending', formType: 'Motor Claim' });
  const put = await fetch(`${API}/api/forms/motor-claims/${putClaim.id}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${claims.token}` }, body: JSON.stringify({ status: 'approved' }) });
  check('the approve/reject PUT refuses a claim', put.status === 400 && (await putClaim.get()).data().status === 'pending', String(put.status));

  // ---------- a form-engine claim and a scoped officer ----------
  const fire = await add('fire-special-perils-claims', { status: 'pending', ticketId: `FIR-CS-${tag}` });
  r = await move('fire-special-perils-claims', fire.id, motorOnly.token, { step: 'docs_complete', expectedStep: 'registered' });
  check('an officer limited to motor claims cannot move a fire claim', r.status === 403, String(r.status));
  r = await move('fire-special-perils-claims', fire.id, claims.token, { step: 'docs_requested', expectedStep: 'registered', outstandingDocuments: [{ label: 'Fire service report', required: true }] });
  data = (await fire.get()).data();
  check('documents can be asked for on a fire claim; it then waits on the customer', r.status === 200 && data.claim.step === 'docs_requested' && data.claim.waitingOn === 'customer'
    && data.claim.outstandingDocuments.some((d) => d.label === 'Fire service report'), JSON.stringify(data.claim && data.claim.step));
  r = await move('motor-claims', motor.id, motorOnly.token, { step: 'assessed' });
  check('the motor officer reaches motor claims (refused here only because it is declined)', r.status === 409 || r.status === 400, String(r.status));

  // ---------- a Form CMS claim ----------
  const cmsTicket = `FRM-CS-${tag}`;
  const cms = await add('cms-claim-submissions', {
    formId: 'motor-claim', formTitle: 'Motor claim', cmsRevision: 1, status: 'pending', ticketId: cmsTicket, email: customer.email,
    answers: { fullName: 'Adaeze Okafor', email: customer.email },
    claim: { stage: 'report', step: 'registered', waitingOn: 'nem', notifiedAt: Date.now(), targetDate: Date.now() + 60 * 86400000, history: [{ step: 'registered', stage: 'report', at: Date.now(), byUid: null, byName: 'System', note: '' }], outstandingDocuments: [], offers: [], decision: null, payment: null },
  });
  mailStart = readMail(MAIL_DIR).length;
  r = await move('cms-claim-submissions', cms.id, claims.token, { step: 'coverage_confirmed', expectedStep: 'registered', expectedHistory: 1 });
  data = (await cms.get()).data();
  check('a Form CMS claim moves through the same steps', r.status === 200 && data.claim.step === 'coverage_confirmed' && data.status === 'processing', `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
  await sleep(1000);
  const cmsMail = await waitForMail(MAIL_DIR, mailStart, mailFor(cmsTicket));
  check('the Form CMS claim customer is emailed once', cmsMail.length === 1, String(cmsMail.length));
  r = await move('cms-claim-submissions', cms.id, claims.token, { step: 'assessed', expectedStep: 'coverage_confirmed', expectedHistory: 1 });
  check('a stale history count is refused', r.status === 409, String(r.status));
  const cmsPut = await fetch(`${API}/api/forms/cms-claim-submissions/${cms.id}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${claims.token}` }, body: JSON.stringify({ status: 'approved' }) });
  check('the approve/reject PUT refuses a Form CMS claim', cmsPut.status === 400, String(cmsPut.status));
  const logs = (await db.collection('eventLogs').where('targetId', '==', cms.id).get()).docs.map((d) => d.data().action);
  check('the change and its email are in the event log', logs.includes('claim_transition') && logs.includes('email-sent'), logs.join(','));

  // ---------- clean up ----------
  for (const ref of created) {
    for (const log of (await db.collection('eventLogs').where('targetId', '==', ref.id).get()).docs) await log.ref.delete();
    await ref.delete();
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
