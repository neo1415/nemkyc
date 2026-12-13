// End-to-end checks for audit S-01 and S-03 against the local emulators (demo project, fake data).
// Run from the repo root: node --env-file=<backend.env> <this file>
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');
const { getAuth } = req('firebase-admin/auth');
const { getStorage: adminStorage } = req('firebase-admin/storage');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword, createUserWithEmailAndPassword } = req('firebase/auth');
const { getFirestore: clientDb, connectFirestoreEmulator, doc, setDoc } = req('firebase/firestore');
const { getStorage, connectStorageEmulator, ref, getBytes, uploadBytes } = req('firebase/storage');
const { encryptData } = require(path.join(ROOT, 'apps/backend/server-utils/encryption.cjs'));

const PROJECT = 'demo-nemforms';
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET;
// Ports come from the env file (defaults: backend 3002, Vite 5173, emulator defaults).
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
const PW = 'Critical-Test-Pass-1!';
adminInit({ projectId: PROJECT, storageBucket: BUCKET });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

let n = 0;
function client() {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT, storageBucket: BUCKET, authDomain: 'localhost' }, `c${n++}`);
  const auth = clientAuth(app); connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099'}`, { disableWarnings: true });
  const fs = clientDb(app); connectFirestoreEmulator(fs, '127.0.0.1', Number((process.env.FIRESTORE_EMULATOR_HOST || ':8080').split(':')[1]));
  const st = getStorage(app); connectStorageEmulator(st, '127.0.0.1', Number((process.env.FIREBASE_STORAGE_EMULATOR_HOST || ':9199').split(':')[1]));
  return { auth, fs, st };
}
async function makeUser(email, role) {
  const u = await getAuth().createUser({ email, password: PW });
  if (role) await db.collection('userroles').doc(u.uid).set({ email, role, name: email });
  return u.uid;
}
const denied = async (p) => { try { await p; return false; } catch (e) { return /permission|unauthorized|403/i.test(String(e.code || e.message)); } };
const allowed = async (p) => { try { await p; return true; } catch (e) { console.log('    unexpected:', e.code || e.message); return false; } };

(async () => {
  const tag = Date.now();

  // ---------- S-01: self-made broker ----------
  {
    const c = client();
    const cred = await createUserWithEmailAndPassword(c.auth, `free.${tag}@example.com`, PW);
    const uid = cred.user.uid;
    check('S-01 rules: a new account cannot write role "broker" into users/{uid}', await denied(setDoc(doc(c.fs, 'users', uid), { role: 'broker' })));
    check('S-01 rules: a new account cannot give itself claim access in userroles', await denied(setDoc(doc(c.fs, 'userroles', uid), { role: 'default', claimAccessAll: true })));
    check('S-01 rules: a plain users/{uid} profile still saves', await allowed(setDoc(doc(c.fs, 'users', uid), { name: 'Free', role: 'default' })));

    // A users doc claiming broker that predates the rule change (written with admin rights).
    await db.collection('users').doc(uid).set({ name: 'Free', role: 'broker' });
    const token = await cred.user.getIdToken();
    const r = await fetch(`${API}/api/exchange-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ idToken: token }) });
    const roles = (await db.collection('userroles').doc(uid).get()).data();
    check('S-01 server: exchange-token does not grant the claimed broker role', r.status < 500 && roles?.role === 'default', `status ${r.status}, role ${roles?.role}`);
    check('S-01 server: the claim is kept as a request for an admin', roles?.roleRequest?.role === 'broker' && roles?.brokerRequest?.status === 'pending');
  }

  // ---------- S-03: CAC documents ----------
  const brokerA = await makeUser(`broker.a.${tag}@example.com`, 'broker');
  const brokerB = await makeUser(`broker.b.${tag}@example.com`, 'broker');
  const staff = await makeUser(`compliance.${tag}@example.com`, 'compliance');
  const listA = (await db.collection('identity-lists').add({ name: 'A', createdBy: brokerA })).id;
  const listB = (await db.collection('identity-lists').add({ name: 'B', createdBy: brokerB })).id;
  const entryA = (await db.collection('identity-entries').add({ listId: listA, verificationType: 'CAC' })).id;
  const entryB = (await db.collection('identity-entries').add({ listId: listB, verificationType: 'CAC' })).id;
  const secret = Buffer.from(`%PDF-1.4 company B secret ${tag}`).toString('base64');
  async function putFile(entry, body) {
    const { encrypted, iv } = encryptData(body);
    const p = `cac-documents/${entry}/certificate_of_incorporation/doc_${tag}.pdf`;
    await adminStorage().bucket().file(p).save(Buffer.from(encrypted, 'base64'), { metadata: { contentType: 'application/pdf', metadata: { encrypted: 'true', iv } } });
    return { p, iv };
  }
  const fileA = await putFile(entryA, Buffer.from('%PDF-1.4 company A').toString('base64'));
  const fileB = await putFile(entryB, secret);

  const a = client();
  await signInWithEmailAndPassword(a.auth, `broker.a.${tag}@example.com`, PW);
  check('S-03 rules: broker A cannot read company B\'s CAC file', await denied(getBytes(ref(a.st, fileB.p))));
  check('S-03 rules: broker A cannot overwrite company B\'s CAC file', await denied(uploadBytes(ref(a.st, fileB.p), new Uint8Array([1, 2, 3]), { contentType: 'application/pdf' })));
  check('S-03 rules: broker A cannot add files under company B', await denied(uploadBytes(ref(a.st, `cac-documents/${entryB}/share_allotment/x.pdf`), new Uint8Array([1]), { contentType: 'application/pdf' })));
  check('S-03 rules: broker A can still read their own company\'s file', await allowed(getBytes(ref(a.st, fileA.p))));
  check('S-03 rules: broker A can still upload for their own company', await allowed(uploadBytes(ref(a.st, `cac-documents/${entryA}/share_allotment/new_${tag}.pdf`), new Uint8Array([37, 80, 68, 70]), { contentType: 'application/pdf' })));

  const s = client();
  await signInWithEmailAndPassword(s.auth, `compliance.${tag}@example.com`, PW);
  check('S-03 rules: compliance staff can still read any CAC file', await allowed(getBytes(ref(s.st, fileB.p))));

  const decrypt = async (who, body) => {
    const token = await who.auth.currentUser.getIdToken();
    const csrf = await fetch(`${API}/csrf-token`, { headers: { Authorization: `Bearer ${token}` } });
    const cookie = csrf.headers.get('set-cookie') || '';
    const { csrfToken } = await csrf.json().catch(() => ({}));
    const r = await fetch(`${API}/api/cac-documents/decrypt`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'CSRF-Token': csrfToken || '', Cookie: cookie.split(';')[0] }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const ciphertextB = (await adminStorage().bucket().file(fileB.p).download())[0].toString('base64');
  const r1 = await decrypt(a, { encryptedData: ciphertextB, iv: fileB.iv });
  check('S-03 server: decrypt no longer unlocks arbitrary ciphertext', r1.status === 400 && !r1.body.decrypted, `status ${r1.status}`);
  const r2 = await decrypt(a, { storagePath: fileB.p, iv: fileB.iv });
  check('S-03 server: broker A cannot decrypt company B\'s file by path', r2.status === 403 && !r2.body.decrypted, `status ${r2.status}`);
  const r3 = await decrypt(a, { storagePath: fileA.p, iv: fileA.iv });
  check('S-03 server: broker A can decrypt their own company\'s file', r3.status === 200 && Buffer.from(r3.body.decrypted || '', 'base64').toString().startsWith('%PDF-1.4 company A'), `status ${r3.status}`);
  const r4 = await decrypt(s, { storagePath: fileB.p });
  check('S-03 server: compliance can decrypt any company\'s file', r4.status === 200 && r4.body.decrypted === secret, `status ${r4.status}`);
  const r5 = await decrypt(a, { storagePath: `cac-documents/${entryA}/../${entryB}/certificate_of_incorporation/doc_${tag}.pdf` });
  check('S-03 server: path tricks are rejected', r5.status === 400, `status ${r5.status}`);

  const failed = results.filter(x => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
