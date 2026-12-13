// End-to-end checks for audit L-01 (the registration wall) against the local emulators only
// (demo project, fake data, example.com addresses; mail cannot leave, see make-emulator-env.sh).
// Run from the repo root: node --env-file=<backend.env> <this file>
// Ports come from the env file, so it also works with emulators on non-default ports.
const path = require('path');
const crypto = require('crypto');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');
const { getAuth } = req('firebase-admin/auth');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword, createUserWithEmailAndPassword, confirmPasswordReset } = req('firebase/auth');
const { getFirestore: clientDb, connectFirestoreEmulator, collection, query, where, getDocs, doc, getDoc } = req('firebase/firestore');

const PROJECT = process.env.GCLOUD_PROJECT || '';
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
if (!PROJECT.startsWith('demo-') || !FS_HOST || !AUTH_HOST) {
  console.error('Refusing to run: this script needs the emulator hosts and a demo-* project id.');
  process.exit(2);
}
const API = process.env.BACKEND_URL || `http://localhost:${process.env.PORT || 3002}`;
const PW = 'Wall-Test-Pass-1!';
const COLLECTION = 'motor-claims';

adminInit({ projectId: PROJECT });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

let n = 0;
function client() {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT, authDomain: 'localhost' }, `c${n++}`);
  const auth = clientAuth(app); connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true });
  const [host, port] = FS_HOST.split(':');
  const fs = clientDb(app); connectFirestoreEmulator(fs, host, Number(port));
  return { auth, fs };
}
const post = async (route, body, headers = {}) => {
  const res = await fetch(`${API}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const submitAsGuest = (email, name, extra = {}) => post('/api/submit-form', {
  formType: 'Motor Claim',
  formData: { policyNumber: `POL-${Date.now()}`, insuredName: name, email, ...extra },
  guest: { name, email },
});
const record = async (id) => (await db.collection(COLLECTION).doc(id).get()).data();
const authUser = (email) => getAuth().getUserByEmail(email).catch(() => null);
const exchange = async (user) => post('/api/exchange-token', { idToken: await user.getIdToken(true) });
const ownedInDashboard = async (c, email) => (await getDocs(query(collection(c.fs, COLLECTION), where('submittedBy', '==', email)))).size;
const denied = async (p) => { try { await p; return false; } catch (e) { return /permission/i.test(String(e.code || e.message)); } };
/** A link token we know, stored the way the backend stores one (hash only). */
async function knownLink(email, name) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.collection('guest-account-links').doc(crypto.createHash('sha256').update(token).digest('hex'))
    .set({ email, name, createdAt: Date.now(), expiresAt: Date.now() + 60_000 });
  return token;
}
const openLinks = async (email) => (await db.collection('guest-account-links').where('email', '==', email).get()).size;
/** The newest password-reset code the Auth emulator "emailed" to this address. */
async function resetCode(email) {
  const res = await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/oobCodes`);
  const codes = (await res.json()).oobCodes.filter((c) => c.email === email && c.requestType === 'PASSWORD_RESET');
  return codes[codes.length - 1]?.oobCode;
}

(async () => {
  const tag = Date.now();

  // ---------- 1. A guest can submit again and again; no account appears ----------
  const ada = `ada.${tag}@example.com`;
  const first = await submitAsGuest(ada, 'Ada Obi');
  const second = await submitAsGuest(ada, 'Ada Obi');
  check('first guest submission is accepted', first.status === 201, `status ${first.status}`);
  check('second guest submission with the same email is accepted (no 409)', second.status === 201, `status ${second.status} ${second.body.code || ''}`);
  check('no account was created for the guest', (await authUser(ada)) === null);
  const firstDoc = await record(first.body.documentId);
  check('the record keeps the typed email and name and has no owner', firstDoc.guestEmail === ada && firstDoc.guestName === 'Ada Obi' && firstDoc.submittedBy === null && firstDoc.submittedByUid === null, JSON.stringify({ by: firstDoc.submittedBy, uid: firstDoc.submittedByUid }));
  check('no answer was lost', firstDoc.insuredName === 'Ada Obi' && firstDoc.email === ada && Boolean(firstDoc.policyNumber) && Boolean(firstDoc.ticketId));

  // ---------- 2. An email that already has an account: same answer, nothing attached ----------
  const bola = `bola.${tag}@example.com`;
  const bolaUid = (await getAuth().createUser({ email: bola, password: PW, emailVerified: true })).uid;
  await db.collection('userroles').doc(bolaUid).set({ email: bola, role: 'default', name: 'Bola' });
  const known = await submitAsGuest(bola, 'Someone Else');
  const unknown = await submitAsGuest(`nobody.${tag}@example.com`, 'Someone Else');
  check('a guest using an existing account\'s email is accepted', known.status === 201, `status ${known.status}`);
  check('the reply does not say whether the email has an account', known.status === unknown.status
    && JSON.stringify(Object.keys(known.body).sort()) === JSON.stringify(Object.keys(unknown.body).sort()) && known.body.message === unknown.body.message);
  const gone = await post('/api/public/account-status', { email: bola });
  check('the "does this email have an account" endpoint is gone', gone.status !== 200 && gone.body.exists === undefined, `status ${gone.status}`);
  const knownDoc = await record(known.body.documentId);
  check('nothing is attached to the account until its owner signs in', knownDoc.submittedBy === null && knownDoc.submittedByUid === null);

  // ---------- 3. Registering someone's email does not hand over their forms ----------
  const squat = client();
  const squatter = (await createUserWithEmailAndPassword(squat.auth, ada, PW)).user; // open sign-up, email not proven
  await db.collection('userroles').doc(squatter.uid).set({ email: ada, role: 'default', name: 'Not Ada' });
  const squatLogin = await exchange(squatter);
  check('an unverified account with the guest\'s email can sign in', squatLogin.status === 200, `status ${squatLogin.status}`);
  check('...but the guest\'s forms are not attached to it', (await record(first.body.documentId)).submittedByUid === null);
  check('...its dashboard query finds none of them', (await ownedInDashboard(squat, ada)) === 0);
  check('...it cannot read the record directly', await denied(getDoc(doc(squat.fs, COLLECTION, first.body.documentId))));
  const viaApi = await fetch(`${API}/api/forms/${COLLECTION}/${first.body.documentId}`, { headers: { Authorization: `Bearer ${await squatter.getIdToken()}` } });
  check('...and the backend refuses it too, even though the form has the same email typed in', viaApi.status === 403, `status ${viaApi.status}`);

  // ---------- 4. Asking for an account link ----------
  const stranger = `stranger.${tag}@example.com`;
  const askStranger = await post('/api/public/guest-account', { email: stranger, name: 'X' });
  const askAda = await post('/api/public/guest-account', { email: ada, name: 'Ada Obi' });
  check('asking for a link answers the same for any email', askStranger.status === 200 && askAda.status === 200 && JSON.stringify(askStranger.body) === JSON.stringify(askAda.body));
  check('no link is made for an email with no guest form', (await openLinks(stranger)) === 0);
  check('a link is made for the guest', (await openLinks(ada)) === 1);
  check('asking for a link creates no account', (await authUser(stranger)) === null);

  // ---------- 5. Opening the link when an unverified account holds the email ----------
  const blocked = await post('/api/public/guest-account/confirm', { token: await knownLink(ada, 'Ada Obi') });
  check('the link sends the owner to choose a new password', blocked.status === 200 && blocked.body.next === 'set-password' && /oobCode=/.test(blocked.body.setPasswordUrl || ''), JSON.stringify(blocked.body).slice(0, 80));
  check('...and still attaches nothing to the unproven account', (await record(first.body.documentId)).submittedByUid === null);
  const realAda = client();
  await confirmPasswordReset(realAda.auth, await resetCode(ada), 'Ada-New-Pass-9!');
  const adaUser = (await signInWithEmailAndPassword(realAda.auth, ada, 'Ada-New-Pass-9!')).user;
  check('setting the password from the emailed link proves the email', adaUser.emailVerified === true);
  check('the old password no longer works', await signInWithEmailAndPassword(client().auth, ada, PW).then(() => false, () => true));
  await exchange(adaUser);
  const claimed = await record(first.body.documentId);
  check('after that sign-in both guest forms are in the account', claimed.submittedByUid === adaUser.uid && claimed.submittedBy === ada && (await record(second.body.documentId)).submittedByUid === adaUser.uid);
  check('...and the dashboard query finds them', (await ownedInDashboard(realAda, ada)) === 2);

  // ---------- 6. Opening the link with no account: the account is created then ----------
  const chi = `chi.${tag}@example.com`;
  const chiForm = await submitAsGuest(chi, 'Chi Eze');
  const token = await knownLink(chi, 'Chi Eze');
  const made = await post('/api/public/guest-account/confirm', { token });
  const chiUser = await authUser(chi);
  check('opening the link creates the account', made.status === 200 && made.body.next === 'set-password' && chiUser !== null && chiUser.emailVerified === true, JSON.stringify(made.body).slice(0, 80));
  check('the new account is an ordinary customer', (await db.collection('userroles').doc(chiUser.uid).get()).data()?.role === 'default');
  check('the guest\'s form is in the new account', (await record(chiForm.body.documentId)).submittedByUid === chiUser.uid);
  const again = await post('/api/public/guest-account/confirm', { token });
  check('the link works once', again.status === 400 && again.body.code === 'LINK_INVALID', `status ${again.status}`);
  const wrong = await post('/api/public/guest-account/confirm', { token: 'not-a-real-token' });
  check('a made-up link is refused', wrong.status === 400 && wrong.body.code === 'LINK_INVALID', `status ${wrong.status}`);
  const chiClient = client();
  await confirmPasswordReset(chiClient.auth, await resetCode(chi), 'Chi-New-Pass-9!');
  await signInWithEmailAndPassword(chiClient.auth, chi, 'Chi-New-Pass-9!');
  check('the new customer can sign in and see the form', (await ownedInDashboard(chiClient, chi)) === 1);

  // ---------- 7. A verified account: guest forms join it at sign-in, or by the link ----------
  const bolaClient = client();
  const bolaUser = (await signInWithEmailAndPassword(bolaClient.auth, bola, PW)).user;
  await exchange(bolaUser);
  check('a verified owner signing in gets the form sent with their email', (await record(known.body.documentId)).submittedByUid === bolaUid && (await ownedInDashboard(bolaClient, bola)) === 1);
  const later = await submitAsGuest(bola, 'Bola');
  const linked = await post('/api/public/guest-account/confirm', { token: await knownLink(bola, 'Bola') });
  check('the link on a verified account attaches the form and asks them to sign in', linked.status === 200 && linked.body.next === 'sign-in' && linked.body.setPasswordUrl === undefined
    && (await record(later.body.documentId)).submittedByUid === bolaUid, JSON.stringify(linked.body));
  check('their password was not touched', await signInWithEmailAndPassword(client().auth, bola, PW).then(() => true, () => false));

  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
