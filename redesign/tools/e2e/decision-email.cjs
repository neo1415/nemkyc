// End-to-end checks for audit S-20 against the local emulators and backend (fake data; the env
// file suppresses all mail). Staff approve/reject emails go only to the address stored on the
// submission, only for a decision that is saved, only for forms the staff member may see; the
// endpoints that sent client-supplied HTML to client-chosen addresses are gone.
// Run from the repo root: node --env-file=<backend.env> redesign/tools/e2e/decision-email.cjs
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore } = req('firebase-admin/firestore');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');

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
async function tokenFor(email, profile) {
  const u = await getAuth().createUser({ email, password: PW });
  await db.collection('userroles').doc(u.uid).set({ email, name: email, ...profile });
  const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-nemforms', authDomain: 'localhost' }, `de${n++}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, PW);
  return auth.currentUser.getIdToken();
}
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
  const putId = (await db.collection('motor-claims').add({ status: 'pending', submittedBy: `customer.${tag}@example.com` })).id;
  const put = await fetch(`${API}/api/forms/motor-claims/${putId}/status`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Authorization: `Bearer ${claims}` },
    body: JSON.stringify({ status: 'approved', updaterUid: 'ignored', userEmail: 'victim@example.com', formType: '<img src=x onerror=alert(1)>' }),
  });
  check('the status PUT still works', put.status === 200, String(put.status));
  const logs = (await db.collection('eventLogs').where('targetId', '==', putId).get()).docs.map((d) => d.data());
  const logged = logs.map((l) => l.meta?.userEmail || l.metadata?.userEmail).filter(Boolean);
  check('S-20 the status PUT emails the stored address, not the one sent', logged.length > 0 && logged.every((e) => e === `customer.${tag}@example.com`), JSON.stringify(logged));

  for (const gone of ['/send-to-user', '/send-to-admin-and-claims', '/send-to-admin-and-compliance', '/send-status-update-email']) {
    r = await post(gone, compliance, { userEmail: 'victim@example.com', formType: 'x', status: 'approved' });
    check(`S-20 ${gone} is gone`, r.status === 404, String(r.status));
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
