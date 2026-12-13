// Encrypted cloud drafts and the retention clean-up, end to end on the local emulators:
//   1. a signed-in customer types a NIN; the stored draft has no readable answer (Firestore read directly)
//   2. a second browser context resumes it from the dashboard with the answers
//   3. submitting a claim deletes its draft, and marks its photo as attached
//   4. the clean-up job removes an expired draft (and keeps a current one)
//   5. the job removes an unattached upload older than 7 days, keeps an attached one and a file
//      uploaded before the upload registry existed
// Fake data only; mail is suppressed by the env file.
//
//   NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/drafts-retention.cjs <shots-dir>
//
// Needs the backend on PORT and Vite on FRONTEND_URL (both from the env file), the seed, and the
// Smart claims on the form engine (the default).
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore, Timestamp } = req('firebase-admin/firestore');
const { getAuth } = req('firebase-admin/auth');
const { getStorage } = req('firebase-admin/storage');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
const { decryptData } = require(path.join(ROOT, 'apps/backend/server-utils/encryption.cjs'));
const uploads = require(path.join(ROOT, 'apps/backend/server-utils/uploadRegistry.cjs'));
const retention = require(path.join(ROOT, 'apps/backend/server-utils/retentionCleanup.cjs'));

const PROJECT = 'demo-nemforms';
if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const OUT = process.argv[2];
if (!OUT) { console.error('Usage: drafts-retention.cjs <shots-dir>'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });

const SITE = process.env.FRONTEND_URL || 'http://localhost:5173';
const API = `http://localhost:${process.env.PORT || 3002}`;
const TAG = String(Date.now()).slice(-6);
const PASS = 'Drafts-Retention-Pass-1!';
const NIN = `9${TAG}0123`.slice(0, 11);
const DAY = 24 * 60 * 60 * 1000;
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET || `${PROJECT}.appspot.com`;

adminInit({ projectId: PROJECT, storageBucket: BUCKET });
const db = getFirestore();
const bucket = getStorage().bucket();
const results = [];
const check = (name, ok, detail = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const createdUsers = [];

async function makeCustomer(email, name) {
  const u = await getAuth().createUser({ email, password: PASS, displayName: name, emailVerified: true });
  createdUsers.push(u.uid);
  const now = new Date();
  await db.collection('userroles').doc(u.uid).set({ email, name, role: 'default', notificationPreference: 'email', disabled: false, dateCreated: now, dateModified: now });
  await db.collection('users').doc(u.uid).set({ uid: u.uid, email, name, displayName: name, role: 'default', mustChangePassword: false, createdAt: now, updatedAt: now, onboardingTourCompleted: true, brokerTourCompleted: true });
  return { uid: u.uid, email };
}

let appN = 0;
async function idToken(email) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT }, `dr${appN++}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, PASS);
  return auth.currentUser.getIdToken();
}

/** A call with the sign-in token and a CSRF token (changes need one). */
async function api(method, route, token, body) {
  const csrf = await fetch(`${API}/csrf-token`, { headers: { Origin: SITE } });
  const cookie = (csrf.headers.get('set-cookie') || '').split(';')[0];
  const { csrfToken } = await csrf.json();
  const r = await fetch(`${API}${route}`, {
    method,
    headers: { Origin: SITE, Cookie: cookie, 'CSRF-Token': csrfToken, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

async function upload(bytes, type, name, folder) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type }), name);
  form.append('path', folder);
  const r = await fetch(`${API}/api/public/upload`, { method: 'POST', headers: { Origin: SITE }, body: form });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

async function signInAs(page, email) {
  await page.goto(`${SITE}/signin`);
  await page.fill('#email', email);
  await page.fill('#password', PASS);
  await page.getByRole('button', { name: /sign in/i }).first().click();
  await page.waitForURL((u) => !/signin/.test(u.pathname), { timeout: 60000 });
}

async function waitFor(fn, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value || Date.now() > end) return value;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

/** Runs one clean-up as the backend job does (retrying while the server's own run holds the lease). */
async function runJob(now = Date.now()) {
  for (let i = 0; i < 20; i++) {
    const summary = await retention.runCleanup({ db, bucket, Timestamp, now, env: { CLEANUP_JOB: 'on' }, holder: `e2e-${TAG}`, log: () => {} });
    if (summary.ran) return summary;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('the clean-up lease never came free');
}

const draftRef = (uid, key) => db.collection('form-drafts').doc(`${uid}__${key}`);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
const engineControl = (page, key) => page.locator(`[data-field="${key}"]`).locator('input, textarea, select').first();
const exists = async (objectName) => (await bucket.file(objectName).exists())[0];

(async () => {
  const browser = await chromium.launch();
  try {
    const ada = await makeCustomer(`dr.ada.${TAG}@example.com`, 'Adaeze Okafor (TEST)');
    const token = await idToken(ada.email);

    // 1. Typing a NIN saves an encrypted draft.
    console.log('\n# Encrypted draft');
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    await signInAs(phone, ada.email);
    await phone.goto(`${SITE}/kyc/individual`);
    await phone.locator('input[name="firstName"]').first().waitFor({ timeout: 60000 });
    await phone.locator('input[name="firstName"]').first().fill(`Adaeze${TAG}`);
    await phone.locator('input[name="NIN"]').first().fill(NIN);
    const stored = await waitFor(async () => {
      const d = (await draftRef(ada.uid, 'individualKYC').get()).data();
      if (!d?.answers) return null;
      return decryptData(d.answers.encrypted, d.answers.iv, { audit: false }).includes(NIN) ? d : null;
    }, 30000);
    check('the draft reaches the account', Boolean(stored));
    const text = JSON.stringify(stored || {});
    check('the stored document has no plaintext NIN or name', stored && !text.includes(NIN) && !text.includes(`Adaeze${TAG}`));
    check('answers are AES-GCM ciphertext with an IV; no plain values field', stored && typeof stored.answers.encrypted === 'string' && typeof stored.answers.iv === 'string' && !('values' in stored) && stored.version === 3);
    check('the draft expires 30 days after the save', stored && Math.abs(stored.expireAt.toMillis() - Date.now() - 30 * DAY) < 60 * 60 * 1000);
    await shot(phone, 'retention-1-typed');

    // 2. A second browser context resumes it.
    console.log('\n# Resume on another device');
    const desk = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await signInAs(desk, ada.email);
    await desk.goto(`${SITE}/dashboard`);
    await desk.getByTestId('draft-row').first().waitFor({ timeout: 20000 });
    check('the dashboard says how long unfinished forms are kept', /Unfinished forms are kept for 30 days\./.test(await desk.getByTestId('drafts-retention').innerText()));
    await shot(desk, 'retention-2-dashboard');
    await desk.getByTestId('draft-continue').first().click();
    await desk.locator('input[name="NIN"]').first().waitFor({ timeout: 30000 });
    check('Continue in a second browser fills the NIN back in', (await desk.locator('input[name="NIN"]').first().inputValue()) === NIN);
    check('and the name', (await desk.locator('input[name="firstName"]').first().inputValue()) === `Adaeze${TAG}`);
    await phone.context().close();

    // 3. Submitting deletes the draft; the photo sent with the claim is marked attached.
    console.log('\n# Deleted on submit');
    const route = '/claims/smart-motorist-protection';
    await desk.goto(`${SITE}${route}`);
    await engineControl(desk, 'policyNumber').waitFor({ timeout: 60000 });
    await engineControl(desk, 'policyNumber').fill(`NEM/SP/${TAG} (TEST)`);
    check('the claim draft is saved', Boolean(await waitFor(async () => (await draftRef(ada.uid, 'smartMotoristProtectionClaim').get()).exists)));
    const answers = { periodOfCoverFrom: '2026-01-01', periodOfCoverTo: '2026-12-31', nameOfInsured: 'Adaeze Okafor (TEST)', address: '12 Marina Road, Lagos', phone: '+234 803 000 0001', email: ada.email, accidentDate: '2026-03-05', accidentTime: '14:30', accidentLocation: 'Ikorodu Road, Lagos', accidentDescription: 'Slipped on a wet floor.', injuryDescription: 'Sprained wrist', doctorNameAddress: 'Dr Bello, General Hospital', isUsualDoctor: 'no', totalIncapacityFrom: '2026-03-05', totalIncapacityTo: '2026-03-19', partialIncapacityFrom: '2026-03-20', partialIncapacityTo: '2026-04-30', otherInsurerName: 'None (TEST)', otherInsurerAddress: 'n/a', otherInsurerPolicyNumber: 'n/a', signature: 'Adaeze Okafor' };
    for (let step = 0; step < 7; step++) {
      if (await desk.getByRole('heading', { name: 'Check your answers' }).isVisible()) break;
      for (const [key, value] of Object.entries(answers)) {
        const c = engineControl(desk, key);
        if (await c.isVisible().catch(() => false)) { if (key === 'isUsualDoctor') await c.selectOption(value); else if (!(await c.inputValue())) await c.fill(value); }
      }
      for (const tick of ['agreeToDataPrivacy', 'declarationTrue']) {
        const c = engineControl(desk, tick);
        if (await c.isVisible().catch(() => false)) await c.check();
      }
      await desk.getByRole('button', { name: 'Continue' }).click();
    }
    const jpegPath = path.join(OUT, 'fixtures', 'retention-photo.jpg');
    fs.mkdirSync(path.dirname(jpegPath), { recursive: true });
    fs.writeFileSync(jpegPath, await desk.screenshot({ type: 'jpeg', quality: 60 }));
    await desk.getByTestId('evidence-input').setInputFiles([jpegPath]);
    await desk.getByTestId('evidence-item').first().waitFor({ timeout: 30000 });
    const response = desk.waitForResponse((res) => res.url().endsWith('/api/submit-form') && res.request().method() === 'POST', { timeout: 90000 });
    await desk.getByRole('button', { name: 'Submit Claim' }).click();
    const res = await response;
    const submitted = await res.json().catch(() => ({}));
    check('the claim is sent', res.status() === 201, String(res.status()));
    check('a successful submit deletes the draft from the account', Boolean(await waitFor(async () => !(await draftRef(ada.uid, 'smartMotoristProtectionClaim').get()).exists)));
    const claim = (await db.collection('smart-motorist-protection-claims').doc(submitted.documentId).get()).data();
    const photo = claim?.evidenceFiles?.[0]?.url;
    const photoObject = uploads.objectNameOf(photo, bucket.name);
    const photoRecord = photoObject && (await db.collection(uploads.COLLECTION).doc(uploads.registryId(photoObject)).get()).data();
    check('the photo sent with the claim is marked attached to it', photoRecord?.attachedTo?.id === submitted.documentId && photoRecord.expireAt === undefined, JSON.stringify(photoRecord?.attachedTo));
    await desk.context().close();

    // 4. The job removes an expired draft and keeps a current one.
    console.log('\n# Expired drafts');
    const draftBody = (key) => ({ version: 2, savedAt: Date.now(), hadFiles: false, values: { NIN, note: key }, meta: { title: 'Individual KYC', path: '/kyc/individual', step: 1, steps: 3 } });
    check('a draft can be saved through the API', (await api('PUT', '/api/drafts/oldForm', token, draftBody('old'))).status === 200);
    await api('PUT', '/api/drafts/currentForm', token, draftBody('current'));
    await draftRef(ada.uid, 'oldForm').update({ expireAt: Timestamp.fromMillis(Date.now() - 1000) });
    check('an expired draft is no longer served, even before the job runs', (await api('GET', '/api/drafts/oldForm', token)).body.draft === null);

    // 5. Uploads: unattached and old -> deleted; attached -> kept; uploaded before the registry -> untouched.
    console.log('\n# Unattached uploads');
    const pdf = Buffer.from(`%PDF-1.4\n% ${TAG}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
    const lone = await upload(pdf, 'application/pdf', 'never-sent.pdf', 'motor-claims/doc');
    const kept = await upload(pdf, 'application/pdf', 'sent.pdf', 'motor-claims/doc');
    check('two documents upload', lone.status === 201 && kept.status === 201);
    const loneObject = uploads.objectNameOf(lone.body.url, bucket.name);
    const keptObject = uploads.objectNameOf(kept.body.url, bucket.name);
    const loneRecord = (await db.collection(uploads.COLLECTION).doc(uploads.registryId(loneObject)).get()).data();
    check('each upload is recorded, unattached, expiring in 7 days', loneRecord && loneRecord.attachedTo === null && Math.abs(loneRecord.expireAt.toMillis() - Date.now() - 7 * DAY) < 60 * 60 * 1000);
    const sent = await api('POST', '/api/submit-form', token, {
      formType: 'Motor Claim', userEmail: ada.email, idempotencyKey: `dr-${TAG}-motor`,
      formData: { policyNumber: `NEM/MC/${TAG} (TEST)`, insuredSurname: 'Okafor (TEST)', email: ada.email, driversLicense: kept.body.url },
    });
    check('a form referring to the second one is submitted', sent.status === 201, `${sent.status} ${JSON.stringify(sent.body).slice(0, 120)}`);
    const keptRecord = (await db.collection(uploads.COLLECTION).doc(uploads.registryId(keptObject)).get()).data();
    check('the submitted one is marked attached in the same write', keptRecord?.attachedTo?.id === sent.body.documentId && keptRecord.expireAt === undefined);
    const legacyObject = `motor-claims/legacy-${TAG}/1_before-registry.pdf`;
    await bucket.file(legacyObject).save(pdf, { resumable: false, metadata: { contentType: 'application/pdf' } });
    // Make all of them eight days old.
    const eightDaysAgo = Date.now() - 8 * DAY;
    await db.collection(uploads.COLLECTION).doc(uploads.registryId(loneObject)).update({ createdAt: Timestamp.fromMillis(eightDaysAgo), expireAt: Timestamp.fromMillis(eightDaysAgo + 7 * DAY) });
    await db.collection(uploads.COLLECTION).doc(uploads.registryId(keptObject)).update({ createdAt: Timestamp.fromMillis(eightDaysAgo) });

    const summary = await runJob();
    check('the job ran (lease taken and released)', summary.ran && !summary.error, JSON.stringify(summary));
    check('the job removed the expired draft', !(await draftRef(ada.uid, 'oldForm').get()).exists);
    check('and kept the current draft', (await draftRef(ada.uid, 'currentForm').get()).exists);
    check('the unattached upload older than 7 days is deleted, with its record', !(await exists(loneObject)) && !(await db.collection(uploads.COLLECTION).doc(uploads.registryId(loneObject)).get()).exists);
    check('the attached upload is kept', await exists(keptObject));
    check('the photo attached to the claim is kept', photoObject && await exists(photoObject));
    check('a file uploaded before the registry existed is untouched', await exists(legacyObject));
    const again = await runJob(Date.now() + 60 * DAY);
    check('two months later, attached and pre-existing files stay', again.ran && await exists(keptObject) && await exists(legacyObject) && (photoObject && await exists(photoObject)));

    // Clean up this run's records.
    await bucket.file(legacyObject).delete({ ignoreNotFound: true });
    await draftRef(ada.uid, 'currentForm').delete().catch(() => {});
    await draftRef(ada.uid, 'individualKYC').delete().catch(() => {});
  } finally {
    await browser.close();
    for (const uid of createdUsers) {
      await db.collection('userroles').doc(uid).delete().catch(() => {});
      await db.collection('users').doc(uid).delete().catch(() => {});
      await getAuth().deleteUser(uid).catch(() => {});
    }
  }
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
