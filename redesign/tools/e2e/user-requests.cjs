// L-12: broker sign-ups and claimed roles are visible to super admins, and the role change decides
// the request (granted or declined). Emulators only: run with the backend env (see README).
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
const PW = 'User-Requests-Pass-1!';
adminInit({ projectId: 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

let n = 0;
async function tokenFor(email) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-nemforms', authDomain: 'localhost' }, `ur${n++}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, PW);
  return auth.currentUser.getIdToken();
}
async function api(method, route, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${API}${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const register = (email, userType) => api('POST', '/api/register', {
  body: { email, password: PW, displayName: `Requester ${email.split('@')[0]}`, dateOfBirth: '1990-01-01', userType },
});
const uidOf = async (email) => (await getAuth().getUserByEmail(email)).uid;

(async () => {
  const tag = Date.now();
  const mail = (name) => `${name}.${tag}@example.com`;

  const superEmail = mail('ur.super');
  const sup = await getAuth().createUser({ email: superEmail, password: PW });
  await db.collection('userroles').doc(sup.uid).set({ email: superEmail, name: 'UR Super', role: 'super admin' });
  await db.collection('users').doc(sup.uid).set({ email: superEmail, name: 'UR Super' });
  const superToken = await tokenFor(superEmail);

  let r = await register(mail('ur.grant'), 'broker');
  check('broker sign-up succeeds and says approval is pending', r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
  const grantUid = await uidOf(mail('ur.grant'));
  r = await register(mail('ur.decline'), 'broker');
  const declineUid = await uidOf(mail('ur.decline'));
  r = await register(mail('ur.plain'), 'regular');
  const plainUid = await uidOf(mail('ur.plain'));

  const grantRole = (await db.collection('userroles').doc(grantUid).get()).data();
  check('a broker sign-up starts with the default role', grantRole.role === 'default', grantRole.role);
  check('the broker request is stored as pending', grantRole.brokerRequest?.status === 'pending');

  r = await api('GET', '/api/users', { token: superToken });
  const listed = (r.body.data || []).find((u) => u.id === grantUid);
  check('L-12 /api/users shows self-registered users with their pending request', r.status === 200 && listed?.brokerRequest?.status === 'pending', `${r.status}`);

  r = await api('GET', `/api/users/list?pageSize=100&search=${encodeURIComponent(String(tag))}`, { token: superToken });
  const users = r.body.users || [];
  const byUid = Object.fromEntries(users.map((u) => [u.uid, u]));
  check('L-12 /api/users/list lists self-registered users', r.status === 200 && Boolean(byUid[plainUid]), `${r.status} ${users.length}`);
  check('L-12 /api/users/list returns requestedRole', byUid[grantUid]?.requestedRole === 'broker' && byUid[plainUid]?.requestedRole === null);
  const firstPlain = users.findIndex((u) => !u.requestedRole);
  const lastRequest = users.map((u) => Boolean(u.requestedRole)).lastIndexOf(true);
  check('pending requests are listed first', firstPlain === -1 || lastRequest < firstPlain, `${lastRequest} < ${firstPlain}`);
  check('/api/users/list says the person signed up themselves', byUid[plainUid]?.createdBy === 'Signed up');

  r = await api('PUT', `/api/users/${grantUid}/role`, { token: superToken, body: { role: 'broker' } });
  const granted = (await db.collection('userroles').doc(grantUid).get()).data();
  check('L-12 giving the broker role grants the request', r.status === 200 && granted.role === 'broker' && granted.brokerRequest?.status === 'granted' && granted.brokerRequest?.decidedBy === sup.uid, `${r.status} ${granted.brokerRequest?.status}`);

  r = await api('PUT', `/api/users/${declineUid}/role`, { token: superToken, body: { role: 'default' } });
  const declined = (await db.collection('userroles').doc(declineUid).get()).data();
  check('L-12 keeping the current role declines the request', r.status === 200 && declined.role === 'default' && declined.brokerRequest?.status === 'declined', `${r.status} ${declined.brokerRequest?.status}`);

  r = await api('GET', `/api/users/list?pageSize=100&search=${encodeURIComponent(String(tag))}`, { token: superToken });
  const after = Object.fromEntries((r.body.users || []).map((u) => [u.uid, u]));
  check('decided requests are no longer pending', after[grantUid]?.requestedRole === null && after[declineUid]?.requestedRole === null);

  const plainToken = await tokenFor(mail('ur.plain'));
  r = await api('GET', '/api/users/list', { token: plainToken });
  check('ordinary users cannot read the list', r.status === 403, `${r.status}`);

  const failed = results.filter((ok) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
