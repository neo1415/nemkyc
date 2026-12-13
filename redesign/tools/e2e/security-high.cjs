// End-to-end checks for audit S-05, S-06, S-07, S-11, S-12 and S-19 against the local emulators
// (demo project, fake data): every attack is refused and every legitimate path still works.
// Run from the repo root, with the backend running on the same env file:
//   node --env-file=<backend.env> redesign/tools/e2e/security-high.cjs
// Emulator hosts and the backend port come from that env file (FIRESTORE_EMULATOR_HOST,
// FIREBASE_AUTH_EMULATOR_HOST, FIREBASE_STORAGE_EMULATOR_HOST, PORT), so it also runs on
// non-default ports.
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');
const { getAuth } = req('firebase-admin/auth');
const { getStorage: adminStorage } = req('firebase-admin/storage');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
const { getFirestore: clientDb, connectFirestoreEmulator, doc, getDoc, getDocs, collection, updateDoc, addDoc } = req('firebase/firestore');
const { getStorage, connectStorageEmulator, ref, getBytes } = req('firebase/storage');

const PROJECT = 'demo-nemforms';
if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET;
const API = `http://localhost:${process.env.PORT || 3002}`;
const [fsHost, fsPort] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const [stHost, stPort] = process.env.FIREBASE_STORAGE_EMULATOR_HOST.split(':');
const AUTH_URL = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;
const PW = 'Security-High-Pass-1!';

adminInit({ projectId: PROJECT, storageBucket: BUCKET });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let n = 0;
function client() {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT, storageBucket: BUCKET, authDomain: 'localhost' }, `c${n++}`);
  const auth = clientAuth(app); connectAuthEmulator(auth, AUTH_URL, { disableWarnings: true });
  const fs = clientDb(app); connectFirestoreEmulator(fs, fsHost, Number(fsPort));
  const st = getStorage(app); connectStorageEmulator(st, stHost, Number(stPort));
  return { auth, fs, st };
}
async function makeUser(email, profile) {
  const u = await getAuth().createUser({ email, password: PW });
  await db.collection('userroles').doc(u.uid).set({ email, name: email, ...profile });
  await db.collection('users').doc(u.uid).set({ email, name: email });
  return u.uid;
}
async function signIn(email) {
  const c = client();
  await signInWithEmailAndPassword(c.auth, email, PW);
  return c;
}
const denied = async (p) => { try { await p; return false; } catch (e) { return /permission|unauthorized|403/i.test(String(e.code || e.message)); } };
const allowed = async (p) => { try { await p; return true; } catch (e) { console.log('    unexpected:', e.code || e.message); return false; } };

async function api(method, route, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${API}${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const tokenOf = (c) => c.auth.currentUser.getIdToken();

(async () => {
  const tag = Date.now();
  const mail = (name) => `${name}.${tag}@example.com`;

  // ---------- fixtures ----------
  const superUid = await makeUser(mail('super'), { role: 'super admin' });
  const adminUid = await makeUser(mail('admin'), { role: 'admin' });
  await makeUser(mail('compliance'), { role: 'compliance' });
  await makeUser(mail('claims.motor'), { role: 'claims', assignedClaimCollections: ['motor-claims'], claimAccessAll: false });
  await makeUser(mail('claims.all'), { role: 'claims' });
  const victimUid = await makeUser(mail('victim'), { role: 'admin' });
  const demotedUid = await makeUser(mail('demoted'), { role: 'claims', claimAccessAll: true });
  const unitEmail = 'folahanoluwadaisi@nem-insurance.com';
  const existingUnit = await getAuth().getUserByEmail(unitEmail).catch(() => null);
  if (existingUnit) await getAuth().deleteUser(existingUnit.uid);
  await makeUser(unitEmail, { role: 'claims' });
  const customerUid = await makeUser(mail('customer'), { role: 'default' });
  await makeUser(mail('other.customer'), { role: 'default' });

  const motor = (await db.collection('motor-claims').add({ status: 'pending', submittedBy: mail('customer'), timestamp: new Date() })).id;
  const burglary = (await db.collection('burglary-claims').add({ status: 'pending', submittedBy: mail('customer'), timestamp: new Date() })).id;
  const kyc = (await db.collection('Individual-kyc-form').add({ status: 'pending', submittedBy: mail('customer'), timestamp: new Date() })).id;
  await db.collection('formSubmissions').add({ formType: 'Corporate NFIU', submittedAt: new Date() });
  await db.collection('sessions').doc(`s${tag}`).set({ uid: 'someone', expiresAt: Date.now() + 1e6 });
  await db.collection('eventLogs').doc(`e${tag}`).set({ action: 'login', rawIP: '203.0.113.9', ts: new Date() });
  const bucket = adminStorage().bucket();
  await bucket.file(`motor-claims/${tag}/photo.pdf`).save(Buffer.from('%PDF motor'), { contentType: 'application/pdf' });
  await bucket.file(`Individual-kyc-form/${tag}/id.pdf`).save(Buffer.from('%PDF kyc'), { contentType: 'application/pdf' });

  const sup = await signIn(mail('super'));
  const adm = await signIn(mail('admin'));
  const comp = await signIn(mail('compliance'));
  const cm = await signIn(mail('claims.motor'));
  const ca = await signIn(mail('claims.all'));
  const unit = await signIn(unitEmail);
  const cust = await signIn(mail('customer'));
  const other = await signIn(mail('other.customer'));

  // ---------- customers keep their own records ----------
  check('customers: an owner still reads their own claim and KYC', await allowed(getDoc(doc(cust.fs, 'motor-claims', motor))) && await allowed(getDoc(doc(cust.fs, 'Individual-kyc-form', kyc))));
  check('customers: another customer cannot', await denied(getDoc(doc(other.fs, 'motor-claims', motor))));
  check('customers: a user still saves their own tour progress', await allowed(updateDoc(doc(cust.fs, 'userroles', customerUid), { onboardingTourStep: 2 })));
  check('customers: a user cannot extend their own inactivity window', await denied(updateDoc(doc(cust.fs, 'userroles', customerUid), { lastActivity: Date.now() })));

  // ---------- S-06: Firestore and Storage rules ----------
  check('S-06 rules: a motor-only claims officer can read a motor claim', await allowed(getDoc(doc(cm.fs, 'motor-claims', motor))));
  check('S-06 rules: ...and still update it (tables that call updateDoc)', await allowed(updateDoc(doc(cm.fs, 'motor-claims', motor), { status: 'processing' })));
  check('S-06 rules: a motor-only claims officer cannot read a burglary claim', await denied(getDoc(doc(cm.fs, 'burglary-claims', burglary))));
  check('S-06 rules: ...nor update it', await denied(updateDoc(doc(cm.fs, 'burglary-claims', burglary), { status: 'approved' })));
  check('S-06 rules: a claims officer cannot read KYC submissions', await denied(getDoc(doc(ca.fs, 'Individual-kyc-form', kyc))));
  check('S-06 rules: a claims officer cannot list KYC submissions', await denied(getDocs(collection(ca.fs, 'Individual-kyc-form'))));
  check('S-06 rules: an unassigned claims officer still reads every claim type', await allowed(getDoc(doc(ca.fs, 'burglary-claims', burglary))));
  check('S-06 rules: a claim-unit admin (email routing) reads their unit', await allowed(getDoc(doc(unit.fs, 'motor-claims', motor))));
  check('S-06 rules: ...but not another unit', await denied(getDoc(doc(unit.fs, 'burglary-claims', burglary))));
  check('S-06 rules: compliance reads KYC', await allowed(getDoc(doc(comp.fs, 'Individual-kyc-form', kyc))));
  check('S-06 rules: compliance no longer reads claims', await denied(getDoc(doc(comp.fs, 'motor-claims', motor))));
  check('S-06 rules: admin reads claims and KYC', await allowed(getDoc(doc(adm.fs, 'motor-claims', motor))) && await allowed(getDoc(doc(adm.fs, 'Individual-kyc-form', kyc))));
  check('S-06 storage: motor officer reads a motor claim file', await allowed(getBytes(ref(cm.st, `motor-claims/${tag}/photo.pdf`))));
  check('S-06 storage: a claims officer cannot read KYC files', await denied(getBytes(ref(ca.st, `Individual-kyc-form/${tag}/id.pdf`))));
  check('S-06 storage: compliance reads KYC files, not claim files', await allowed(getBytes(ref(comp.st, `Individual-kyc-form/${tag}/id.pdf`))) && await denied(getBytes(ref(comp.st, `motor-claims/${tag}/photo.pdf`))));

  // ---------- S-06: /api/forms ----------
  const cmToken = await tokenOf(cm);
  let r = await api('GET', '/api/forms/Individual-kyc-form', { token: cmToken });
  check('S-06 api: claims officer cannot list KYC', r.status === 403, `status ${r.status}`);
  r = await api('GET', '/api/forms/burglary-claims', { token: cmToken });
  check('S-06 api: motor officer cannot list burglary claims', r.status === 403, `status ${r.status}`);
  r = await api('GET', '/api/forms/motor-claims', { token: cmToken });
  check('S-06 api: motor officer lists motor claims', r.status === 200 && Array.isArray(r.body.data), `status ${r.status}`);
  r = await api('GET', `/api/forms/Individual-kyc-form/${kyc}`, { token: cmToken });
  check('S-06 api: claims officer cannot open a KYC record', r.status === 403, `status ${r.status}`);
  r = await api('GET', `/api/forms/burglary-claims/${burglary}`, { token: cmToken });
  check('S-06 api: motor officer cannot open a burglary claim', r.status === 403, `status ${r.status}`);
  r = await api('GET', `/api/forms/motor-claims/${motor}`, { token: cmToken });
  check('S-06 api: motor officer opens a motor claim', r.status === 200 && r.body.id === motor, `status ${r.status}`);
  r = await api('POST', '/api/forms/multiple', { token: cmToken, body: { collections: ['motor-claims', 'Individual-kyc-form'] } });
  check('S-06 api: multi-collection read is scoped too', r.status === 403, `status ${r.status}`);
  r = await api('GET', '/api/forms/motor-claims', { token: await tokenOf(comp) });
  check('S-06 api: compliance cannot list claims', r.status === 403, `status ${r.status}`);
  r = await api('GET', '/api/forms/Individual-kyc-form', { token: await tokenOf(comp) });
  check('S-06 api: compliance lists KYC', r.status === 200, `status ${r.status}`);
  r = await api('DELETE', `/api/forms/motor-claims/${motor}`, { token: cmToken });
  check('S-06 api: claims officer cannot hard-delete', r.status === 403 && (await db.collection('motor-claims').doc(motor).get()).exists, `status ${r.status}`);
  r = await api('POST', `/api/claims/burglary-claims/${burglary}/transition`, { token: await tokenOf(comp), body: { step: 'registered' } });
  check('S-06 api: compliance cannot move claims', r.status === 403, `status ${r.status}`);
  r = await api('DELETE', `/api/forms/burglary-claims/${burglary}`, { token: await tokenOf(adm) });
  check('S-06 api: admin can still hard-delete', r.status === 200 && !(await db.collection('burglary-claims').doc(burglary).get()).exists, `status ${r.status}`);

  // ---------- S-07 ----------
  r = await api('POST', '/api/update-claim-status', { token: cmToken, body: { collectionName: 'motor-claims', documentId: motor, status: 'approved', approverUid: adminUid, comment: 'x' } });
  const motorDoc = (await db.collection('motor-claims').doc(motor).get()).data();
  check('S-07: /api/update-claim-status is gone and writes nothing', r.status === 404 && motorDoc.approvedBy === undefined, `status ${r.status}`);

  // ---------- S-11 ----------
  r = await api('POST', '/api/audit/form_view', { body: { formType: 'KYC', formVariant: 'individual', userId: adminUid } });
  check('S-11 api: anonymous audit entries are refused', r.status === 401 || r.status === 403, `status ${r.status}`);
  const before = Date.now();
  r = await api('POST', '/api/audit/form_view', { token: cmToken, body: { formType: `KYC-${tag}`, formVariant: 'individual', userId: adminUid, userRole: 'super admin' } });
  await sleep(300);
  const logged = (await db.collection('verification-audit-logs').where('formType', '==', `KYC-${tag}`).get()).docs.map((d) => d.data());
  check('S-11 api: the actor is the caller, not the body', r.status === 200 && logged.length === 1 && logged[0].userId !== adminUid && logged[0].userRole === 'claims', `status ${r.status}, ${JSON.stringify(logged.map((l) => [l.userId, l.userRole]))}`);
  r = await api('POST', '/api/audit/admin_action', { token: cmToken, body: { formType: 'x', submissionId: 'y', action: 'view' } });
  check('S-11 api: staff can log admin actions', r.status === 200, `status ${r.status}`);
  check('S-11 rules: clients cannot write audit-logs', await denied(addDoc(collection(adm.fs, 'audit-logs'), { action: 'forged', userId: superUid, at: before })));
  check('S-11 rules: clients cannot write CAC audit logs', await denied(addDoc(collection(adm.fs, 'cac-document-audit-logs'), { action: 'forged' })));
  check('S-11 rules: admins still read audit-logs', await allowed(getDocs(collection(adm.fs, 'audit-logs'))));

  // ---------- S-12 ----------
  check('S-12 rules: admin cannot read sessions', await denied(getDocs(collection(adm.fs, 'sessions'))));
  check('S-12 rules: admin cannot read eventLogs directly', await denied(getDocs(collection(adm.fs, 'eventLogs'))));
  check('S-12 rules: admin cannot read loginMetadata / verified-identities', await denied(getDocs(collection(adm.fs, 'loginMetadata'))) && await denied(getDocs(collection(adm.fs, 'verified-identities'))));
  check('S-12 rules: admin still reads formSubmissions (NFIU table)', await allowed(getDocs(collection(adm.fs, 'formSubmissions'))));
  check('S-12 rules: admin still reads userroles (user screens)', await allowed(getDocs(collection(sup.fs, 'userroles'))));

  // ---------- S-19 ----------
  r = await api('GET', '/api/events-logs?advanced=true', { token: cmToken });
  check('S-19: claims cannot request the advanced events log', r.status === 403, `status ${r.status}`);
  r = await api('GET', '/api/events-logs?advanced=true', { token: await tokenOf(adm) });
  check('S-19: admin cannot request it either', r.status === 403, `status ${r.status}`);
  // The events log is for admins and super admins only (route, menu and API agree).
  r = await api('GET', '/api/events-logs', { token: cmToken });
  check('S-19: claims staff cannot read the events log', r.status === 403, `status ${r.status}`);
  r = await api('GET', '/api/events-logs', { token: await tokenOf(adm) });
  check('S-19: admin sees the plain events log, without IPs', r.status === 200 && !JSON.stringify(r.body).includes('203.0.113.9'), `status ${r.status}`);
  r = await api('GET', `/api/events-logs/e${tag}`, { token: await tokenOf(adm) });
  check('S-19: event detail hides the raw IP from non-super-admins', r.status === 200 && r.body.rawIP === undefined, `status ${r.status}`);
  r = await api('GET', '/api/events-logs?advanced=true', { token: await tokenOf(sup) });
  check('S-19: super admin sees the advanced log', r.status === 200, `status ${r.status}`);

  // ---------- S-05 ----------
  const victim = await signIn(mail('victim'));
  const victimToken = await tokenOf(victim);
  const exRes = await fetch(`${API}/api/exchange-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' }, body: JSON.stringify({ idToken: victimToken }) });
  const exBody = await exRes.json().catch(() => ({}));
  // S-15: the session id is only in the httpOnly cookie, never in the JSON a script can read.
  check('S-15: the session id is not in the response body', exRes.status === 200 && exBody.sessionToken === undefined && !JSON.stringify(exBody).includes('sess'), `status ${exRes.status}`);
  const victimSession = (/(?:^|[;,]\s*)__session=([^;]+)/.exec(exRes.headers.get('set-cookie') || '') || [])[1];
  r = await api('GET', '/api/forms/motor-claims', { token: victimToken });
  const r2 = await api('GET', '/api/forms/motor-claims', { token: victimSession });
  check('S-05: before: the admin works with an ID token and with a session', r.status === 200 && r2.status === 200, `${r.status}/${r2.status}`);
  await sleep(1100); // revocation compares whole seconds
  r = await api('PUT', `/api/users/${victimUid}/status`, { token: await tokenOf(sup), body: { disabled: true } });
  check('S-05: super admin disables the account', r.status === 200, `status ${r.status}`);
  r = await api('GET', '/api/forms/motor-claims', { token: victimToken });
  check('S-05: the old ID token is refused', r.status === 401 || r.status === 403, `status ${r.status}`);
  r = await api('GET', '/api/forms/motor-claims', { token: victimSession });
  check('S-05: the old server session is refused', r.status === 401 || r.status === 403, `status ${r.status}`);
  const left = await db.collection('sessions').where('uid', '==', victimUid).get();
  check('S-05: no server session is left', left.empty, `${left.size} left`);
  check('S-05 rules: the disabled admin\'s token no longer reads claims', await denied(getDoc(doc(victim.fs, 'motor-claims', motor))));
  r = await api('PUT', `/api/users/${victimUid}/status`, { token: await tokenOf(sup), body: { disabled: false } });
  const reenabled = await signIn(mail('victim')).then(async (c) => api('GET', '/api/forms/motor-claims', { token: await tokenOf(c) })).catch((e) => ({ status: e.code }));
  check('S-05: re-enabling lets the user sign in and work again', r.status === 200 && reenabled.status === 200, `${r.status}/${reenabled.status}`);

  const demoted = await signIn(mail('demoted'));
  const demotedToken = await tokenOf(demoted);
  r = await api('GET', '/api/forms/motor-claims', { token: demotedToken });
  const okBefore = r.status === 200;
  await sleep(1100);
  r = await api('PUT', `/api/users/${demotedUid}/role`, { token: await tokenOf(sup), body: { role: 'default' } });
  const after = await api('GET', '/api/forms/motor-claims', { token: demotedToken });
  check('S-05: a role change ends the old token', okBefore && r.status === 200 && after.status === 401, `${r.status}/${after.status}`);

  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
