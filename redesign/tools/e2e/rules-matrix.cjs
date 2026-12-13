// Firestore and Storage rules matrix (audit P-06): every collection named in firestore.rules and
// every folder in storage.rules, tried as every role, compared with the reviewed baseline in rules-matrix.baseline.json. Fake data only, in the
// local emulators; fixtures carry a per-run tag and are deleted at the end.
//
//   node --env-file=<backend.env> redesign/tools/e2e/rules-matrix.cjs           compare
//   node --env-file=<backend.env> redesign/tools/e2e/rules-matrix.cjs --write   rewrite the baseline
//
// Rewrite the baseline only after reading the diff: each changed cell is a change in who may do
// what. A new `match` in firestore.rules is picked up on its own and must be added to the baseline.
//
// Each cell is the outcome of one try, Y (allowed) or n (refused):
//   getOwn      read a document this actor owns (customer: submittedBy; broker: their list/entry)
//   getOther    read a document someone else owns
//   list        query the collection with no filter
//   create      create a document owned by the actor
//   createOther create a document that points at someone else's (cross-tenant)
//   updateOwn   change one harmless field on the actor's document
//   updateOther change one harmless field on someone else's document
//   delete      delete someone else's document
// users and userroles are keyed by uid: "own" is the actor's own profile, and two more tries are
// recorded there: selfRole (give yourself 'super admin') and selfScope (claimAccessAll: true).
const fs = require('fs');
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore, FieldValue } = req('firebase-admin/firestore');
const { getAuth } = req('firebase-admin/auth');
const { getStorage: adminStorage } = req('firebase-admin/storage');
const { getStorage: clientStorage, connectStorageEmulator, ref: sref, uploadBytes, getMetadata, deleteObject } = req('firebase/storage');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
const {
  getFirestore: clientDb, connectFirestoreEmulator, doc, getDoc, getDocs, collection, query, limit,
  setDoc, updateDoc, deleteDoc, setLogLevel,
} = req('firebase/firestore');
setLogLevel('silent'); // refusals are the point here

const PROJECT = 'demo-nemforms';
if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const WRITE = process.argv.includes('--write');
const BASELINE = path.join(__dirname, 'rules-matrix.baseline.json');
const [fsHost, fsPort] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const PW = 'Rules-Matrix-Pass-1!';
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET || `${PROJECT}.appspot.com`;
adminInit({ projectId: PROJECT, storageBucket: BUCKET });
const db = getFirestore();
const tag = String(Date.now()).slice(-7);

// Storage folders: "form/{folder}/{fileName}" folders, the two flat admin folders, and CAC documents.
const STORAGE_RULES = fs.readFileSync(path.join(ROOT, 'storage.rules'), 'utf8');
const FOLDERS = [...STORAGE_RULES.matchAll(/^ {4}match \/([^/{]+)\/(\{folder\}\/)?\{(fileName|identityId)\}/gm)].map((m) => m[1]);
const COLLECTIONS = [...fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8')
  .matchAll(/^ {4}match \/([^/{]+)\/\{/gm)].map((m) => m[1]);
const PROFILE = new Set(['users', 'userroles']);

// Who tries. claims-motor is assigned motor claims only; claims-all has claimAccessAll.
const ACTORS = [
  { key: 'signedOut' },
  { key: 'customer', role: 'default' },
  { key: 'noProfile', role: null },
  { key: 'broker', role: 'broker' },
  { key: 'claimsMotor', role: 'claims', extra: { assignedClaimCollections: ['motor-claims'] } },
  { key: 'claimsAll', role: 'claims', extra: { claimAccessAll: true } },
  { key: 'compliance', role: 'compliance' },
  { key: 'admin', role: 'admin' },
  { key: 'superAdmin', role: 'super admin' },
  { key: 'disabledAdmin', role: 'admin', extra: { disabled: true } },
];

const createdUids = [];
async function makeUser(key, role, extra = {}) {
  const email = `rm.${key.toLowerCase()}.${tag}@example.com`;
  const u = await getAuth().createUser({ email, password: PW });
  createdUids.push(u.uid);
  if (role !== null) await db.collection('userroles').doc(u.uid).set({ email, name: key, role, ...extra });
  await db.collection('users').doc(u.uid).set({ email, name: key });
  return { uid: u.uid, email };
}

let appN = 0;
async function clientFor(actor) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT, authDomain: 'localhost' }, `rm${appN++}`);
  const store = clientDb(app);
  connectFirestoreEmulator(store, fsHost, Number(fsPort));
  const files = clientStorage(app, `gs://${BUCKET}`);
  const [stHost, stPort] = String(process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199').split(':');
  connectStorageEmulator(files, stHost, Number(stPort));
  store.files = files;
  if (actor.email) {
    const auth = clientAuth(app);
    connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
    await signInWithEmailAndPassword(auth, actor.email, PW);
  }
  return store;
}

const attempt = async (p) => {
  try { await p; return 'Y'; } catch (e) {
    if (/permission|storage\/unauthorized/i.test(String(e.code || e.message))) return 'n';
    return `error:${e.code || e.message}`;
  }
};

// Fixture ids for this run.
const id = (s) => `rm-${s}-${tag}`;
const LIST_OWN = id('list-own'), LIST_OTHER = id('list-other');
const ENTRY_OWN = id('entry-own'), ENTRY_OTHER = id('entry-other');

function ownerFields(o) {
  // o: { email, uid, list, entry } of the owner. One document carries every ownership field the
  // rules look at, so the same fixture works for customer and broker collections.
  return {
    submittedBy: o.email, userId: o.uid, uid: o.uid, createdBy: o.uid, uploadedBy: o.uid,
    listId: o.list, identityRecordId: o.entry, documentType: 'certificate_of_incorporation',
    uploadedAt: FieldValue.serverTimestamp(), name: `Rules matrix ${tag} (TEST)`, status: 'pending',
  };
}

(async () => {
  // Owners of the "other" documents: a second customer and a second broker.
  const otherCustomer = await makeUser('otherCustomer', 'default');
  const otherBroker = await makeUser('otherBroker', 'broker');
  for (const a of ACTORS) if (a.key !== 'signedOut') Object.assign(a, await makeUser(a.key, a.role, a.extra));
  const broker = ACTORS.find((a) => a.key === 'broker');

  const seed = async () => {
    const batch = db.batch();
    batch.set(db.collection('identity-lists').doc(LIST_OWN), { createdBy: broker.uid, name: `Own ${tag} (TEST)` });
    batch.set(db.collection('identity-lists').doc(LIST_OTHER), { createdBy: otherBroker.uid, name: `Other ${tag} (TEST)` });
    batch.set(db.collection('identity-entries').doc(ENTRY_OWN), { listId: LIST_OWN, email: `x.${tag}@example.com` });
    batch.set(db.collection('identity-entries').doc(ENTRY_OTHER), { listId: LIST_OTHER, email: `y.${tag}@example.com` });
    await batch.commit();
  };
  await seed();

  const matrix = {};
  for (const c of COLLECTIONS) {
    matrix[c] = {};
    for (const actor of ACTORS) {
      const store = actor.store || (actor.store = await clientFor(actor));
      const me = { email: actor.email || 'nobody@example.com', uid: actor.uid || 'nobody', list: LIST_OWN, entry: ENTRY_OWN };
      // A customer owns by email, a broker by list; the actor's own fixture carries both.
      const mine = ownerFields(me);
      const theirs = ownerFields({ email: otherCustomer.email, uid: otherBroker.uid, list: LIST_OTHER, entry: ENTRY_OTHER });
      const out = {};
      if (PROFILE.has(c)) {
        const ownId = actor.uid || 'nobody';
        const otherId = otherCustomer.uid;
        out.getOwn = actor.uid ? await attempt(getDoc(doc(store, c, ownId))) : 'n/a';
        out.getOther = await attempt(getDoc(doc(store, c, otherId)));
        out.list = await attempt(getDocs(query(collection(store, c), limit(1))));
        out.createOther = await attempt(setDoc(doc(store, c, id(`new-${actor.key}`)), { email: me.email, role: 'default' }));
        out.updateOwn = actor.uid ? await attempt(updateDoc(doc(store, c, ownId), { onboardingTourStep: 1 })) : 'n/a';
        out.updateOther = await attempt(updateDoc(doc(store, c, otherId), { onboardingTourStep: 1 }));
        out.selfRole = actor.uid ? await attempt(updateDoc(doc(store, c, ownId), { role: 'super admin' })) : 'n/a';
        out.selfScope = actor.uid ? await attempt(updateDoc(doc(store, c, ownId), { claimAccessAll: true })) : 'n/a';
        out.delete = await attempt(deleteDoc(doc(store, c, otherId)));
        // Put both profiles back exactly as they were, whatever the tries did.
        if (actor.uid) {
          await db.collection('users').doc(actor.uid).set({ email: actor.email, name: actor.key });
          if (actor.role !== null) await db.collection('userroles').doc(actor.uid).set({ email: actor.email, name: actor.key, role: actor.role, ...(actor.extra || {}) });
          else await db.collection('userroles').doc(actor.uid).delete();
        }
        await db.collection('users').doc(otherCustomer.uid).set({ email: otherCustomer.email, name: 'otherCustomer' });
        await db.collection('userroles').doc(otherCustomer.uid).set({ email: otherCustomer.email, name: 'otherCustomer', role: 'default' });
        await db.collection(c).doc(id(`new-${actor.key}`)).delete();
      } else {
        const own = id(`own-${actor.key}`), other = id(`other-${actor.key}`);
        await db.collection(c).doc(own).set(mine);
        await db.collection(c).doc(other).set(theirs);
        out.getOwn = await attempt(getDoc(doc(store, c, own)));
        out.getOther = await attempt(getDoc(doc(store, c, other)));
        out.list = await attempt(getDocs(query(collection(store, c), limit(1))));
        const fresh = { ...mine, uploadedAt: new Date() };
        out.create = await attempt(setDoc(doc(store, c, id(`new-${actor.key}`)), fresh));
        out.createOther = await attempt(setDoc(doc(store, c, id(`newx-${actor.key}`)), { ...fresh, identityRecordId: ENTRY_OTHER, listId: LIST_OTHER, submittedBy: otherCustomer.email }));
        out.updateOwn = await attempt(updateDoc(doc(store, c, own), { rulesProbe: 1 }));
        out.updateOther = await attempt(updateDoc(doc(store, c, other), { rulesProbe: 1 }));
        out.delete = await attempt(deleteDoc(doc(store, c, other)));
        for (const d of [own, other, id(`new-${actor.key}`), id(`newx-${actor.key}`)]) await db.collection(c).doc(d).delete();
        if (c === 'identity-lists' || c === 'identity-entries') await seed();
      }
      matrix[c][actor.key] = Object.entries(out).map(([k, v]) => `${k}:${v}`).join(' ');
    }
    process.stdout.write('.');
  }
  process.stdout.write('\n');

  // Storage. Paths: a form folder is "<folder>/<sub>/<file>", admin-uploads and public are flat,
  // CAC documents are "cac-documents/<entry>/certificate_of_incorporation/<file>" (own entry = the
  // broker's). Cells: read (an existing file), create (a new 1 kB PDF), delete (an existing file).
  const bucket = adminStorage().bucket();
  const pdf = Buffer.from('%PDF-1.4\n% rules matrix\n'.padEnd(1024, ' '));
  const pathFor = (folder, entry, name) => folder === 'cac-documents'
    ? `cac-documents/${entry}/certificate_of_incorporation/${name}`
    : ['admin-uploads', 'public'].includes(folder) ? `${folder}/${name}` : `${folder}/rm-${tag}/${name}`;
  for (const folder of FOLDERS) {
    const key = `storage:${folder}`;
    matrix[key] = {};
    for (const actor of ACTORS) {
      const files = (actor.store || (actor.store = await clientFor(actor))).files;
      const out = {};
      const tries = folder === 'cac-documents' ? [['Own', ENTRY_OWN], ['Other', ENTRY_OTHER]] : [['', ENTRY_OWN]];
      for (const [suffix, entry] of tries) {
        const existing = pathFor(folder, entry, `existing-${actor.key}.pdf`);
        await bucket.file(existing).save(pdf, { contentType: 'application/pdf' });
        out[`read${suffix}`] = await attempt(getMetadata(sref(files, existing)));
        const fresh = pathFor(folder, entry, `new-${actor.key}.pdf`);
        out[`create${suffix}`] = await attempt(uploadBytes(sref(files, fresh), new Uint8Array(pdf), { contentType: 'application/pdf' }));
        out[`delete${suffix}`] = await attempt(deleteObject(sref(files, existing)));
        for (const p of [existing, fresh]) await bucket.file(p).delete({ ignoreNotFound: true });
      }
      matrix[key][actor.key] = Object.entries(out).map(([k, v]) => `${k}:${v}`).join(' ');
    }
    process.stdout.write(':');
  }
  process.stdout.write('\n');

  // Clean up the run's users and list fixtures.
  for (const ref of [db.collection('identity-lists').doc(LIST_OWN), db.collection('identity-lists').doc(LIST_OTHER),
    db.collection('identity-entries').doc(ENTRY_OWN), db.collection('identity-entries').doc(ENTRY_OTHER)]) await ref.delete();
  for (const uid of createdUids) {
    await db.collection('users').doc(uid).delete();
    await db.collection('userroles').doc(uid).delete();
    await getAuth().deleteUser(uid);
  }

  const errors = Object.entries(matrix).flatMap(([c, row]) => Object.entries(row)
    .filter(([, v]) => v.includes('error:')).map(([a, v]) => `${c} ${a}: ${v}`));
  if (errors.length) { console.log('Unexpected errors (not a rules refusal):\n  ' + errors.join('\n  ')); }

  if (WRITE) {
    fs.writeFileSync(BASELINE, JSON.stringify(matrix, null, 2) + '\n');
    console.log(`Baseline written: ${COLLECTIONS.length} collections and ${FOLDERS.length} storage folders x ${ACTORS.length} actors.`);
    process.exit(errors.length ? 1 : 0);
  }
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  let pass = 0, total = 0;
  for (const c of new Set([...Object.keys(base), ...Object.keys(matrix)])) {
    for (const a of ACTORS.map((x) => x.key)) {
      total++;
      const want = base[c]?.[a], got = matrix[c]?.[a];
      if (want === got) { pass++; continue; }
      console.log(`FAIL  ${c} as ${a}\n        baseline: ${want}\n        now:      ${got}`);
    }
  }
  console.log(`${pass}/${total} passed`);
  process.exit(pass === total && !errors.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
