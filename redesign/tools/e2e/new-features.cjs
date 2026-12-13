// End-to-end checks, in a real browser and against the API, for four features: rejection reasons
// (staff dialog and the customer's view), staff settings (profile, emails honoured by the sender,
// super admin system card), claim photos and videos (upload, limits, staff preview, adding more
// later) and drafts saved to the account (resume on another browser, newer local copy wins,
// deleted on submit). Fake data on the local emulators only; mail is suppressed by the env file.
//
//   NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/new-features.cjs <shots-dir> [section ...]
//
// Sections: decisions settings evidence drafts (default: all). Needs the seed (logins in
// redesign/tools/.seed-output.json), the backend on PORT and Vite on FRONTEND_URL, both from the env file.
const path = require('path');
const fs = require('fs');
const { chromium, devices } = require('playwright');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');
const { getAuth } = req('firebase-admin/auth');
const { getStorage } = req('firebase-admin/storage');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
const firestoreClient = req('firebase/firestore');
firestoreClient.setLogLevel('silent');

const PROJECT = 'demo-nemforms';
if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const OUT = process.argv[2];
if (!OUT) { console.error('Usage: new-features.cjs <shots-dir> [decisions|settings|evidence|drafts ...]'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const SECTIONS = process.argv.slice(3).length ? process.argv.slice(3) : ['decisions', 'settings', 'evidence', 'drafts'];

const SITE = process.env.FRONTEND_URL || 'http://localhost:5173';
const API = `http://localhost:${process.env.PORT || 3002}`;
const SEED = JSON.parse(fs.readFileSync(path.join(ROOT, 'redesign/tools/.seed-output.json'), 'utf8'));
const PASSWORD = SEED.password;
const USERS = Object.fromEntries(Object.entries(SEED.users).map(([k, v]) => [k, v.email]));
const TAG = String(Date.now()).slice(-6);
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = devices['iPhone 13'];

adminInit({ projectId: PROJECT, storageBucket: process.env.FIREBASE_STORAGE_BUCKET || `${PROJECT}.appspot.com` });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

let appN = 0;
/** An ID token (and a client Firestore) for an email/password account. */
async function signIn(email, password = PASSWORD) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT, authDomain: 'localhost' }, `nf${appN++}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, password);
  const store = firestoreClient.getFirestore(app);
  const [h, p] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  firestoreClient.connectFirestoreEmulator(store, h, Number(p));
  return { token: await auth.currentUser.getIdToken(), uid: auth.currentUser.uid, store };
}

async function api(method, route, token, body, headers = {}) {
  const r = await fetch(`${API}${route}`, {
    method,
    headers: { Origin: SITE, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

async function newPage(browser, options = DESKTOP) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  (page error: ${e.message})`));
  return page;
}

async function browserSignIn(page, email) {
  await page.goto(`${SITE}/signin`);
  await page.fill('#email', email);
  await page.fill('#password', PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).first().click();
  await page.waitForURL((u) => !/signin/.test(u.pathname), { timeout: 60000 });
}

const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
const noSidewaysScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

// ---------------------------------------------------------------------------------------------
async function decisions(browser) {
  console.log('\n# Rejection reasons');
  const customerEmail = USERS.customer;
  const id = (await db.collection('Individual-kyc-form').add({
    status: 'pending', submittedBy: customerEmail, firstName: 'Adaeze', lastName: 'Okafor (TEST)', formType: 'Individual KYC',
    ticketId: `IKY-${TAG}00`, timestamp: new Date(), createdAt: new Date(),
  })).id;

  const staff = await newPage(browser);
  await browserSignIn(staff, USERS.compliance);
  await staff.goto(`${SITE}/admin/form/Individual-kyc-form/${id}`);
  await staff.getByRole('button', { name: 'Rejected' }).click();
  await staff.getByRole('button', { name: 'Change status' }).click();
  check('the reject dialog asks for a reason before saving', await staff.getByText(/at least 10 characters/).first().isVisible());
  await staff.getByLabel(/Reason for rejecting/).fill('Your utility bill is older than 3 months. Please send one from the last 3 months.');
  await shot(staff, 'decisions-1-reject-dialog');
  await staff.getByRole('button', { name: 'Change status' }).click();
  await staff.getByTestId('decision-history').waitFor({ timeout: 20000 });
  const history = await staff.getByTestId('decision-history').innerText();
  check('staff history shows the decision, who made it and the reason', /Rejected/.test(history) && /Fatima Bello/.test(history) && /utility bill/.test(history), history.replace(/\s+/g, ' ').slice(0, 160));
  await shot(staff, 'decisions-2-staff-history');
  const stored = (await db.collection('Individual-kyc-form').doc(id).get()).data();
  check('the record holds the reason with who and when', stored.decision?.reason?.startsWith('Your utility bill') && Boolean(stored.decision?.byUid) && Boolean(stored.decision?.at));

  for (const [label, options] of [['desktop', DESKTOP], ['phone', PHONE]]) {
    const customer = await newPage(browser, options);
    await browserSignIn(customer, customerEmail);
    await customer.goto(`${SITE}/submission/Individual-kyc-form/${id}`);
    const notice = customer.getByTestId('rejection-reason');
    await notice.waitFor({ timeout: 20000 });
    check(`the customer sees why it was not accepted (${label})`, /utility bill is older than 3 months/.test(await notice.innerText()));
    check(`no sideways scroll on the customer view (${label})`, await noSidewaysScroll(customer));
    await shot(customer, `decisions-3-customer-${label}`);
    await customer.context().close();
  }
  await staff.context().close();
}

// ---------------------------------------------------------------------------------------------
async function settings(browser) {
  console.log('\n# Staff settings');
  const claims = await signIn(USERS.claims);
  const compliance = await signIn(USERS.compliance);
  const superAdmin = await signIn(USERS['super-admin']);
  const customer = await signIn(USERS['customer-empty']);

  let r = await api('GET', '/api/staff/settings', claims.token);
  check('a claims officer gets their settings with only the claim email to choose', r.status === 200 && Object.keys(r.body.notifications || {}).join() === 'newClaim', JSON.stringify(r.body.notifications));
  r = await api('GET', '/api/staff/settings', customer.token);
  check('a customer cannot open staff settings', r.status === 403, String(r.status));
  r = await api('PUT', '/api/staff/settings/notifications', claims.token, { newComplianceSubmission: false });
  check('a setting the role does not have is refused', r.status === 400, String(r.status));
  r = await api('PUT', '/api/staff/settings/notifications', claims.token, { newClaim: 'off' });
  check('only true or false is accepted', r.status === 400, String(r.status));
  r = await api('PUT', '/api/staff/settings/profile', claims.token, { name: '<script>alert(1)</script>', phone: '' });
  check('a name with markup is refused', r.status === 400 && r.body.field === 'name', String(r.status));
  r = await api('PUT', '/api/staff/settings/profile', claims.token, { name: 'Ngozi Adeyemi (TEST)', phone: 'ring me' });
  check('a phone that is not a phone number is refused', r.status === 400 && r.body.field === 'phone', String(r.status));
  r = await api('GET', '/api/staff/settings/system', compliance.token);
  check('only a super admin sees the system settings', r.status === 403, String(r.status));
  r = await api('GET', '/api/staff/settings/system', superAdmin.token);
  const secrets = ['ENCRYPTION_KEY', 'CSRF_SECRET', 'EVENTS_IP_SALT', 'EMAIL_PASS', 'PRIVATE_KEY'].map((k) => process.env[k]).filter((v) => v && v.length > 6);
  check('the system settings are yes/no answers with no secret in them', r.status === 200 && typeof r.body.email?.sending === 'boolean' && secrets.every((s) => !JSON.stringify(r.body).includes(s)), JSON.stringify(r.body).slice(0, 120));
  check('the browser cannot write staff settings directly', await (async () => {
    try { await firestoreClient.setDoc(firestoreClient.doc(claims.store, 'staff-settings', claims.uid), { notifications: { newClaim: false } }); return false; } catch (e) { return /permission/i.test(String(e.code)); }
  })());

  // The sender honours the choice: one officer turns new claims off, another keeps them on.
  const off = await signIn(await makeStaff(`nf.off.${TAG}@example.com`, { role: 'claims', claimAccessAll: true }), 'New-Features-Pass-1!');
  const on = await signIn(await makeStaff(`nf.on.${TAG}@example.com`, { role: 'claims', claimAccessAll: true }), 'New-Features-Pass-1!');
  r = await api('PUT', '/api/staff/settings/notifications', off.token, { newClaim: false });
  check('an officer can turn new-claim emails off', r.status === 200 && r.body.notifications.newClaim === false, JSON.stringify(r.body.notifications));
  const sent = await submitGuestClaim(`nf.guest.${TAG}@example.com`);
  const recipients = await waitForStaffRecipients(sent.documentId);
  check('the new-claim email skips the officer who turned it off', recipients !== null && !recipients.includes(`nf.off.${TAG}@example.com`), JSON.stringify(recipients));
  check('the new-claim email still goes to an officer who left it on', recipients !== null && recipients.includes(`nf.on.${TAG}@example.com`));
  void on;

  const page = await newPage(browser);
  await browserSignIn(page, USERS.claims);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('Name').waitFor({ timeout: 20000 });
  check('settings is in the staff menu and opens for a claims officer', page.url().endsWith('/admin/settings'));
  check('a claims officer does not see the system card', !(await page.getByText('System', { exact: true }).isVisible()));
  await shot(page, 'settings-1-claims-officer');
  await page.getByLabel('Name').fill('Ngozi Adeyemi (TEST)');
  // A new number each run, so Save is enabled however often the script runs.
  const newPhone = `+234 803 555 ${TAG.slice(-4)}`;
  await page.getByLabel(/Phone/).fill(newPhone);
  await page.getByRole('button', { name: 'Save details' }).click();
  await page.getByText('Saved', { exact: true }).waitFor({ timeout: 15000 });
  const roleDoc = (await db.collection('userroles').doc(claims.uid).get()).data();
  check('saving details stores the name and phone on the account', roleDoc.phoneNumber === newPhone, roleDoc.phoneNumber);
  await page.getByLabel('A new claim for a unit I work on').click();
  await page.getByText(/You will not get this email/).waitFor({ timeout: 15000 });
  await shot(page, 'settings-2-email-turned-off');
  await page.getByLabel('A new claim for a unit I work on').click();
  await page.getByText(/You will get this email/).waitFor({ timeout: 15000 });
  await page.context().close();

  const admin = await newPage(browser);
  await browserSignIn(admin, USERS['super-admin']);
  await admin.goto(`${SITE}/admin/settings`);
  await admin.getByTestId('system-settings').waitFor({ timeout: 20000 });
  check('a super admin sees the read-only system card', /Identity checks/.test(await admin.getByTestId('system-settings').innerText()));
  await shot(admin, 'settings-3-super-admin');
  await admin.context().close();

  const phone = await newPage(browser, PHONE);
  await browserSignIn(phone, USERS.compliance);
  await phone.goto(`${SITE}/admin/settings`);
  await phone.getByLabel('Name').waitFor({ timeout: 20000 });
  check('settings has no sideways scroll on a phone', await noSidewaysScroll(phone));
  await shot(phone, 'settings-4-compliance-phone');
  await phone.context().close();
}

const createdUsers = [];
async function makeStaff(email, profile) {
  const u = await getAuth().createUser({ email, password: 'New-Features-Pass-1!' });
  createdUsers.push(u.uid);
  await db.collection('userroles').doc(u.uid).set({ email, name: email, ...profile });
  return email;
}

async function submitGuestClaim(email, extra = {}) {
  const formData = { policyNumber: `POL-${TAG}`, insuredSurname: 'Feature Test', insuredFirstName: 'Guest', email, ...extra };
  const r = await api('POST', '/api/submit-form', null, { formType: 'Motor Claim', formData, guest: { name: 'Guest Feature Test', email } });
  if (r.status !== 201) throw new Error(`claim not submitted: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

async function waitForStaffRecipients(documentId) {
  for (let i = 0; i < 40; i++) {
    const logs = (await db.collection('eventLogs').where('meta.relatedSubmission', '==', documentId).get()).docs.map((d) => d.data());
    const emailLog = logs.find((l) => l.details?.adminEmails);
    if (emailLog) return emailLog.details.adminEmails;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
async function makeCustomer(email, name) {
  const u = await getAuth().createUser({ email, password: 'New-Features-Pass-1!', displayName: name, emailVerified: true });
  createdUsers.push(u.uid);
  const now = new Date();
  await db.collection('userroles').doc(u.uid).set({ email, name, role: 'default', notificationPreference: 'email', disabled: false, dateCreated: now, dateModified: now });
  await db.collection('users').doc(u.uid).set({ uid: u.uid, email, name, displayName: name, role: 'default', mustChangePassword: false, createdAt: now, updatedAt: now, onboardingTourCompleted: true, brokerTourCompleted: true });
  return { uid: u.uid, email };
}

const DRAFT_FORM = { route: '/claims/smart-motorist-protection', draftKey: 'smartMotoristProtectionClaim', collection: 'smart-motorist-protection-claims', title: 'Smart Motorist Protection Claim' };
const draftDoc = (uid, key = DRAFT_FORM.draftKey) => db.collection('form-drafts').doc(`${uid}__${key}`);
// Drafts are stored encrypted by the backend (ENCRYPTION_KEY from the env file). The checks read
// them with the same server utility; the browser never can (firestore.rules).
const draftCrypto = require(path.join(ROOT, 'apps/backend/server-utils/encryption.cjs'));
/** The stored draft with its answers decrypted into `values` (JSON text), or null. */
async function readDraft(uid, key) {
  const d = (await draftDoc(uid, key).get()).data();
  if (!d) return null;
  const values = d.answers ? draftCrypto.decryptData(d.answers.encrypted, d.answers.iv, { audit: false }) : '';
  return { ...d, values, storedText: JSON.stringify(d) };
}
/** Writes a draft the way the backend does (answers encrypted, kept 30 days). */
function putDraft(uid, { values, key = DRAFT_FORM.draftKey, ...fields }) {
  return draftDoc(uid, key).set({
    ownerUid: uid, draftKey: key, title: DRAFT_FORM.title, path: DRAFT_FORM.route, savedAt: Date.now(), step: 1, steps: 5, hadFiles: false,
    version: 3, answers: draftCrypto.encryptData(JSON.stringify(values), { audit: false }), updatedAt: new Date(), expireAt: new Date(Date.now() + 30 * 86400000), ...fields,
  });
}
const engineControl = (page, key) => page.locator(`[data-field="${key}"]`).locator('input, textarea, select').first();

async function signInAs(page, email, password) {
  await page.goto(`${SITE}/signin`);
  await page.fill('#email', email);
  await page.fill('#password', password);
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

async function drafts(browser) {
  console.log('\n# Drafts saved to the account');
  const pass = 'New-Features-Pass-1!';
  const ada = await makeCustomer(`nf.drafts.${TAG}@example.com`, 'Adaeze Okafor (TEST)');
  const other = await makeCustomer(`nf.other.${TAG}@example.com`, 'Tunde Bakare (TEST)');

  // The browser cannot touch drafts at all (server only); the API serves only the owner.
  const a = await signIn(ada.email, pass);
  const b = await signIn(other.email, pass);
  const F = firestoreClient;
  const tries = async (fn) => { try { await fn(); return true; } catch (e) { if (!/permission/i.test(String(e.code))) console.log('  ', e.code, e.message); return false; } };
  const plainDoc = { ownerUid: a.uid, draftKey: 'motorClaim', title: 'Motor Insurance Claim', path: '/claims/motor', savedAt: Date.now(), step: 1, steps: 6, hadFiles: false, version: 2, values: '{"insuredSurname":"Okafor"}', updatedAt: F.serverTimestamp() };
  check('a customer cannot write a draft straight to Firestore, even their own', !(await tries(() => F.setDoc(F.doc(a.store, 'form-drafts', `${a.uid}__motorClaim`), plainDoc))));
  await putDraft(a.uid, { key: 'motorClaim', values: { insuredSurname: 'Okafor', NIN: '12345678901' }, path: '/claims/motor' });
  check('a customer cannot read their own draft straight from Firestore', !(await tries(() => F.getDoc(F.doc(a.store, 'form-drafts', `${a.uid}__motorClaim`)))));
  check('nor list or delete drafts there', !(await tries(() => F.getDocs(F.query(F.collection(a.store, 'form-drafts'), F.where('ownerUid', '==', a.uid))))) && !(await tries(() => F.deleteDoc(F.doc(b.store, 'form-drafts', `${a.uid}__motorClaim`)))));
  const ownRead = await api('GET', '/api/drafts/motorClaim', a.token);
  check('the API returns the owner their answers, decrypted', ownRead.status === 200 && ownRead.body.draft?.values?.NIN === '12345678901', String(ownRead.status));
  const otherRead = await api('GET', '/api/drafts/motorClaim', b.token);
  check('another customer gets nothing for the same form', otherRead.status === 200 && otherRead.body.draft === null);
  const list = await api('GET', '/api/drafts', a.token);
  check('the list has the form name and step, never the answers', list.body.drafts?.length === 1 && !JSON.stringify(list.body).includes('12345678901') && list.body.keptForDays === 30);
  check('a guest (no sign-in) cannot use the drafts API', (await api('GET', '/api/drafts', null)).status === 401);
  await draftDoc(a.uid, 'motorClaim').delete();

  // Device 1 (a phone): start the claim, stop on step 2.
  const phone = await newPage(browser, PHONE);
  await signInAs(phone, ada.email, pass);
  await phone.goto(`${SITE}${DRAFT_FORM.route}`);
  await engineControl(phone, 'policyNumber').waitFor({ timeout: 60000 });
  await engineControl(phone, 'policyNumber').fill(`NEM/SP/${TAG} (TEST)`);
  await engineControl(phone, 'periodOfCoverFrom').fill('2026-01-01');
  await engineControl(phone, 'periodOfCoverTo').fill('2026-12-31');
  await phone.getByRole('button', { name: 'Continue' }).click();
  await engineControl(phone, 'nameOfInsured').fill('Adaeze Okafor (TEST)');
  await phone.getByText(/Saved to your account/).waitFor({ timeout: 15000 });
  const saved = await waitFor(async () => { const d = await readDraft(ada.uid); return d && /Adaeze/.test(d.values) ? d : null; });
  check('typing on one device saves the draft to the account (spaced out, not per key)', Boolean(saved), saved ? `${saved.title} · step ${saved.step} of ${saved.steps}` : 'nothing saved');
  check('the saved draft has the form name, page and step', saved?.title.startsWith(DRAFT_FORM.title) && saved?.path === DRAFT_FORM.route && saved?.step === 2 && saved?.steps > 2, JSON.stringify(saved && { title: saved.title, path: saved.path, step: saved.step, steps: saved.steps }));
  check('the saved draft holds only text answers', saved && !/blob:|data:/.test(saved.values));
  check('the answers are stored encrypted (no typed text in the stored document)', saved && !saved.storedText.includes('Adaeze') && !saved.storedText.includes(TAG) && !('values' in JSON.parse(saved.storedText)));
  check('the draft carries its expiry, 30 days from the save', saved && Math.abs(saved.expireAt.toMillis() - Date.now() - 30 * 86400000) < 3600000);
  await shot(phone, 'drafts-1-phone-saved');

  // Device 2 (a computer): the dashboard lists it; Continue fills the form.
  const desk = await newPage(browser);
  await signInAs(desk, ada.email, pass);
  await desk.goto(`${SITE}/dashboard`);
  const row = desk.getByTestId('draft-row').first();
  await row.waitFor({ timeout: 20000 });
  const rowText = await row.innerText();
  check('the dashboard lists the unfinished form with when and how far', /Smart Motorist Protection Claim/.test(rowText) && /Last saved/.test(rowText) && /Step 2 of/.test(rowText), rowText.replace(/\s+/g, ' '));
  await shot(desk, 'drafts-2-dashboard');
  await desk.getByTestId('draft-continue').first().click();
  await engineControl(desk, 'policyNumber').waitFor({ timeout: 30000 });
  check('Continue on another device opens the form with the answers', (await engineControl(desk, 'policyNumber').inputValue()) === `NEM/SP/${TAG} (TEST)`);
  await shot(desk, 'drafts-3-resumed');

  // Newer wins: change it on the computer; the phone opens the newer answers.
  await engineControl(desk, 'policyNumber').fill(`NEM/SP/${TAG}-B (TEST)`);
  const updated = await waitFor(async () => { const d = await readDraft(ada.uid); return d && d.values.includes(`${TAG}-B`) ? d : null; });
  check('the change is saved to the account', Boolean(updated));
  await phone.goto(`${SITE}${DRAFT_FORM.route}`);
  await phone.getByRole('button', { name: 'Continue' }).first().click();
  await engineControl(phone, 'policyNumber').waitFor({ timeout: 30000 });
  check('the phone opens the newer answers from the account, not its older copy', (await engineControl(phone, 'policyNumber').inputValue()) === `NEM/SP/${TAG}-B (TEST)`);

  // A newer copy on the device beats an older one in the account (e.g. the last write failed).
  await engineControl(desk, 'policyNumber').fill(`NEM/SP/${TAG}-C (TEST)`);
  await waitFor(async () => (await readDraft(ada.uid))?.values.includes(`${TAG}-C`));
  await draftDoc(ada.uid).update({ savedAt: Date.now() - 86400000, answers: draftCrypto.encryptData(JSON.stringify({ policyNumber: 'OLDER IN THE ACCOUNT' }), { audit: false }) });
  await desk.reload();
  await desk.getByRole('button', { name: 'Continue' }).first().click();
  await engineControl(desk, 'policyNumber').waitFor({ timeout: 30000 });
  check('a newer copy on this device wins over an older account copy', (await engineControl(desk, 'policyNumber').inputValue()) === `NEM/SP/${TAG}-C (TEST)`);
  const pushed = await waitFor(async () => (await readDraft(ada.uid))?.values.includes(`${TAG}-C`));
  check('and the newer copy is sent back to the account', Boolean(pushed));

  // Submitting deletes the draft everywhere.
  await engineControl(desk, 'policyNumber').fill(`NEM/SP/${TAG} (TEST)`);
  const answers = { address: '12 Marina Road, Lagos', phone: '+234 803 000 0001', email: ada.email, accidentDate: '2026-03-05', accidentTime: '14:30', accidentLocation: 'Ikorodu Road, Lagos', accidentDescription: 'Slipped on a wet floor.', injuryDescription: 'Sprained wrist', doctorNameAddress: 'Dr Bello, General Hospital', isUsualDoctor: 'no', totalIncapacityFrom: '2026-03-05', totalIncapacityTo: '2026-03-19', partialIncapacityFrom: '2026-03-20', partialIncapacityTo: '2026-04-30', otherInsurerName: 'None (TEST)', otherInsurerAddress: 'n/a', otherInsurerPolicyNumber: 'n/a', signature: 'Adaeze Okafor' };
  for (let step = 0; step < 6; step++) {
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
  // The engine page offers photos and videos on "Check your answers" too.
  const jpegPath = path.join(OUT, 'fixtures', 'engine-photo.jpg');
  fs.mkdirSync(path.dirname(jpegPath), { recursive: true });
  fs.writeFileSync(jpegPath, await desk.screenshot({ type: 'jpeg', quality: 60 }));
  await desk.getByTestId('evidence-input').setInputFiles([jpegPath]);
  await desk.getByTestId('evidence-item').first().waitFor({ timeout: 30000 });
  await shot(desk, 'evidence-5-engine-review');
  const response = desk.waitForResponse((res) => res.url().endsWith('/api/submit-form') && res.request().method() === 'POST', { timeout: 90000 });
  await desk.getByRole('button', { name: 'Submit Claim' }).click();
  const res = await response;
  check('the claim is sent', res.status() === 201 || res.status() === 200, String(res.status()));
  const engineBody = await res.json().catch(() => ({}));
  const engineDoc = (await db.collection(DRAFT_FORM.collection).doc(engineBody.documentId).get()).data();
  check('the engine page sends its photo with the claim', engineDoc?.evidenceFiles?.length === 1 && engineDoc.evidenceFiles[0].contentType === 'image/jpeg', JSON.stringify(engineDoc?.evidenceFiles?.map((f) => f.name)));
  await desk.getByText('Claim Submitted Successfully!').waitFor({ timeout: 30000 });
  const gone = await waitFor(async () => !(await draftDoc(ada.uid).get()).exists);
  check('a successful submit deletes the draft from the account', Boolean(gone));
  await desk.goto(`${SITE}/dashboard`);
  await desk.getByRole('heading', { name: /Claims with NEM|Needs your attention/ }).first().waitFor({ timeout: 20000 });
  check('the dashboard no longer lists it', (await desk.getByTestId('draft-row').count()) === 0);

  // Discard from the dashboard.
  await putDraft(ada.uid, { hadFiles: true, values: { policyNumber: 'TO DISCARD' } });
  await desk.reload();
  await desk.getByTestId('draft-discard').first().click();
  await shot(desk, 'drafts-4-discard-confirm');
  await desk.getByTestId('draft-discard-confirm').click();
  check('Discard removes the draft from the account', Boolean(await waitFor(async () => !(await draftDoc(ada.uid).get()).exists)));

  // The hand-written form pages save to the account the same way.
  await desk.goto(`${SITE}/claims/motor`);
  await desk.locator('input[name="insuredSurname"]').first().waitFor({ timeout: 30000 });
  await desk.locator('input[name="insuredSurname"]').first().fill('Okafor (TEST)');
  const motor = await waitFor(async () => readDraft(ada.uid, 'motorClaim'));
  check('a hand-written form page (Motor) saves to the account too', motor && /Okafor/.test(motor.values) && motor.path === '/claims/motor' && motor.step === 1 && motor.steps > 1, JSON.stringify(motor && { title: motor.title, step: motor.step, steps: motor.steps }));
  await db.collection('form-drafts').doc(`${ada.uid}__motorClaim`).delete();

  // Phone layout of the list.
  await putDraft(ada.uid, { savedAt: Date.now() - 600000, step: 3, values: { policyNumber: 'PHONE' } });
  await phone.goto(`${SITE}/dashboard`);
  await phone.getByTestId('draft-row').first().waitFor({ timeout: 20000 });
  check('the list says how long unfinished forms are kept', /Unfinished forms are kept for 30 days\./.test(await phone.getByTestId('drafts-retention').innerText()));
  check('the list has no sideways scroll on a phone', await noSidewaysScroll(phone));
  await shot(phone, 'drafts-5-dashboard-phone');
  await draftDoc(ada.uid).delete();
  await phone.context().close();
  await desk.context().close();
}

// ---------------------------------------------------------------------------------------------
/** A real JPEG (a screenshot) and a real WebM video (recorded in the browser), made on the fly. */
async function makeFixtures(browser) {
  const page = await newPage(browser, { viewport: { width: 640, height: 480 } });
  await page.setContent('<body style="margin:0;background:linear-gradient(135deg,#9e3234,#f3d7c9);font:48px sans-serif;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh">Bumper damage (TEST)</body>');
  const jpeg = await page.screenshot({ type: 'jpeg', quality: 80 });
  const webmB64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = 240;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(25);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((r) => { recorder.onstop = r; });
    recorder.start(100);
    const t0 = performance.now();
    await new Promise((resolve) => {
      const draw = () => {
        const t = performance.now() - t0;
        ctx.fillStyle = '#1f1a1a'; ctx.fillRect(0, 0, 320, 240);
        ctx.fillStyle = '#9e3234'; ctx.fillRect((t / 5) % 320, 90, 60, 60);
        if (t < 1500) requestAnimationFrame(draw); else resolve();
      };
      draw();
    });
    recorder.stop();
    await done;
    const buf = await new Blob(chunks, { type: 'video/webm' }).arrayBuffer();
    let bin = '';
    new Uint8Array(buf).forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin);
  });
  await page.context().close();
  const dir = path.join(OUT, 'fixtures');
  fs.mkdirSync(dir, { recursive: true });
  const files = {
    jpeg: path.join(dir, 'bumper-damage.jpg'),
    webm: path.join(dir, 'walkround.webm'),
    pdfAsJpg: path.join(dir, 'not-a-photo.jpg'),
    big: path.join(dir, 'too-long.mp4'),
  };
  fs.writeFileSync(files.jpeg, jpeg);
  fs.writeFileSync(files.webm, Buffer.from(webmB64, 'base64'));
  fs.writeFileSync(files.pdfAsJpg, Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n'));
  // 50 MB and a bit, starting like an MP4 so only the size is wrong.
  const big = Buffer.alloc(50 * 1024 * 1024 + 1024);
  Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]).copy(big);
  fs.writeFileSync(files.big, big);
  return files;
}

async function uploadEvidenceFile(filePath, type) {
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(filePath)], { type }), path.basename(filePath));
  return api('POST', '/api/public/evidence-upload', null, form);
}

/** Fills every empty question on each step of a hand-written claim page and stops on the last. */
async function fillLegacySteps(page, email) {
  for (let guard = 0; guard < 8; guard++) {
    const fields = page.locator('form input[name]:visible, form textarea[name]:visible');
    for (let i = 0; i < await fields.count(); i++) {
      const field = fields.nth(i);
      const name = (await field.getAttribute('name')) || '';
      const type = (await field.getAttribute('type')) || 'text';
      if (['checkbox', 'radio', 'file', 'hidden'].includes(type) || (await field.inputValue())) continue;
      const value = /date/i.test(name) ? '01/03/2026' : /phone/i.test(name) ? '+2348030000001' : /email/i.test(name) ? email
        : type === 'number' || /estimate|amount|number(Of)?Birds|age/i.test(name) ? '5' : /time/i.test(name) ? '14:30' : 'Test answer (TEST)';
      await field.fill(value);
      if (/date/i.test(name)) await field.blur();
    }
    const combos = page.locator('form [role="combobox"]:visible');
    for (let i = 0; i < await combos.count(); i++) {
      const combo = combos.nth(i);
      if (!/select|choose/i.test(await combo.innerText())) continue;
      await combo.click();
      await page.getByRole('option').first().click();
    }
    const groups = page.locator('form [role="radiogroup"]:visible');
    for (let i = 0; i < await groups.count(); i++) {
      const group = groups.nth(i);
      if (!(await group.locator('[role="radio"][data-state="checked"]').count())) await group.locator('[role="radio"]').first().click();
    }
    const boxes = page.locator('form [role="checkbox"][data-state="unchecked"]:visible');
    for (let i = await boxes.count() - 1; i >= 0; i--) await boxes.nth(i).click();
    if (await page.getByTestId('claim-evidence').isVisible()) return;
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.waitForTimeout(400);
  }
  await shot(page, 'evidence-debug-stuck');
  throw new Error(`Never reached the last step: ${(await page.locator('[role="alert"], .text-destructive').allInnerTexts()).join(' | ').slice(0, 300)}`);
}

async function evidenceSection(browser) {
  console.log('\n# Claim photos and videos');
  const files = await makeFixtures(browser);
  const pass = 'New-Features-Pass-1!';
  const owner = await makeCustomer(`nf.evidence.${TAG}@example.com`, 'Chinedu Eze (TEST)');
  const stranger = await makeCustomer(`nf.stranger.${TAG}@example.com`, 'Bola Ade (TEST)');

  // The upload route: real photos and videos only, 50 MB at most.
  let r = await uploadEvidenceFile(files.jpeg, 'image/jpeg');
  check('a real photo is accepted', r.status === 201 && r.body.contentType === 'image/jpeg' && /^gs:\/\/[^/]+\/claim-evidence\//.test(r.body.url), JSON.stringify(r.body).slice(0, 120));
  const photo = r.body;
  r = await uploadEvidenceFile(files.webm, 'video/webm');
  check('a real video is accepted', r.status === 201 && r.body.contentType === 'video/webm', JSON.stringify(r.body).slice(0, 120));
  const video = r.body;
  r = await uploadEvidenceFile(files.pdfAsJpg, 'image/jpeg');
  check('a PDF named .jpg is refused from its bytes', r.status === 400 && /does not look like a photo or video/.test(r.body.message), String(r.status));
  r = await uploadEvidenceFile(files.big, 'video/mp4');
  check('a file over 50 MB is refused with a plain reason', r.status === 413 && /larger than 50 MB/.test(r.body.message), String(r.status));
  const html = new FormData();
  html.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'x.html');
  r = await api('POST', '/api/public/evidence-upload', null, html);
  check('a web page is refused before it is stored', r.status === 400, String(r.status));

  // Submitting: the server rebuilds the list from storage.
  const docUpload = new FormData();
  docUpload.append('file', new Blob([fs.readFileSync(files.jpeg)], { type: 'image/jpeg' }), 'doc.jpg');
  docUpload.append('path', 'motor-claims/evidence-test');
  const otherFolder = (await api('POST', '/api/public/upload', null, docUpload)).body.url;
  r = await api('POST', '/api/submit-form', null, { formType: 'Motor Claim', formData: { policyNumber: `POL-EV-${TAG}`, insuredSurname: 'Evidence', insuredFirstName: 'Guest', email: `nf.ev.guest.${TAG}@example.com`, evidenceFiles: [{ url: otherFolder, name: 'x.jpg' }] }, guest: { name: 'Guest Evidence', email: `nf.ev.guest.${TAG}@example.com` } });
  check('a claim cannot list a file from another folder as evidence', r.status === 400, String(r.status));
  r = await api('POST', '/api/submit-form', null, { formType: 'Motor Claim', formData: { policyNumber: `POL-EV-${TAG}`, email: `nf.ev.guest.${TAG}@example.com`, evidenceFiles: Array.from({ length: 11 }, () => ({ url: photo.url, name: 'a.jpg' })) }, guest: { name: 'Guest Evidence', email: `nf.ev.guest.${TAG}@example.com` } });
  check('more than 10 with the claim is refused', r.status === 400 && /up to 10 photos and videos at a time/.test(r.body.message), String(r.status));

  const ownerAuth = await signIn(owner.email, pass);
  r = await api('POST', '/api/submit-form', ownerAuth.token, { formType: 'Motor Claim', formData: { policyNumber: `POL-EV-${TAG}`, insuredSurname: 'Eze', insuredFirstName: 'Chinedu', email: owner.email, evidenceFiles: [{ ...photo, contentType: 'video/mp4', size: 1 }, video] } });
  check('a signed-in customer can send a claim with photos and videos', r.status === 201, String(r.status));
  const claimId = r.body.documentId;
  const claimRef = db.collection('motor-claims').doc(claimId);
  let stored = (await claimRef.get()).data().evidenceFiles || [];
  check('the stored list takes the type and size from storage, not the browser', stored.length === 2 && stored[0].contentType === 'image/jpeg' && stored[0].size === photo.size && /^ev-[0-9a-f]{8}$/.test(stored[0].key), JSON.stringify(stored.map((f) => [f.key, f.contentType, f.size])));
  r = await api('POST', '/api/submit-form', ownerAuth.token, { formType: 'Motor Claim', formData: { policyNumber: `POL-NOEV-${TAG}`, email: owner.email } });
  check('a claim without photos is stored without an evidence list (as before)', r.status === 201 && !('evidenceFiles' in (await db.collection('motor-claims').doc(r.body.documentId).get()).data()));

  // Downloads: owner and the unit's staff only.
  const strangerAuth = await signIn(stranger.email, pass);
  const motorOfficer = await signIn(USERS['claims-motor']);
  const download = (token, key) => fetch(`${API}/api/forms/motor-claims/${claimId}/claim-documents/${key}`, { headers: { Authorization: `Bearer ${token}`, Origin: SITE } });
  check('the owner can download their photo', (await download(ownerAuth.token, stored[0].key)).status === 200);
  check('another customer cannot', (await download(strangerAuth.token, stored[0].key)).status === 403);
  const staffRes = await download(motorOfficer.token, stored[1].key);
  check('a motor claims officer can, with the stored type', staffRes.status === 200 && staffRes.headers.get('content-type') === 'video/webm', `${staffRes.status} ${staffRes.headers.get('content-type')}`);
  const fireClaim = await api('POST', '/api/submit-form', ownerAuth.token, { formType: 'Fire Special Perils Claim', formData: { policyNumber: `POL-FIRE-${TAG}`, email: owner.email, evidenceFiles: [photo] } });
  const fireKey = (await db.collection(fireClaim.body.collectionName).doc(fireClaim.body.documentId).get()).data().evidenceFiles?.[0]?.key;
  const fireRes = await fetch(`${API}/api/forms/${fireClaim.body.collectionName}/${fireClaim.body.documentId}/claim-documents/${fireKey}`, { headers: { Authorization: `Bearer ${motorOfficer.token}`, Origin: SITE } });
  check('a motor officer cannot open photos on a fire claim', fireRes.status === 403, String(fireRes.status));

  // Adding later: owner or staff; the browser never writes the list itself.
  const more = (await uploadEvidenceFile(files.jpeg, 'image/jpeg')).body;
  r = await api('POST', `/api/claims/motor-claims/${claimId}/evidence`, strangerAuth.token, { files: [more] });
  check('another customer cannot add to the claim', r.status === 403, String(r.status));
  r = await api('POST', `/api/claims/motor-claims/${claimId}/evidence`, ownerAuth.token, { files: [more] });
  check('the owner can add more later', r.status === 200 && r.body.evidenceFiles.length === 3, String(r.status));
  check('the browser cannot write the list directly (rules)', await (async () => {
    try { await firestoreClient.updateDoc(firestoreClient.doc(motorOfficer.store, 'motor-claims', claimId), { evidenceFiles: [] }); return false; } catch (e) { return /permission/i.test(String(e.code)); }
  })());
  const extra = [];
  for (let i = 0; i < 10; i++) extra.push((await uploadEvidenceFile(files.jpeg, 'image/jpeg')).body);
  r = await api('POST', `/api/claims/motor-claims/${claimId}/evidence`, ownerAuth.token, { files: extra });
  check('up to 10 at a time', r.status === 200 && r.body.evidenceFiles.length === 13, `${r.status} ${r.body.evidenceFiles?.length}`);
  const tooMany = [];
  for (let i = 0; i < 8; i++) tooMany.push((await uploadEvidenceFile(files.jpeg, 'image/jpeg')).body);
  r = await api('POST', `/api/claims/motor-claims/${claimId}/evidence`, ownerAuth.token, { files: tooMany });
  check('a claim holds at most 20', r.status === 400, `${r.status} ${r.body.message}`);
  await claimRef.update({ evidenceFiles: (await claimRef.get()).data().evidenceFiles.slice(0, 3) });

  // In the browser: a hand-written claim page (Livestock), with progress and removal.
  const page = await newPage(browser);
  await signInAs(page, owner.email, pass);
  await page.goto(`${SITE}/claims/livestock`);
  await page.locator('input[name="policyNumber"]').waitFor({ timeout: 60000 });
  await fillLegacySteps(page, owner.email);
  await page.getByTestId('evidence-input').setInputFiles([files.jpeg, files.webm, files.pdfAsJpg]);
  await page.getByTestId('evidence-pending').first().waitFor({ timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="evidence-item"]').length >= 2, null, { timeout: 30000 });
  await page.getByText(/not-a-photo\.jpg|does not look like a photo/).first().waitFor({ timeout: 15000 });
  check('the bad file is shown with the reason, the good ones as added', (await page.getByTestId('evidence-item').count()) === 2);
  await shot(page, 'evidence-1-claim-form');
  await page.getByRole('button', { name: 'Remove not-a-photo.jpg' }).click();
  await page.getByRole('button', { name: 'Remove walkround.webm' }).click();
  check('a file can be removed before submitting', (await page.getByTestId('evidence-item').count()) === 1);
  const sent = page.waitForResponse((res) => res.url().endsWith('/api/submit-form') && res.request().method() === 'POST', { timeout: 90000 });
  await page.getByRole('button', { name: /Submit/ }).last().click();
  const dialogSubmit = page.getByRole('dialog').getByRole('button', { name: /^Submit/ });
  if (await dialogSubmit.isVisible({ timeout: 5000 }).catch(() => false)) await dialogSubmit.click();
  const sentRes = await sent;
  const sentBody = await sentRes.json().catch(() => ({}));
  check('the hand-written page sends the claim with its photo', sentRes.status() === 201, String(sentRes.status()));
  const livestock = (await db.collection(sentBody.collectionName).doc(sentBody.documentId).get()).data();
  check('the stored claim lists the one photo kept', livestock?.evidenceFiles?.length === 1 && livestock.evidenceFiles[0].name === 'bumper-damage.jpg', JSON.stringify(livestock?.evidenceFiles?.map((f) => f.name)));
  await page.context().close();

  // Staff preview.
  const staff = await newPage(browser);
  await browserSignIn(staff, USERS['claims-motor']);
  await staff.goto(`${SITE}/admin/form/motor-claims/${claimId}`);
  await staff.getByTestId('claim-evidence-gallery').waitFor({ timeout: 30000 });
  await staff.getByTestId('evidence-image').first().waitFor({ timeout: 20000 });
  check('staff see the photos as previews', await staff.getByTestId('evidence-image').first().evaluate((img) => img.complete && img.naturalWidth > 0));
  await staff.getByRole('button', { name: /^Play / }).first().click();
  await staff.getByTestId('evidence-video').waitFor({ timeout: 20000 });
  const playable = await staff.getByTestId('evidence-video').evaluate((v) => new Promise((resolve) => {
    if (v.readyState >= 1) return resolve(true);
    v.onloadedmetadata = () => resolve(true);
    v.onerror = () => resolve(false);
    setTimeout(() => resolve(false), 10000);
  }));
  check('staff can play the video', playable);
  await staff.getByTestId('claim-evidence-gallery').scrollIntoViewIfNeeded();
  await shot(staff, 'evidence-2-staff-preview');
  await staff.context().close();

  // The customer's claim page: add more later.
  for (const [label, options] of [['desktop', DESKTOP], ['phone', PHONE]]) {
    const customer = await newPage(browser, options);
    await signInAs(customer, owner.email, pass);
    await customer.goto(`${SITE}/submission/motor-claims/${claimId}`);
    await customer.getByTestId('claim-evidence-gallery').waitFor({ timeout: 30000 });
    if (label === 'desktop') {
      await customer.getByTestId('claim-evidence-gallery').getByTestId('evidence-input').setInputFiles([files.jpeg]);
      await customer.getByTestId('evidence-send').waitFor({ timeout: 20000 });
      await shot(customer, 'evidence-3-customer-add');
      await customer.getByTestId('evidence-send').click();
      await customer.getByText(/added to your claim/).waitFor({ timeout: 20000 });
      check('the customer can add a photo later from their claim page', (await claimRef.get()).data().evidenceFiles.length === 4);
    }
    check(`no sideways scroll on the customer's claim page (${label})`, await noSidewaysScroll(customer));
    await customer.getByTestId('claim-evidence-gallery').scrollIntoViewIfNeeded();
    await shot(customer, `evidence-4-customer-${label}`);
    await customer.context().close();
  }
}

// ---------------------------------------------------------------------------------------------
const SECTION_RUNNERS = { decisions, settings, evidence: evidenceSection, drafts };

(async () => {
  const browser = await chromium.launch();
  try {
    for (const name of SECTIONS) {
      if (!SECTION_RUNNERS[name]) throw new Error(`Unknown section ${name}`);
      await SECTION_RUNNERS[name](browser);
    }
  } finally {
    await browser.close();
    for (const uid of createdUsers) {
      await db.collection('userroles').doc(uid).delete().catch(() => {});
      await db.collection('staff-settings').doc(uid).delete().catch(() => {});
      await db.collection('users').doc(uid).delete().catch(() => {});
      await getAuth().deleteUser(uid).catch(() => {});
    }
  }
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
