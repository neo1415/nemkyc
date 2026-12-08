// P-02: identity list entries are paged and counted by Firestore when there is no search, and
// search still matches any column. Emulators only: run with the backend env (see README).
const path = require('path');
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
const PW = 'Entries-Paging-Pass-1!';
adminInit({ projectId: 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

(async () => {
  const tag = Date.now();
  const email = `paging.admin.${tag}@example.com`;
  const u = await getAuth().createUser({ email, password: PW });
  await db.collection('userroles').doc(u.uid).set({ email, name: 'Paging Admin', role: 'admin' });
  const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-nemforms', authDomain: 'localhost' });
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, PW);
  const token = await auth.currentUser.getIdToken();
  const get = async (q) => {
    const r = await fetch(`${API}/api/identity/lists/${listId}/entries?${q}`, { headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN } });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  const list = await db.collection('identity-lists').add({ name: `Paging ${tag} (TEST)`, listType: 'individual', createdBy: u.uid, createdAt: Timestamp.now() });
  const listId = list.id;
  const batch = db.batch();
  for (let i = 0; i < 120; i++) {
    batch.set(db.collection('identity-entries').doc(), {
      listId, email: `row${i}.${tag}@example.com`, status: i < 30 ? 'verified' : 'pending',
      data: { Name: `Row ${i} (TEST)`, Town: i === 77 ? 'Ogbomosho' : 'Ibadan', NIN: '12345678901' },
      createdAt: Timestamp.fromMillis(1_700_000_000_000 + i * 1000),
    });
  }
  await batch.commit();

  let r = await get('page=1&limit=50');
  check('page 1 has 50 entries and the real total', r.status === 200 && r.body.entries?.length === 50 && r.body.total === 120 && r.body.totalPages === 3, `${r.status} ${r.body.entries?.length} ${r.body.total}`);
  check('newest first', r.body.entries?.[0]?.data?.Name === 'Row 119 (TEST)', r.body.entries?.[0]?.data?.Name);
  check('identity numbers stay masked', r.body.entries?.every((e) => !String(e.data?.NIN).includes('12345678901')));
  r = await get('page=3&limit=50');
  check('the last page has the rest', r.body.entries?.length === 20 && r.body.entries?.[19]?.data?.Name === 'Row 0 (TEST)', `${r.body.entries?.length}`);
  r = await get('status=verified&limit=50');
  check('the status filter counts only matching entries', r.body.total === 30 && r.body.entries?.length === 30, `${r.body.total}`);
  r = await get('search=ogbomosho');
  check('search still matches any column', r.body.total === 1 && r.body.entries?.[0]?.data?.Name === 'Row 77 (TEST)', `${r.body.total}`);
  r = await get(`search=row5.${tag}`);
  check('search matches the email', r.body.total === 1, `${r.body.total}`);

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
