// S-16: the server checks the current password, ends other sessions after a change, enforces the
// temporary-password expiry, and users cannot clear their own forced-change flag.
// Emulators only: run with the backend env (see README).
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore, Timestamp } = req('firebase-admin/firestore');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
const { getFirestore: clientDb, connectFirestoreEmulator, doc, updateDoc } = req('firebase/firestore');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
adminInit({ projectId: 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

let n = 0;
async function signIn(email, password) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-nemforms', authDomain: 'localhost' }, `pw${n++}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  const fs = clientDb(app);
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  connectFirestoreEmulator(fs, host, Number(port));
  await signInWithEmailAndPassword(auth, email, password);
  return { auth, fs, token: await auth.currentUser.getIdToken() };
}
async function exchange(token) {
  const r = await fetch(`${API}/api/exchange-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ idToken: token }) });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body, session: (/(?:^|[;,]\s*)__session=([^;]+)/.exec(r.headers.get('set-cookie') || '') || [])[1] };
}
async function changePassword(session, currentPassword, newPassword) {
  const r = await fetch(`${API}/api/users/change-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: `__session=${session}` },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function sessionWorks(session) {
  const r = await fetch(`${API}/api/support-tickets/mine`, { headers: { Origin: ORIGIN, Cookie: `__session=${session}` } });
  return r.status === 200;
}

(async () => {
  const tag = Date.now();
  const email = `pw.change.${tag}@example.com`;
  const temp = 'Temp-Pass-1234!';
  const next = 'New-Strong-Pass-5678!';
  const u = await getAuth().createUser({ email, password: temp });
  await db.collection('userroles').doc(u.uid).set({ email, name: 'PW Change', role: 'default' });
  await db.collection('users').doc(u.uid).set({ email, mustChangePassword: true, temporaryPasswordExpiresAt: Timestamp.fromMillis(Date.now() + 3600e3) });

  const c = await signIn(email, temp);
  const denied = await updateDoc(doc(c.fs, 'users', u.uid), { mustChangePassword: false }).then(() => false, () => true);
  check('S-16 a user cannot clear their own forced password change', denied);
  const allowed = await updateDoc(doc(c.fs, 'users', u.uid), { tourCompleted: true }).then(() => true, () => false);
  check('a user can still update their other fields', allowed);

  const a = await exchange(c.token);
  const b = await exchange(c.token);
  check('two sessions open', a.status === 200 && b.status === 200 && a.session && b.session && a.session !== b.session, `${a.status}/${b.status}`);

  let r = await changePassword(a.session, 'Wrong-Pass-0000!', next);
  check('S-16 a wrong current password is refused', r.status === 400 && r.body.code === 'CURRENT_PASSWORD_WRONG', `${r.status} ${r.body.code}`);
  r = await changePassword(a.session, temp, next);
  check('the right current password changes it', r.status === 200, `${r.status} ${JSON.stringify(r.body)}`);
  check('S-16 the session that changed it keeps working', await sessionWorks(a.session));
  check('S-16 the other session is ended', !(await sessionWorks(b.session)));
  const after = (await db.collection('users').doc(u.uid).get()).data();
  check('the forced-change flag and the expiry are cleared', after.mustChangePassword === false && after.temporaryPasswordExpiresAt === undefined);
  const again = await signIn(email, next).then(() => true, () => false);
  check('the new password signs in', again);

  const email2 = `pw.expired.${tag}@example.com`;
  const u2 = await getAuth().createUser({ email: email2, password: temp });
  await db.collection('userroles').doc(u2.uid).set({ email: email2, name: 'PW Expired', role: 'default' });
  await db.collection('users').doc(u2.uid).set({ email: email2, mustChangePassword: true, temporaryPasswordExpiresAt: Timestamp.fromMillis(Date.now() - 60e3) });
  const c2 = await signIn(email2, temp);
  const ex = await exchange(c2.token);
  check('S-16 an expired temporary password gets no session', ex.status === 403 && ex.body.code === 'TEMPORARY_PASSWORD_EXPIRED' && !ex.session, `${ex.status} ${ex.body.code}`);

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
