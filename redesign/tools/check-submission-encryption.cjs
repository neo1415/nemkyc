#!/usr/bin/env node
'use strict';

/**
 * End-to-end check of identity and bank number encryption on submissions, against the Firebase
 * Local Emulator Suite only (see EMULATOR.md). Run after the seed and after
 * `apps/backend/scripts/encrypt-submission-fields.cjs --apply`, with the backend running:
 *
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
 *   GCLOUD_PROJECT=demo-nemforms BACKEND_URL=http://localhost:3002 node redesign/tools/check-submission-encryption.cjs
 *
 * Checks the stored data (masks plus ciphertext), what each role gets from the API (lists masked,
 * one opened record decrypted for allowed staff and the owner, refused for anyone else), server
 * edits, a new submission, and the Firestore rules (browsers cannot update KYC/CDD/NFIU records).
 */

const path = require('node:path');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

const project = process.env.GCLOUD_PROJECT || '';
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST || !project.startsWith('demo-')) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const BACKEND = process.env.BACKEND_URL || 'http://localhost:3002';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const PASSWORD = process.env.SEED_PASSWORD || 'Emulator-Only-Pass-1!';
const USERS = {
  customer: 'adaeze.okafor@example.com',
  otherCustomer: 'new.customer@example.com',
  claimsMotor: 'emeka.nwosu.motor@example.com',
  compliance: 'fatima.bello.compliance@example.com',
  admin: 'ifeoma.chukwu.admin@example.com',
};

initializeApp({ projectId: project });
const db = getFirestore();
const MASKED = /^\*+.{0,4}$/;

let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures += 1;
};

const tokens = {};
async function token(email) {
  if (tokens[email]) return tokens[email];
  const r = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.idToken) throw new Error(`sign-in failed for ${email}`);
  tokens[email] = j.idToken;
  return j.idToken;
}
async function api(email, method, url, body) {
  const r = await fetch(BACKEND + url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token(email)}`, Origin: 'http://localhost:5173' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

async function main() {
  // A protected KYC record owned by the seed customer, and one that is not theirs.
  const kyc = await db.collection('Individual-kyc-form').get();
  const owned = kyc.docs.find((d) => d.data().submittedBy === USERS.customer && d.data().protectedAnswers);
  const anyKyc = owned || kyc.docs.find((d) => d.data().protectedAnswers);
  check(Boolean(anyKyc), 'a protected Individual KYC record exists (run the migration with --apply first)');
  if (!anyKyc) return;
  const stored = anyKyc.data();

  // 1. Stored data
  check(MASKED.test(String(stored.NIN)) && MASKED.test(String(stored.accountNumber)), 'stored record keeps NIN and account number only as masks');
  check(stored.protectedAnswers.v === 2 && stored.protectedAnswers.alg === 'A256GCM' && stored.protectedAnswers.kek === 'local:v1', 'envelope: v2, AES-256-GCM, key-encryption key recorded');
  check(!JSON.stringify(stored.protectedAnswers.paths).match(/\d{6,}/), 'protectedAnswers.paths holds key names only');

  // 2. Lists: masks only, no ciphertext
  const list = await api(USERS.compliance, 'GET', '/api/forms/Individual-kyc-form?limit=100');
  const row = (list.body.data || []).find((r) => r.id === anyKyc.id);
  check(list.status === 200 && row && MASKED.test(String(row.NIN)) && !('protectedAnswers' in row), 'paged list (compliance): masked NIN, no ciphertext');
  const multi = await api(USERS.compliance, 'POST', '/api/forms/multiple', { collections: ['corporate-kyc'] });
  const corp = (multi.body.data || [])[0];
  check(multi.status === 200 && corp && MASKED.test(String(corp.cacNumber)) && MASKED.test(String(corp.directors[0].BVNNumber)) && !('protectedAnswers' in corp),
    'multi-collection list (compliance): CAC and director BVN masked, no ciphertext');

  // 3. One record: decrypted for allowed staff, audit-logged
  const detail = await api(USERS.compliance, 'GET', `/api/forms/Individual-kyc-form/${anyKyc.id}`);
  check(detail.status === 200 && /^\d{11}$/.test(String(detail.body.NIN)) && !('protectedAnswers' in detail.body), 'record page (compliance): real NIN, no ciphertext');
  const admin = await api(USERS.admin, 'GET', `/api/forms/Individual-kyc-form/${anyKyc.id}`);
  check(admin.status === 200 && admin.body.NIN === detail.body.NIN, 'record page (admin): real NIN');
  const claims = await api(USERS.claimsMotor, 'GET', `/api/forms/Individual-kyc-form/${anyKyc.id}`);
  check(claims.status === 403, 'record page (motor claims officer): refused');
  const claimsList = await api(USERS.claimsMotor, 'GET', '/api/forms/Individual-kyc-form');
  check(claimsList.status === 403, 'list (motor claims officer): refused');

  // 4. Customer: their own record decrypted, another customer refused
  if (owned) {
    const mine = await api(USERS.customer, 'GET', `/api/forms/Individual-kyc-form/${owned.id}`);
    check(mine.status === 200 && /^\d{11}$/.test(String(mine.body.NIN)), 'customer opening their own record: real NIN');
  } else {
    console.log('SKIP  customer opening their own record (the seed gave the customer no Individual KYC record)');
  }
  const notMine = await api(USERS.otherCustomer, 'GET', `/api/forms/Individual-kyc-form/${anyKyc.id}`);
  check(notMine.status === 403, 'another customer: refused');
  const customerList = await api(USERS.customer, 'POST', '/api/forms/multiple', { collections: ['Individual-kyc-form'] });
  check(customerList.status === 403, 'customer cannot list a collection');

  // 5. Staff edit through the server re-encrypts
  const agents = (await db.collection('agentsCDD').get()).docs.find((d) => d.data().protectedAnswers);
  const newBvn = '22299988877';
  const edit = await api(USERS.compliance, 'PATCH', `/api/forms/agentsCDD/${agents.id}/answers`, { field: 'BVNNumber', value: newBvn });
  const afterEdit = (await db.collection('agentsCDD').doc(agents.id).get()).data();
  check(edit.status === 200 && afterEdit.BVNNumber === '*******8877' && !JSON.stringify(afterEdit).includes(newBvn), 'edit (compliance): stored as a mask, real value only encrypted');
  const reread = await api(USERS.compliance, 'GET', `/api/forms/agentsCDD/${agents.id}`);
  check(reread.body.BVNNumber === newBvn && reread.body.NINNumber && /^\d+$/.test(String(reread.body.NINNumber)), 'edit: the record decrypts with the new BVN and the other numbers intact');
  const plainEdit = await api(USERS.compliance, 'PATCH', `/api/forms/agentsCDD/${agents.id}/answers`, { field: 'firstName', value: 'Edited (TEST)' });
  check(plainEdit.status === 200 && (await db.collection('agentsCDD').doc(agents.id).get()).data().firstName === 'Edited (TEST)', 'edit of an ordinary answer (compliance) saved');
  for (const field of ['status', 'protectedAnswers', 'ticketId', 'submittedBy']) {
    const r = await api(USERS.compliance, 'PATCH', `/api/forms/agentsCDD/${agents.id}/answers`, { field, value: 'x' });
    check(r.status === 400, `edit of server-owned field "${field}": refused`);
  }
  const claimsEdit = await api(USERS.claimsMotor, 'PATCH', `/api/forms/agentsCDD/${agents.id}/answers`, { field: 'firstName', value: 'x' });
  check(claimsEdit.status === 403, 'edit (motor claims officer on a CDD record): refused');

  // 6. A new submission is stored encrypted
  const submit = await api(USERS.customer, 'POST', '/api/submit-form', {
    formType: 'Individual NFIU', userEmail: USERS.customer, idempotencyKey: `enc-check-${Date.now()}`,
    formData: { firstName: 'Check', lastName: 'Encryption (TEST)', email: USERS.customer, phone: '+2348000000000', NIN: '00000000099', BVN: '11111111199', accountNumber: '0123456789', bankName: 'Test Bank' },
  });
  check(submit.status === 201, `new submission accepted (${submit.status} ${submit.body.error || ''})`);
  if (submit.status === 201) {
    const saved = (await db.collection(submit.body.collectionName).doc(submit.body.documentId).get()).data();
    check(saved.NIN === '*******0099' && saved.BVN === '*******1199' && saved.accountNumber === '******6789' && saved.bankName === 'Test Bank'
      && !JSON.stringify(saved).match(/00000000099|11111111199|0123456789/), 'new submission: stored as masks, bank name unchanged, no real number anywhere');
    check(saved.identityCheck && saved.identityCheck.type === 'NIN', 'new submission: the server identity check still ran on the real NIN');
    const opened = await api(USERS.customer, 'GET', `/api/forms/${submit.body.collectionName}/${submit.body.documentId}`);
    check(opened.body.NIN === '00000000099' && opened.body.accountNumber === '0123456789', 'new submission: the customer sees their real numbers');
  }

  // 7. Firestore rules: a signed-in compliance browser cannot update a KYC record directly
  const { initializeApp: initClient } = require(path.resolve(__dirname, '../../node_modules/firebase/app'));
  const { getAuth, connectAuthEmulator, signInWithEmailAndPassword } = require(path.resolve(__dirname, '../../node_modules/firebase/auth'));
  const { getFirestore: getClientDb, connectFirestoreEmulator, doc, updateDoc, getDoc } = require(path.resolve(__dirname, '../../node_modules/firebase/firestore'));
  const app = initClient({ apiKey: 'fake-api-key', projectId: project, authDomain: `${project}.firebaseapp.com` }, 'rules-check');
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true });
  const cdb = getClientDb(app);
  const [fsHost, fsPort] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  connectFirestoreEmulator(cdb, fsHost, Number(fsPort));
  await signInWithEmailAndPassword(auth, USERS.compliance, PASSWORD);
  let refused = false;
  try { await updateDoc(doc(cdb, 'Individual-kyc-form', anyKyc.id), { NIN: '99999999999' }); } catch (e) { refused = e.code === 'permission-denied'; }
  check(refused, 'rules: compliance browser cannot update a KYC record directly');
  const direct = await getDoc(doc(cdb, 'Individual-kyc-form', anyKyc.id));
  check(MASKED.test(String(direct.data().NIN)), 'rules: a direct browser read sees only the mask');
  await auth.signOut();
}

main()
  .catch((error) => { console.error('Stopped:', error.message); failures += 1; })
  .finally(() => {
    console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
    process.exit(failures ? 1 : 0);
  });
