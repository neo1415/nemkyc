// End-to-end checks for audit S-17 against the local emulators (demo project, fake data):
// identity lists and entries, and remediation batches and records, are written only by the
// backend. The browser can still read what it may read; it can no longer write any of them.
// Run from the repo root: node --env-file=<backend.env> redesign/tools/e2e/identity-rules.cjs
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');
const { getAuth } = req('firebase-admin/auth');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
const { getFirestore: clientDb, connectFirestoreEmulator, doc, getDoc, getDocs, collection, query, where, updateDoc, addDoc, deleteDoc, setLogLevel } = req('firebase/firestore');
setLogLevel('silent'); // refused writes are expected here

const PROJECT = 'demo-nemforms';
if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const [fsHost, fsPort] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const PW = 'Identity-Rules-Pass-1!';
adminInit({ projectId: PROJECT });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const denied = async (p) => { try { await p; return false; } catch (e) { return /permission/i.test(String(e.code || e.message)); } };
const allowed = async (p) => { try { await p; return true; } catch (e) { console.log('    unexpected:', e.code || e.message); return false; } };

let n = 0;
async function as(email, role) {
  const u = await getAuth().createUser({ email, password: PW });
  await db.collection('userroles').doc(u.uid).set({ email, name: email, role });
  await db.collection('users').doc(u.uid).set({ email, name: email });
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT, authDomain: 'localhost' }, `ir${n++}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  const fs = clientDb(app);
  connectFirestoreEmulator(fs, fsHost, Number(fsPort));
  await signInWithEmailAndPassword(auth, email, PW);
  return { uid: u.uid, fs };
}

(async () => {
  const tag = Date.now();
  const broker = await as(`rules.broker.${tag}@example.com`, 'broker');
  const admin = await as(`rules.admin.${tag}@example.com`, 'admin');

  const ownList = (await db.collection('identity-lists').add({ name: `Own ${tag} (TEST)`, createdBy: broker.uid, verifiedCount: 0 })).id;
  const otherList = (await db.collection('identity-lists').add({ name: `Other ${tag} (TEST)`, createdBy: 'someone-else', verifiedCount: 0 })).id;
  const ownEntry = (await db.collection('identity-entries').add({ listId: ownList, status: 'link_sent', email: `c.${tag}@example.com` })).id;
  const otherEntry = (await db.collection('identity-entries').add({ listId: otherList, status: 'link_sent', email: `d.${tag}@example.com` })).id;
  const batch = (await db.collection('remediation-batches').add({ name: `Rules ${tag} (TEST)`, verifiedCount: 0 })).id;
  const record = (await db.collection('remediation-records').add({ batchId: batch, status: 'email_sent' })).id;

  // Reads that must keep working.
  check('a broker still reads their own list', await allowed(getDoc(doc(broker.fs, 'identity-lists', ownList))));
  check('a broker still reads entries of their own list', await allowed(getDocs(query(collection(broker.fs, 'identity-entries'), where('listId', '==', ownList)))));
  check('admin still reads remediation records', await allowed(getDoc(doc(admin.fs, 'remediation-records', record))));
  check("a broker still cannot read another broker's entry", await denied(getDoc(doc(broker.fs, 'identity-entries', otherEntry))));

  // S-17: writes from the browser are refused.
  check("S-17 a broker cannot add an entry to someone else's list", await denied(addDoc(collection(broker.fs, 'identity-entries'), { listId: otherList, status: 'verified' })));
  check('S-17 a broker cannot add an entry to their own list from the browser', await denied(addDoc(collection(broker.fs, 'identity-entries'), { listId: ownList, status: 'pending' })));
  check('S-17 a broker cannot mark their own entry verified', await denied(updateDoc(doc(broker.fs, 'identity-entries', ownEntry), { status: 'verified', verifiedAt: new Date() })));
  check('S-17 a broker cannot replace the link token', await denied(updateDoc(doc(broker.fs, 'identity-entries', ownEntry), { token: 'chosen-token' })));
  check('S-17 a broker cannot delete an entry from the browser', await denied(deleteDoc(doc(broker.fs, 'identity-entries', ownEntry))));
  check('S-17 a broker cannot change their list counters', await denied(updateDoc(doc(broker.fs, 'identity-lists', ownList), { verifiedCount: 999 })));
  check('S-17 a broker cannot give their list to someone else', await denied(updateDoc(doc(broker.fs, 'identity-lists', ownList), { createdBy: 'someone-else' })));
  check('S-17 a broker cannot create a list from the browser', await denied(addDoc(collection(broker.fs, 'identity-lists'), { name: 'x', createdBy: broker.uid })));
  check('admin cannot write identity entries from the browser either', await denied(updateDoc(doc(admin.fs, 'identity-entries', ownEntry), { status: 'verified' })));
  check('admin cannot change a remediation record from the browser', await denied(updateDoc(doc(admin.fs, 'remediation-records', record), { status: 'approved' })));
  check('admin cannot change remediation batch counters from the browser', await denied(updateDoc(doc(admin.fs, 'remediation-batches', batch), { verifiedCount: 5 })));

  const entryNow = (await db.collection('identity-entries').doc(ownEntry).get()).data();
  check('the entry is unchanged', entryNow.status === 'link_sent' && !entryNow.token);

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
