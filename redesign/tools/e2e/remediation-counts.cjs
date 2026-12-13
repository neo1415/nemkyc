// End-to-end checks for remediation batch counters and resend, against the local emulators and
// the backend (fake data only). Staff approving or rejecting a record must move it between the
// batch counters (it used to drop out of all of them), and resending a link must give a customer
// who used all three tries a link that works.
// Run from the repo root: node --env-file=<backend.env> redesign/tools/e2e/remediation-counts.cjs
const path = require('path');
const crypto = require('crypto');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore, Timestamp } = req('firebase-admin/firestore');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
const PW = 'Remediation-Counts-Pass-1!';
adminInit({ projectId: 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

async function api(method, route, token, body) {
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${API}${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const counts = async (batchId) => {
  const d = (await db.collection('remediation-batches').doc(batchId).get()).data();
  return ['verifiedCount', 'failedCount', 'reviewRequiredCount', 'emailSentCount', 'pendingCount'].map((k) => d[k] || 0).join('/');
};

(async () => {
  const tag = Date.now();
  const email = `remediation.admin.${tag}@example.com`;
  const u = await getAuth().createUser({ email, password: PW });
  await db.collection('userroles').doc(u.uid).set({ email, name: email, role: 'admin' });
  const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-nemforms', authDomain: 'localhost' }, `r${tag}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, PW);
  const token = await auth.currentUser.getIdToken();

  const batchId = (await db.collection('remediation-batches').add({
    name: `Counts e2e ${tag} (TEST)`, status: 'in_progress', totalRecords: 3, expirationDays: 7,
    // Deliberately wrong counters, as old batches have.
    verifiedCount: 0, failedCount: 0, reviewRequiredCount: 9, emailSentCount: 9, pendingCount: 0,
    createdAt: Timestamp.now(),
  })).id;
  const record = (status, extra = {}) => db.collection('remediation-records').add({
    batchId, status, email: `customer.${tag}@example.com`, policyNumber: `POL/R/${tag}`, customerName: 'Test Customer (TEST)', identityType: 'individual',
    token: crypto.randomBytes(32).toString('base64url'), tokenExpiresAt: Timestamp.fromDate(new Date(Date.now() + 86400000)),
    verificationAttempts: 0, createdAt: Timestamp.now(), ...extra,
  });
  const review = await record('review_required');
  const review2 = await record('review_required');
  const lockedOut = await record('verification_failed', { verificationAttempts: 3 });

  // verified/failed/review/emailSent/pending
  let r = await api('PATCH', `/api/remediation/records/${review.id}`, token, { status: 'approved', reviewComment: 'Spelling (TEST)' });
  check('staff can approve a record', r.status === 200, String(r.status));
  check('an approved record counts as confirmed and leaves "needs review"', await counts(batchId) === '1/1/1/0/0', await counts(batchId));

  r = await api('PATCH', `/api/remediation/records/${review2.id}`, token, { status: 'rejected', reviewComment: 'Different person (TEST)' });
  check('a rejected record counts as did not match', r.status === 200 && await counts(batchId) === '1/2/0/0/0', await counts(batchId));

  const before = (await lockedOut.get()).data().token;
  r = await api('POST', `/api/remediation/records/${lockedOut.id}/resend`, token);
  const after = (await lockedOut.get()).data();
  check('resend works', r.status === 200, String(r.status));
  check('resend gives the customer three fresh tries', after.verificationAttempts === 0, String(after.verificationAttempts));
  check('resend replaces the link', after.token && after.token !== before);
  check('the resent record leaves "did not match"', await counts(batchId) === '1/1/0/0/1', await counts(batchId));
  const open = await fetch(`${API}/api/remediation/verify/${after.token}`, { headers: { Origin: ORIGIN } });
  const openBody = await open.json().catch(() => ({}));
  check('the new link opens for the customer', open.status === 200 && openBody.valid !== false, `${open.status} ${JSON.stringify(openBody).slice(0, 100)}`);
  const shown = JSON.stringify(openBody);
  check('S-18 the link shows the first name only, no surname or email', openBody.record?.customerName === 'Test' && !shown.includes('Customer (TEST)') && !shown.includes('example.com'), shown.slice(0, 160));
  check('S-18 the link shows the policy by its last four characters', openBody.record?.policyEnding === String(tag).slice(-4) && !shown.includes(`POL/R/${tag}`));
  check('the link reports three tries left after a resend', openBody.record?.attemptsRemaining === 3);

  // Deleting a batch hides it and stops the links already sent.
  const waiting = await record('email_sent');
  const waitingToken = (await waiting.get()).data().token;
  r = await api('DELETE', `/api/remediation/batches/${batchId}`, token);
  check('staff can delete a batch', r.status === 200, String(r.status));
  const listed = await api('GET', '/api/remediation/batches', token);
  check('a deleted batch is no longer listed', listed.status === 200 && !(listed.body.batches || []).some((b) => b.id === batchId));
  const dead = await (await fetch(`${API}/api/remediation/verify/${waitingToken}`, { headers: { Origin: ORIGIN } })).json().catch(() => ({}));
  check("a deleted batch's links stop working", dead.valid === false && dead.expired === true, JSON.stringify(dead).slice(0, 100));

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
