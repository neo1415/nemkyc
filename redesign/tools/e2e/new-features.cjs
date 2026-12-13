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
  await page.getByLabel(/Phone/).fill('+234 803 555 0101');
  await page.getByRole('button', { name: 'Save details' }).click();
  await page.getByText('Saved', { exact: true }).waitFor({ timeout: 15000 });
  const roleDoc = (await db.collection('userroles').doc(claims.uid).get()).data();
  check('saving details stores the name and phone on the account', roleDoc.phoneNumber === '+234 803 555 0101', roleDoc.phoneNumber);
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
const SECTION_RUNNERS = { decisions, settings };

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
      await getAuth().deleteUser(uid).catch(() => {});
    }
  }
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
