// Audit S-13: a customer owns a submission only by the fields the server sets (uid, submittedBy).
// Someone whose address was typed into another person's form (a broker filing for a client, or
// the other way round) can neither read it nor act on its offer.
// Emulators only. Run from the repo root: NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/ownership.cjs
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore } = req('firebase-admin/firestore');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
const PW = 'Ownership-Pass-1!';
adminInit({ projectId: 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

async function account(email) {
  const user = await getAuth().createUser({ email, password: PW });
  await db.collection('userroles').doc(user.uid).set({ email, role: 'default', name: email });
  const r = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }),
  });
  return { uid: user.uid, token: (await r.json()).idToken };
}
async function call(method, route, token, body) {
  const r = await fetch(`${API}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Authorization: `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return r.status;
}

(async () => {
  const tag = Date.now();
  const brokerEmail = `owner.broker.${tag}@example.com`;
  const clientEmail = `owner.client.${tag}@example.com`;
  const broker = await account(brokerEmail);
  const client = await account(clientEmail);

  // A claim the broker filed for the client: the server set the broker as sender; the client's
  // address is only in the answers.
  const offer = { version: 1, amount: 1000, currency: 'NGN', status: 'open' };
  const ref = await db.collection('motor-claims').add({
    formType: 'Motor Claim', status: 'pending', submittedBy: brokerEmail, submittedByUid: broker.uid, userUid: broker.uid,
    email: clientEmail, emailAddress: clientEmail, userEmail: clientEmail,
    claim: { stage: 'accept', step: 'offer_issued', waitingOn: 'customer', offers: [offer], history: [], outstandingDocuments: [] },
  });

  check('the sender reads the submission', (await call('GET', `/api/forms/motor-claims/${ref.id}`, broker.token)) === 200);
  check('a typed-in address does not read it', (await call('GET', `/api/forms/motor-claims/${ref.id}`, client.token)) === 403);
  const accept = await call('POST', `/api/claims/motor-claims/${ref.id}/offer/1/accept`, client.token, {});
  check('a typed-in address cannot accept the offer', accept === 403 || accept === 404, String(accept));

  // The same in reverse: a submission the client sent naming the broker's address.
  const own = await db.collection('motor-claims').add({ formType: 'Motor Claim', status: 'pending', submittedBy: clientEmail, submittedByUid: client.uid, email: brokerEmail });
  check('the client reads their own', (await call('GET', `/api/forms/motor-claims/${own.id}`, client.token)) === 200);
  check('the broker named in it does not', (await call('GET', `/api/forms/motor-claims/${own.id}`, broker.token)) === 403);

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
