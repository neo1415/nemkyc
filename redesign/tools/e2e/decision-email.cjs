// End-to-end checks for audit S-20 against the local emulators and backend (fake data; the env
// file suppresses all mail). Staff approve/reject emails go only to the address stored on the
// submission, only for a decision that is saved, only for forms the staff member may see; the
// endpoints that sent client-supplied HTML to client-chosen addresses are gone.
// Rejection reasons: a KYC/CDD/NFIU rejection or a claim decline needs a 10-1000 character reason,
// stored server-side with who decided and when; the browser cannot write the decision itself; the
// rejection email carries the stored reason (escaped).
// Run from the repo root: node --env-file=<backend.env> redesign/tools/e2e/decision-email.cjs
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore } = req('firebase-admin/firestore');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
const { getFirestore: clientDb, connectFirestoreEmulator, doc, updateDoc, setLogLevel } = req('firebase/firestore');
setLogLevel('silent');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
const PW = 'Decision-Email-Pass-1!';
adminInit({ projectId: 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

let n = 0;
const stores = {};
const uids = {};
async function tokenFor(email, profile) {
  const u = await getAuth().createUser({ email, password: PW });
  uids[email] = u.uid;
  await db.collection('userroles').doc(u.uid).set({ email, name: email, ...profile });
  const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-nemforms', authDomain: 'localhost' }, `de${n++}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, PW);
  const store = clientDb(app);
  const [h, p] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  connectFirestoreEmulator(store, h, Number(p));
  const token = await auth.currentUser.getIdToken();
  stores[token] = store;
  return token;
}
const denied = async (promise) => { try { await promise; return false; } catch (e) { return /permission/i.test(String(e.code || e.message)); } };
async function post(route, token, body) {
  const r = await fetch(`${API}${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

(async () => {
  const tag = Date.now();
  const compliance = await tokenFor(`decision.compliance.${tag}@example.com`, { role: 'compliance' });
  const claims = await tokenFor(`decision.claims.${tag}@example.com`, { role: 'claims', claimAccessAll: true });
  const kyc = (await db.collection('Individual-kyc-form').add({ status: 'approved', submittedBy: `customer.${tag}@example.com`, firstName: 'Ada <b>' })).id;
  const pending = (await db.collection('Individual-kyc-form').add({ status: 'pending', submittedBy: `customer.${tag}@example.com` })).id;
  const noEmail = (await db.collection('Individual-kyc-form').add({ status: 'rejected' })).id;
  const route = '/send-claim-approval-email';

  let r = await post(route, compliance, { collection: 'Individual-kyc-form', id: kyc, status: 'approved' });
  check('compliance can email a customer about a saved approval', r.status === 200, `${r.status} ${JSON.stringify(r.body)}`);
  r = await post(route, compliance, { collection: 'Individual-kyc-form', id: pending, status: 'approved' });
  check('no email for a decision that is not saved', r.status === 409, String(r.status));
  r = await post(route, compliance, { collection: 'Individual-kyc-form', id: noEmail, status: 'rejected' });
  check('no email when the submission has no address', r.status === 422, String(r.status));
  r = await post(route, compliance, { collection: 'Individual-kyc-form', id: kyc, status: 'pending' });
  check('only approved or rejected send an email', r.status === 400, String(r.status));
  r = await post(route, compliance, { userEmail: 'victim@example.com', formType: '<script>', status: 'approved', pdfAttachment: { filename: 'x.pdf', content: 'AA==' } });
  check('S-20 the old body (client-chosen address, HTML, attachment) is refused', r.status === 400, String(r.status));
  r = await post(route, compliance, { collection: 'motor-claims', id: kyc, status: 'approved' });
  check('claims are not approved through this email', r.status === 400, String(r.status));
  r = await post(route, claims, { collection: 'Individual-kyc-form', id: kyc, status: 'approved' });
  check('a claims officer cannot email about KYC forms', r.status === 403, String(r.status));

  // The status PUT also emails; it must use the stored address, not one in the request.
  const putId = (await db.collection('individual-kyc').add({ status: 'pending', submittedBy: `customer.${tag}@example.com` })).id;
  const put = await fetch(`${API}/api/forms/individual-kyc/${putId}/status`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Authorization: `Bearer ${compliance}` },
    body: JSON.stringify({ status: 'approved', updaterUid: 'ignored', userEmail: 'victim@example.com', formType: '<img src=x onerror=alert(1)>' }),
  });
  check('the status PUT still works', put.status === 200, String(put.status));
  // Claims move only through the claim steps (POST /api/claims/:collection/:id/transition).
  const claimPutId = (await db.collection('motor-claims').add({ status: 'pending', submittedBy: `customer.${tag}@example.com` })).id;
  const claimPut = await fetch(`${API}/api/forms/motor-claims/${claimPutId}/status`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Authorization: `Bearer ${claims}` },
    body: JSON.stringify({ status: 'approved', updaterUid: 'ignored' }),
  });
  check('the status PUT refuses claims (they use the claim steps)', claimPut.status === 400
    && (await db.collection('motor-claims').doc(claimPutId).get()).data().status === 'pending', String(claimPut.status));
  const logs = (await db.collection('eventLogs').where('targetId', '==', putId).get()).docs.map((d) => d.data());
  const logged = logs.map((l) => l.meta?.userEmail || l.metadata?.userEmail).filter(Boolean);
  check('S-20 the status PUT emails the stored address, not the one sent', logged.length > 0 && logged.every((e) => e === `customer.${tag}@example.com`), JSON.stringify(logged));

  // Rejection reasons (KYC/CDD/NFIU through POST .../decision).
  const decide = (token, id, body) => post(`/api/forms/Individual-kyc-form/${id}/decision`, token, body);
  const toReject = (await db.collection('Individual-kyc-form').add({ status: 'pending', submittedBy: `customer.${tag}@example.com`, firstName: 'Ada' })).id;
  r = await decide(compliance, toReject, { status: 'rejected' });
  check('a rejection without a reason is refused', r.status === 400, `${r.status} ${r.body.error}`);
  r = await decide(compliance, toReject, { status: 'rejected', reason: '  too short ' });
  check('a reason under 10 characters is refused', r.status === 400, String(r.status));
  r = await decide(compliance, toReject, { status: 'rejected', reason: 'x'.repeat(1001) });
  check('a reason over 1000 characters is refused', r.status === 400, String(r.status));
  r = await post(route, compliance, { collection: 'Individual-kyc-form', id: toReject, status: 'rejected' });
  check('no rejection email before the rejection is saved', r.status === 409, String(r.status));
  const reasonText = 'Your proof of address is older than 3 months <b>please</b> send a newer one.';
  r = await decide(compliance, toReject, { status: 'rejected', reason: `  ${reasonText}  `, byName: 'Someone Else', byUid: 'forged', at: '1999-01-01' });
  check('compliance can reject with a reason', r.status === 200, `${r.status} ${JSON.stringify(r.body)}`);
  const stored = (await db.collection('Individual-kyc-form').doc(toReject).get()).data();
  check('the reason is stored trimmed, with who decided (from the session) and when',
    stored.status === 'rejected' && stored.decision?.reason === reasonText && stored.decision?.byUid === uids[`decision.compliance.${tag}@example.com`]
      && stored.decision?.byName !== 'Someone Else' && Date.now() - Date.parse(stored.decision?.at) < 120000 && stored.decisionHistory?.length === 1,
    JSON.stringify(stored.decision));
  r = await post(route, compliance, { collection: 'Individual-kyc-form', id: toReject, status: 'rejected' });
  check('the rejection email goes once the reason is saved', r.status === 200, `${r.status} ${JSON.stringify(r.body)}`);
  r = await decide(claims, toReject, { status: 'approved' });
  check('a claims officer cannot decide a KYC form', r.status === 403, String(r.status));
  r = await post('/api/forms/motor-claims/x/decision', compliance, { status: 'approved' });
  check('claims are not decided through this route', r.status === 400, String(r.status));
  r = await decide(compliance, toReject, { status: 'approved' });
  const history = (await db.collection('Individual-kyc-form').doc(toReject).get()).data().decisionHistory || [];
  check('a later decision is added to the history', r.status === 200 && history.length === 2 && history[1].status === 'approved' && history[0].reason === reasonText, JSON.stringify(history.map((h) => h.status)));
  check('the browser cannot write the status or the decision itself',
    await denied(updateDoc(doc(stores[compliance], 'Individual-kyc-form', toReject), { status: 'rejected' }))
      && await denied(updateDoc(doc(stores[compliance], 'Individual-kyc-form', toReject), { decision: { status: 'rejected', reason: 'forged reason here' } })));
  check('staff can still correct an ordinary answer from the browser',
    !(await denied(updateDoc(doc(stores[compliance], 'Individual-kyc-form', toReject), { firstName: 'Adaeze' }))));

  // The status PUT also needs a reason to reject.
  const putReject = await fetch(`${API}/api/forms/individual-kyc/${putId}/status`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Authorization: `Bearer ${compliance}` },
    body: JSON.stringify({ status: 'rejected', updaterUid: 'ignored' }),
  });
  check('the status PUT refuses a rejection without a reason', putReject.status === 400, String(putReject.status));

  // Claims: a decline needs a reason; the claim records who declined.
  const claimId = (await db.collection('motor-claims').add({ status: 'pending', submittedBy: `customer.${tag}@example.com`, formType: 'Motor Claim' })).id;
  r = await post(`/api/claims/motor-claims/${claimId}/transition`, claims, { step: 'declined', reason: 'nope' });
  check('a claim decline with a short reason is refused', r.status === 400, String(r.status));
  r = await post(`/api/claims/motor-claims/${claimId}/transition`, claims, { step: 'declined', reason: 'The loss happened before the policy started.' });
  const claimDoc = (await db.collection('motor-claims').doc(claimId).get()).data();
  check('a claim decline stores the reason and who declined', r.status === 200 && claimDoc.claim?.decision?.reason === 'The loss happened before the policy started.'
    && Boolean(claimDoc.claim?.decision?.byName) && claimDoc.status === 'rejected', JSON.stringify(claimDoc.claim?.decision));
  check('the browser cannot rewrite the claim decision',
    await denied(updateDoc(doc(stores[claims], 'motor-claims', claimId), { claim: { decision: { reason: 'forged' } } })));

  for (const gone of ['/send-to-user', '/send-to-admin-and-claims', '/send-to-admin-and-compliance', '/send-status-update-email']) {
    r = await post(gone, compliance, { userEmail: 'victim@example.com', formType: 'x', status: 'approved' });
    check(`S-20 ${gone} is gone`, r.status === 404, String(r.status));
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
