// Staff invites, registration paths and the idle sign-out, in a real browser against the emulators.
//
//  1. A super admin adds a compliance officer; the invite email (captured by the sweep backend's
//     mail sink) carries a temporary password; signing in with it forces a new password first;
//     then the staff panel opens with the compliance sidebar. The plain password is stored nowhere.
//  2. An expired temporary password is refused; "Send new password" gives one that works.
//  3. An admin cannot add an admin or a super admin (API and dialog).
//  4. Customer sign-up, email verification, sign-in; broker sign-up lands as a request.
//  5. Guest "create your account" link (accountSetup=1).
//  6. Forgot password from the sign-in page, through the emailed link.
//  7. A long form fill with idle stretches (simulated clock) is not signed out; a warning shows
//     before the idle limit; after the idle sign-out the same form and step come back with answers.
//
// Needs: the emulators, the seed (redesign/tools/seed), a backend started with sweep-backend.cjs
// (mail goes to MAIL_DIR, nothing leaves the machine) and Vite pointed at that backend.
//
//   NODE_PATH=$(npm root -g) MAIL_DIR=<dir the sweep backend writes> \
//     node --env-file=<backend.env> redesign/tools/e2e/staff-invites.cjs [<screenshot-dir>]
//
// Creates its own accounts (timestamped example.com addresses) and deletes them at the end.
const fs = require('fs');
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { chromium } = require('playwright');
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore } = req('firebase-admin/firestore');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');

const PROJECT = process.env.GCLOUD_PROJECT || process.env.PROJECT_ID || '';
if (!PROJECT.startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const MAIL = process.env.MAIL_DIR;
if (!MAIL || !fs.existsSync(MAIL)) {
  console.error('Set MAIL_DIR to the folder the sweep backend writes its .eml files to.');
  process.exit(2);
}
const API = process.env.API_URL || `http://localhost:${process.env.PORT}`;
const SITE = process.env.FRONTEND_URL;
const SHOTS = process.argv[2] || null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const SEED_PASSWORD = process.env.SEED_PASSWORD || 'Emulator-Only-Pass-1!';
const USERS = {
  superAdmin: 'olumide.adeleke.super@example.com',
  admin: 'ifeoma.chukwu.admin@example.com',
};
const DESKTOP = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true };

adminInit({ projectId: PROJECT });
const db = getFirestore();
const TAG = Date.now();
const created = []; // emails to delete at the end
const results = [];
const check = (name, ok, detail = '') => {
  results.push(Boolean(ok));
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  - ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------
// Helpers

let appCount = 0;
async function clientToken(email, password) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT, authDomain: 'localhost' }, `si${appCount++}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, password);
  return auth.currentUser.getIdToken();
}
async function api(method, route, token, body) {
  const r = await fetch(`${API}${route}`, {
    method,
    headers: { Origin: SITE, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const exchange = (token) => api('POST', '/api/exchange-token', null, { idToken: token });

// ---- Staff two-step sign-in by emailed code (STAFF_EMAIL_2FA, on by default) ----
const codeMails = (address) => mailTo(address).filter((m) => /Sign-in code: \d{6}/.test(m.text));
async function newCode(address, before, timeout = 20000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const mails = codeMails(address);
    if (mails.length > before) return (mails[mails.length - 1].text.match(/Sign-in code: (\d{6})/) || [])[1];
    await sleep(300);
  }
  return null;
}
/** An ID token whose sign-in has passed the emailed code when the backend asks for one. */
async function staffToken(email, password) {
  const before = codeMails(email).length;
  const token = await clientToken(email, password);
  const ex = await exchange(token);
  if (ex.body?.secondStepRequired) {
    const code = await newCode(email, before);
    const v = await api('POST', '/api/auth/second-step/verify', token, { code, remember: false });
    if (v.status !== 200) throw new Error(`second step refused (${v.status} ${v.body?.code})`);
  }
  return token;
}
/** After pressing Sign in: enters the emailed code if the code screen shows. 'code' or 'none'. */
async function passCodeScreen(page, email, before) {
  const heading = page.getByRole('heading', { name: 'Check your email' });
  const until = Date.now() + 30000;
  while (Date.now() < until) {
    if (await heading.isVisible().catch(() => false)) {
      const code = await newCode(email, before);
      await page.getByLabel('Code').fill(code || '');
      await page.getByRole('button', { name: 'Continue' }).click();
      await heading.waitFor({ state: 'hidden', timeout: 15000 });
      return 'code';
    }
    if (!/\/auth\/signin/.test(new URL(page.url()).pathname)) {
      await sleep(800);
      if (!(await heading.isVisible().catch(() => false))) return 'none';
    }
    await sleep(250);
  }
  return 'none';
}

/** Every captured message to this address, oldest first, decoded. */
function mailTo(address) {
  const out = [];
  for (const f of fs.readdirSync(MAIL).filter((x) => x.endsWith('.eml')).sort()) {
    const raw = fs.readFileSync(path.join(MAIL, f), 'utf8');
    const to = (raw.match(/^X-Envelope-To:\s*(.*)$/im) || [])[1] || '';
    if (!to.toLowerCase().includes(address.toLowerCase())) continue;
    const unfold = raw.replace(/\r\n[ \t]+/g, ' ');
    const decodeWord = (s) => s.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, enc, text) => (enc.toLowerCase() === 'b'
      ? Buffer.from(text, 'base64').toString('utf8')
      : text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (__, h) => String.fromCharCode(parseInt(h, 16)))));
    const subject = decodeWord((unfold.match(/^Subject:\s*(.*)$/im) || [])[1] || '').trim();
    const parts = {};
    const boundary = (raw.match(/boundary="?([^";\r\n]+)"?/i) || [])[1];
    for (const type of ['text/plain', 'text/html']) {
      const at = raw.search(new RegExp(`Content-Type: ${type}`, 'i'));
      if (at === -1) continue;
      const rest = raw.slice(at);
      const bodyAt = rest.indexOf('\r\n\r\n');
      const enc = (rest.slice(0, bodyAt).match(/Content-Transfer-Encoding:\s*(\S+)/i) || [])[1] || '7bit';
      let body = rest.slice(bodyAt + 4);
      if (boundary) body = body.split(`\r\n--${boundary}`)[0];
      if (/quoted-printable/i.test(enc)) body = Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
      else if (/base64/i.test(enc)) body = Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
      parts[type] = body;
    }
    out.push({ file: f, subject, text: parts['text/plain'] || '', html: parts['text/html'] || '' });
  }
  return out;
}
async function waitForMail(address, count = 1, timeout = 20000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const mails = mailTo(address);
    if (mails.length >= count) return mails[mails.length - 1];
    await sleep(300);
  }
  return null;
}
const TEMP_PASSWORD_RE = /\b([A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4}-[A-HJ-NP-Za-km-z2-9]{4})\b/;
const tempPasswordIn = (mail) => (mail && (mail.text.match(TEMP_PASSWORD_RE) || mail.html.match(TEMP_PASSWORD_RE)) || [])[1] || null;

/** A Firebase action link (the emulator's own handler) opened on our own action page instead. */
function onOurActionPage(link) {
  const u = new URL(link.replace(/&amp;/g, '&'));
  return `${SITE}/resetpassword?${u.searchParams.toString()}`;
}

async function newPage(browser, options = DESKTOP) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  (page error: ${e.message})`));
  if (process.env.DEBUG) page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`  (console ${m.type()}: ${m.text().slice(0, 200)})`); });
  return page;
}
async function signInPage(page, email, password, { code = true } = {}) {
  const before = codeMails(email).length;
  await page.goto(`${SITE}/auth/signin`);
  await page.fill('#email', email);
  await page.fill('#password', password);
  await page.getByRole('button', { name: /^sign in$/i }).first().click();
  return code ? passCodeScreen(page, email, before) : 'none';
}
const shot = async (page, name) => {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
};
const noSidewaysScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function containsAnywhere(secret, uid) {
  const hits = [];
  const scan = (label, data) => { if (JSON.stringify(data || {}).includes(secret)) hits.push(label); };
  for (const col of ['users', 'userroles', 'staffInvites', 'loginMetadata']) scan(col, (await db.collection(col).doc(uid).get()).data());
  for (const col of ['eventLogs', 'auditLogs', 'security-events', 'audit-logs']) {
    const snap = await db.collection(col).orderBy('timestamp', 'desc').limit(200).get().catch(() => null);
    snap?.forEach((d) => scan(`${col}/${d.id}`, d.data()));
  }
  return hits;
}
async function eventsFor(uid) {
  const snap = await db.collection('eventLogs').where('targetId', '==', uid).get();
  return snap.docs.map((d) => d.data().action);
}

// ---------------------------------------------------------------------------------------------
// 1. Add staff, invite email, forced password change, staff panel

async function staffInvite(browser) {
  console.log('\n# Staff invite');
  const email = `ngozi.eze.${TAG}@example.com`;
  created.push(email);
  const page = await newPage(browser);
  await signInPage(page, USERS.superAdmin, SEED_PASSWORD);
  await page.waitForURL((u) => u.pathname.startsWith('/admin'), { timeout: 60000 });
  await page.goto(`${SITE}/admin/users`);
  await page.getByRole('button', { name: 'Add staff' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Full name').waitFor();
  const roleOptions = await dialog.getByLabel('Role').locator('option').allInnerTexts();
  check('a super admin can choose every staff role', ['Compliance', 'Claims', 'Admin', 'Super admin'].every((r) => roleOptions.some((o) => o.toLowerCase().includes(r.toLowerCase()))), roleOptions.join(', '));
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  check('an empty form says what is missing', await dialog.getByText(/full name/i).count() > 1);
  await dialog.getByLabel('Full name').fill('Ngozi Eze (TEST)');
  await dialog.getByLabel('Work email').fill(email);
  await dialog.getByLabel('Role').selectOption({ label: 'Compliance' }).catch(() => dialog.getByLabel('Role').selectOption('compliance'));
  await dialog.getByLabel('Department').selectOption('Compliance');
  await shot(page, 'add-staff-dialog-1280');
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(300);
  check('the Add staff dialog fits a 390px screen', await noSidewaysScroll(page));
  await shot(page, 'add-staff-dialog-390');
  await page.setViewportSize({ width: 1280, height: 860 });
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  await dialog.getByText('Invite sent').waitFor({ timeout: 30000 });
  check('the dialog confirms the invite and when it expires', /expires|until/i.test(await dialog.innerText()));
  await shot(page, 'add-staff-sent-1280');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.getByText(email).first().waitFor({ timeout: 15000 });
  await sleep(1000);
  const row = await page.locator('tr', { hasText: email }).first().innerText({ timeout: 5000 }).catch((e) => `(no row: ${e.message.split('\n')[0]})`);
  check('the new person shows in the list as invited', /Invite pending/i.test(row), row.replace(/\s+/g, ' ').slice(0, 160));

  const mail = await waitForMail(email);
  check('the invite email was sent', Boolean(mail), mail?.subject);
  const temp = tempPasswordIn(mail);
  check('it carries a temporary password and the sign-in link', Boolean(temp) && mail.text.includes(`${SITE}/auth/signin`) && /72 hours|expires/i.test(mail.text));
  check('it names the role and department', /Compliance/.test(mail.text));
  if (SHOTS && mail) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    await p.setContent(mail.html, { waitUntil: 'load' });
    await p.screenshot({ path: path.join(SHOTS, 'invite-email-1280.png'), fullPage: true });
    await p.setViewportSize({ width: 390, height: 844 });
    await p.screenshot({ path: path.join(SHOTS, 'invite-email-390.png'), fullPage: true });
    await p.close();
  }

  const user = await getAuth().getUserByEmail(email);
  const invite = (await db.collection('staffInvites').doc(user.uid).get()).data() || {};
  const roles = (await db.collection('userroles').doc(user.uid).get()).data() || {};
  check('the profile has the role, department and the forced change', roles.role === 'compliance' && roles.department === 'Compliance' && roles.mustChangePassword === true);
  check('only a hash of the temporary password is stored', invite.tempPassword?.algo === 'scrypt' && typeof invite.tempPassword.hash === 'string' && !JSON.stringify(invite).includes(temp));
  check('the plain temporary password is in no document or log', (await containsAnywhere(temp, user.uid)).length === 0);

  // The server refuses everything but the password change until it is done.
  const codesBefore = codeMails(email).length;
  const token = await clientToken(email, temp);
  const ex = await exchange(token);
  check('signing in with it opens a session that must change the password', ex.status === 200 && ex.body.mustChangePassword === true, `${ex.status}`);
  if (ex.body.secondStepRequired) {
    const first = await api('POST', '/api/users/change-password', token, { currentPassword: temp, newPassword: 'Not-Yet-12345' });
    check('on a temporary password the emailed code still comes first', first.status === 403 && first.body.code === 'SECOND_STEP_REQUIRED', `${first.status} ${first.body.code}`);
    const code = await newCode(email, codesBefore);
    const v = await api('POST', '/api/auth/second-step/verify', token, { code, remember: false });
    check('the code is accepted', v.status === 200, `${v.status}`);
  }
  const blocked = await api('GET', '/api/users', token);
  check('the backend refuses other calls until the password is changed', blocked.status === 403 && blocked.body.code === 'PASSWORD_CHANGE_REQUIRED', `${blocked.status} ${blocked.body.code}`);
  const shortPw = await api('POST', '/api/users/change-password', token, { currentPassword: temp, newPassword: 'short1' });
  check('a new password under the rule is refused', shortPw.status === 400, `${shortPw.status}`);

  // In the browser.
  const staff = await newPage(browser);
  // The API sign-in above just sent a code; a new one may be sent 30 seconds later.
  await sleep(31000);
  const staffCodeScreen = await signInPage(staff, email, temp);
  if (process.env.EXPECT_EMAIL_CODE !== 'off') check('the new staff member gets the emailed code before the password page', staffCodeScreen === 'code', staffCodeScreen);
  await staff.waitForURL((u) => u.pathname === '/auth/password-reset', { timeout: 60000 });
  await staff.locator('#newPassword').waitFor({ timeout: 30000 });
  check('first sign-in goes straight to choosing a password', true);
  check('the temporary password is not asked for again', await staff.locator('#currentPassword').count() === 0);
  await shot(staff, 'forced-password-change-1280');
  await staff.setViewportSize({ width: 390, height: 844 });
  check('the password page fits a 390px screen', await noSidewaysScroll(staff));
  await staff.locator('#newPassword').fill('abcdefgh');
  await staff.locator('#newPassword').blur();
  await shot(staff, 'forced-password-change-390');
  await staff.setViewportSize({ width: 1280, height: 860 });
  // A reload forgets the carried-over password (memory only), and other pages send them back here.
  await staff.goto(`${SITE}/admin`);
  await staff.waitForURL((u) => u.pathname === '/auth/password-reset', { timeout: 20000 });
  await staff.locator('#currentPassword').waitFor({ timeout: 20000 });
  check('other pages send them back to it (after a reload it asks for the temporary password)', true);
  await staff.locator('#currentPassword').fill(temp);
  const newPassword = `Ngozi-Own-${TAG % 10000}a`;
  await staff.locator('#newPassword').fill(newPassword);
  await staff.locator('#confirmPassword').fill(newPassword);
  await staff.getByRole('button', { name: 'Save password and continue' }).click();
  const codesAtChange = codeMails(email).length;
  await staff.waitForURL((u) => u.pathname === '/admin', { timeout: 60000 }).catch(async (e) => {
    console.log(`  (still on ${staff.url()}: ${(await staff.locator('main, body').first().innerText()).slice(0, 300).replace(/\s+/g, ' ')})`);
    throw e;
  });
  const aside = staff.locator('aside, nav').first();
  await aside.waitFor();
  await sleep(1500);
  const sidebar = await staff.locator('body').innerText();
  if (process.env.DEBUG) console.log('  (sidebar: ' + sidebar.replace(/\s+/g, ' ').slice(0, 400) + ' | users links ' + await staff.locator('a[href="/admin/users"]').count() + ')');
  check('they land in the staff panel with the compliance sidebar', /KYC/.test(sidebar) && /CDD/.test(sidebar) && await staff.locator('a[href="/admin/users"]').count() === 0 && await staff.locator('a[href="/admin/events-log"]').count() === 0);
  await staff.reload();
  await sleep(2500);
  check('they are still signed in after a reload (signed in again with the new password)', new URL(staff.url()).pathname === '/admin');
  check('no second code is asked for after the password change', codeMails(email).length === codesAtChange && !(await staff.getByRole('heading', { name: 'Check your email' }).isVisible().catch(() => false)));

  const after = (await db.collection('userroles').doc(user.uid).get()).data() || {};
  const inviteAfter = (await db.collection('staffInvites').doc(user.uid).get()).data() || {};
  check('the forced change is cleared and the hash deleted', after.mustChangePassword === undefined && inviteAfter.tempPassword === undefined && inviteAfter.status === 'active');
  const usedAgain = await clientToken(email, temp).then(() => true, () => false);
  check('the temporary password no longer works', !usedAgain);
  const events = await eventsFor(user.uid);
  check('each step is in the events log', ['staff-invite-created', 'staff-invite-email-sent', 'staff-first-password-set'].every((a) => events.includes(a)), events.join(', '));
  await staff.context().close();
  await page.context().close();
}

// ---------------------------------------------------------------------------------------------
// 2. Expired temporary password, then a new one

async function expiredPassword(browser) {
  console.log('\n# Expired temporary password');
  const email = `musa.danjuma.${TAG}@example.com`;
  created.push(email);
  const superToken = await staffToken(USERS.superAdmin, SEED_PASSWORD);
  const add = await api('POST', '/api/users/create', superToken, { fullName: 'Musa Danjuma (TEST)', email, role: 'compliance', department: 'Compliance' });
  check('the API adds a staff member', add.status === 201 && add.body.emailSent === true, `${add.status} ${JSON.stringify(add.body).slice(0, 120)}`);
  if (add.status !== 201) throw new Error(`could not add the staff member (${add.status})`);
  const temp = tempPasswordIn(await waitForMail(email));
  const uid = add.body.user?.uid;
  const invite = (await db.collection('staffInvites').doc(uid).get()).data();
  const past = Date.now() - 60_000;
  await db.collection('staffInvites').doc(uid).update({ expiresAt: typeof invite.expiresAt === 'number' ? past : new Date(past) });

  const ex = await exchange(await clientToken(email, temp));
  check('an expired temporary password gets no session', ex.status === 403 && ex.body.code === 'TEMPORARY_PASSWORD_EXPIRED', `${ex.status} ${ex.body.code}`);
  const page = await newPage(browser);
  await signInPage(page, email, temp, { code: false });
  await page.getByText(/temporary password has expired/i).waitFor({ timeout: 30000 });
  check('the sign-in page says it expired and to ask an admin', /Ask an admin/i.test(await page.locator('body').innerText()));
  check('and they are not left signed in', new URL(page.url()).pathname === '/auth/signin');
  await page.context().close();

  const resend = await api('POST', `/api/users/${uid}/resend-invite`, superToken, {});
  check('"Send new password" issues a new one', resend.status === 200 && resend.body.emailSent === true, `${resend.status}`);
  const fresh = tempPasswordIn(await waitForMail(email, 2));
  check('the new password is different', fresh && fresh !== temp);
  const ex2 = await exchange(await clientToken(email, fresh));
  check('and it works', ex2.status === 200 && ex2.body.mustChangePassword === true, `${ex2.status}`);
  const events = await eventsFor(uid);
  check('the expiry and the resend are logged', events.includes('staff-temp-password-expired') && events.includes('staff-invite-resent'), events.join(', '));

  // Deactivating ends access.
  const off = await api('PUT', `/api/users/${uid}/status`, superToken, { disabled: true });
  const exOff = await exchange(await clientToken(email, fresh).catch(() => null)).catch(() => ({ status: 0 }));
  check('a deactivated staff member cannot sign in', off.status === 200 && exOff.status !== 200, `${off.status}/${exOff.status}`);
}

// ---------------------------------------------------------------------------------------------
// 3. Role policy

async function rolePolicy(browser) {
  console.log('\n# Role policy');
  const adminToken = await staffToken(USERS.admin, SEED_PASSWORD);
  for (const role of ['super admin', 'admin']) {
    const email = `not.allowed.${role.replace(' ', '')}.${TAG}@example.com`;
    const r = await api('POST', '/api/users/create', adminToken, { fullName: 'Not Allowed (TEST)', email, role, department: 'Management' });
    const exists = await getAuth().getUserByEmail(email).then(() => true, () => false);
    check(`an admin cannot add a ${role}`, r.status === 403 && r.body.code === 'ROLE_NOT_ALLOWED' && !exists, `${r.status} ${r.body.code}`);
  }
  const page = await newPage(browser);
  await sleep(31000); // a new sign-in code may be sent 30 seconds after the last
  await signInPage(page, USERS.admin, SEED_PASSWORD);
  await page.waitForURL((u) => u.pathname.startsWith('/admin'), { timeout: 60000 });
  await page.goto(`${SITE}/admin/users`);
  await page.getByRole('button', { name: 'Add staff' }).click();
  const options = (await page.getByRole('dialog').getByLabel('Role').locator('option').allInnerTexts()).join(', ');
  check('the admin\'s dialog offers only compliance and claims', !/admin/i.test(options) && /Compliance/.test(options) && /Claims/.test(options), options);
  await page.context().close();
}

// ---------------------------------------------------------------------------------------------
// 4. Customer and broker sign-up

async function signUps(browser) {
  console.log('\n# Sign-up');
  const email = `chidi.nwosu.${TAG}@example.com`;
  created.push(email);
  const password = 'Chidi-Pass-2026';
  const page = await newPage(browser, PHONE);
  await page.goto(`${SITE}/auth/signup`);
  await page.fill('#name', 'Chidi Nwosu (TEST)');
  await page.fill('#email', email);
  await page.fill('#dateOfBirth', '1990-04-12');
  await page.fill('#password', password);
  await page.fill('#confirmPassword', password);
  check('the sign-up page fits a 390px screen', await noSidewaysScroll(page));
  await page.getByRole('button', { name: /create account/i }).click();
  await page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 60000 });
  check('sign-up lands on the dashboard', true);
  const user = await getAuth().getUserByEmail(email);
  const roles = (await db.collection('userroles').doc(user.uid).get()).data() || {};
  check('the new account is an ordinary customer', roles.role === 'default', roles.role);

  const link = await getAuth().generateEmailVerificationLink(email);
  await page.goto(onOurActionPage(link));
  await page.getByText(/verified/i).first().waitFor({ timeout: 30000 });
  check('the verification link verifies the email', (await getAuth().getUser(user.uid)).emailVerified === true);
  await page.context().close();

  const again = await newPage(browser, PHONE);
  await signInPage(again, email, password);
  await again.waitForURL((u) => u.pathname === '/dashboard', { timeout: 60000 });
  check('they sign in again with their password', true);
  await again.context().close();

  const brokerEmail = `bisi.adebayo.broker.${TAG}@example.com`;
  created.push(brokerEmail);
  const broker = await newPage(browser, PHONE);
  await broker.goto(`${SITE}/auth/broker-signup`);
  await broker.fill('#name', 'Adebayo Brokers (TEST)');
  await broker.fill('#email', brokerEmail);
  await broker.fill('#dateOfBirth', '2015-06-01');
  await broker.fill('#password', password);
  await broker.fill('#confirmPassword', password);
  await broker.getByRole('button', { name: /create|sign up|request/i }).last().click();
  await broker.getByTestId('broker-request-pending').waitFor({ timeout: 60000 });
  const brokerUser = await getAuth().getUserByEmail(brokerEmail);
  const brokerRoles = (await db.collection('userroles').doc(brokerUser.uid).get()).data() || {};
  check('broker sign-up is a request for an admin, not a broker role yet', brokerRoles.role === 'default' && brokerRoles.brokerRequest?.status === 'pending', `${brokerRoles.role} ${brokerRoles.brokerRequest?.status}`);
  await broker.context().close();
}

// ---------------------------------------------------------------------------------------------
// 5. Guest "create your account" link

async function guestAccount(browser) {
  console.log('\n# Guest account link');
  const email = `funke.alabi.guest.${TAG}@example.com`;
  created.push(email);
  const submit = await fetch(`${API}/api/submit-form`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: SITE },
    body: JSON.stringify({ formType: 'Motor Claim', formData: { policyNumber: `POL-${TAG}`, insuredName: 'Funke Alabi (TEST)', email }, guest: { name: 'Funke Alabi (TEST)', email } }),
  });
  check('a guest sends a form', submit.status === 200 || submit.status === 201, `${submit.status}`);
  const ask = await api('POST', '/api/public/guest-account', null, { email, name: 'Funke Alabi (TEST)' });
  const mail = await waitForMail(email);
  const linkUrl = ((mail?.text || '').match(/https?:\/\/\S*account\/confirm\?token=[^\s"<]+/) || [])[0];
  check('the guest is emailed a create-account link', ask.status === 200 && Boolean(linkUrl), `${ask.status}`);

  const page = await newPage(browser, PHONE);
  // The emulator's set-password link points at its own handler; open it on our page instead.
  await page.route('**/emulator/action**', (route) => route.fulfill({ status: 302, headers: { location: onOurActionPage(route.request().url()) } }));
  await page.goto(linkUrl);
  await page.getByRole('button', { name: 'Create my account' }).click();
  await page.waitForURL((u) => u.pathname === '/resetpassword', { timeout: 60000 });
  await page.locator('#dateOfBirth').waitFor({ timeout: 30000 });
  check('the link asks for a password and the date of birth (accountSetup=1)', true);
  const password = 'Funke-Pass-2026';
  await page.fill('#dateOfBirth', '1988-02-20');
  await page.fill('#newPassword', password);
  await page.fill('#confirmPassword', password);
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 60000 });
  await sleep(1500);
  const user = await getAuth().getUserByEmail(email);
  const roles = (await db.collection('userroles').doc(user.uid).get()).data() || {};
  check('the account is a customer with the date of birth saved', roles.role === 'default' && roles.dateOfBirth === '1988-02-20', `${roles.role} ${roles.dateOfBirth}`);
  check('they stay on the dashboard, signed in', new URL(page.url()).pathname === '/dashboard');
  await page.context().close();
}

// ---------------------------------------------------------------------------------------------
// 6. Forgot password

async function forgotPassword(browser) {
  console.log('\n# Forgot password');
  const email = `kemi.ojo.${TAG}@example.com`;
  created.push(email);
  const user = await getAuth().createUser({ email, password: 'Kemi-Old-2026', displayName: 'Kemi Ojo (TEST)' });
  await db.collection('userroles').doc(user.uid).set({ email, name: 'Kemi Ojo (TEST)', role: 'default' });
  const page = await newPage(browser, PHONE);
  await page.goto(`${SITE}/auth/signin`);
  await page.getByRole('link', { name: /forgot/i }).first().click();
  await page.waitForURL((u) => u.pathname === '/auth/reset-password', { timeout: 20000 });
  await page.waitForLoadState('networkidle');
  await sleep(1000);
  await page.fill('#email', email);
  await page.locator('form button[type="submit"]').click();
  await page.getByText(/on its way|check your email/i).first().waitFor({ timeout: 30000 }).catch(async (e) => {
    console.log(`  (reset page: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 300)})`);
    throw e;
  });
  const mail = await waitForMail(email, 1, 30000);
  const link = ((mail?.text || '').match(/https?:\/\/\S*oobCode=[^\s"<]+/) || [])[0];
  check('the reset email arrives with a link', Boolean(link), mail?.subject);
  await page.goto(onOurActionPage(link));
  await page.locator('#newPassword').waitFor({ timeout: 30000 });
  await page.fill('#newPassword', 'Kemi-New-2026');
  await page.fill('#confirmPassword', 'Kemi-New-2026');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await page.waitForURL((u) => u.pathname === '/auth/signin', { timeout: 30000 });
  await signInPage(page, email, 'Kemi-New-2026');
  await page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 60000 });
  check('the new password signs in', true);
  await page.context().close();
}

// ---------------------------------------------------------------------------------------------
// 7. Long form fill with idle stretches (simulated clock)

async function idleSession(browser) {
  console.log('\n# Idle sign-out');
  const email = `tunde.bakare.${TAG}@example.com`;
  created.push(email);
  const password = 'Tunde-Pass-2026';
  const user = await getAuth().createUser({ email, password, displayName: 'Tunde Bakare (TEST)', emailVerified: true });
  await db.collection('userroles').doc(user.uid).set({ email, name: 'Tunde Bakare (TEST)', role: 'default' });

  const context = await browser.newContext(DESKTOP);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(`  (page error: ${e.message})`));
  await page.clock.install();
  await signInPage(page, email, password);
  await page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 60000 });
  await page.goto(`${SITE}/claims/motor`);
  const surname = page.locator('input[name="insuredSurname"]').first();
  await surname.waitFor({ timeout: 30000 });

  // An hour and a half of filling in, with a 50-minute pause between answers (customer limit: 60).
  const answers = [['insuredSurname', 'Bakare'], ['insuredFirstName', 'Tunde'], ['phone', '08030000002']];
  for (const [name, value] of answers) {
    await page.locator(`input[name="${name}"]`).first().fill(value);
    await page.clock.fastForward('50:00');
    await sleep(400);
  }
  const emailField = page.locator('input[name="email"]').first();
  if (!(await emailField.inputValue())) await emailField.fill(email);
  check('2½ hours of filling in with long pauses: still signed in, no warning',
    new URL(page.url()).pathname === '/claims/motor' && await page.getByText('Are you still there?').count() === 0);

  await page.getByRole('button', { name: 'Continue' }).click();
  const reg = page.locator('input[name="registrationNumber"]').first();
  await reg.waitFor({ timeout: 15000 }).catch(async (e) => {
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'debug-idle.png'), fullPage: true });
    throw e;
  });
  await reg.fill('LAG-123-AB');
  await page.getByText(/Saved (on this device|to your account)/).first().waitFor({ timeout: 15000 });

  // Away: the warning comes 2 minutes before the limit.
  await page.clock.fastForward('58:10');
  await page.getByText('Are you still there?').waitFor({ timeout: 15000 });
  check('a warning with a countdown shows before the idle limit', /\d:\d\d/.test(await page.getByRole('alertdialog').innerText()));
  await shot(page, 'session-expiry-warning-1280');
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(300);
  check('the warning fits a 390px screen', await noSidewaysScroll(page));
  await shot(page, 'session-expiry-warning-390');
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.getByRole('button', { name: 'Stay signed in' }).click();
  await sleep(300);
  check('"Stay signed in" keeps them signed in', await page.getByText('Are you still there?').count() === 0 && new URL(page.url()).pathname === '/claims/motor');

  // Away past the limit: signed out, answers kept, back to the same form and step after signing in.
  await page.clock.fastForward('59:00');
  await page.getByText('Are you still there?').waitFor({ timeout: 15000 });
  await page.clock.fastForward('02:10');
  await page.waitForURL((u) => u.pathname === '/auth/signin', { timeout: 30000 });
  await page.getByText(/away for a while/i).waitFor({ timeout: 15000 }).catch(() => {});
  const note = await page.locator('body').innerText();
  check('after the limit they are signed out with a calm note', /away for a while/i.test(note), note.replace(/\s+/g, ' ').slice(0, 200));
  check('the encrypted draft is still on the device', await page.evaluate(() => Boolean(localStorage.getItem('formDraft_motorClaim'))));
  await page.fill('#email', email);
  await page.fill('#password', password);
  await page.getByRole('button', { name: /^sign in$/i }).first().click();
  await page.waitForURL((u) => u.pathname === '/claims/motor', { timeout: 60000 });
  await reg.waitFor({ timeout: 30000 });
  check('signing in returns them to the same form and step', await reg.inputValue() === 'LAG-123-AB', await reg.inputValue());
  await page.getByRole('button', { name: /back|previous/i }).first().click().catch(() => {});
  await surname.waitFor({ timeout: 15000 }).catch(() => {});
  check('with the earlier answers', (await surname.inputValue().catch(() => '')) === 'Bakare');
  await context.close();
}

// ---------------------------------------------------------------------------------------------

async function cleanUp() {
  for (const email of created) {
    const user = await getAuth().getUserByEmail(email).catch(() => null);
    if (!user) continue;
    for (const col of ['users', 'userroles', 'staffInvites', 'loginMetadata', 'sessions-index']) await db.collection(col).doc(user.uid).delete().catch(() => {});
    const sessions = await db.collection('sessions').where('uid', '==', user.uid).get().catch(() => null);
    for (const d of sessions?.docs || []) await d.ref.delete();
    const drafts = await db.collection('form-drafts').where('uid', '==', user.uid).get().catch(() => null);
    for (const d of drafts?.docs || []) await d.ref.delete();
    await getAuth().deleteUser(user.uid).catch(() => {});
  }
  for (const col of ['motor-claims', 'guest-submission-index', 'guest-account-links']) {
    for (const email of created) {
      const snap = await db.collection(col).where('email', '==', email).get().catch(() => null);
      for (const d of snap?.docs || []) await d.ref.delete();
      const snap2 = await db.collection(col).where('submittedBy', '==', email).get().catch(() => null);
      for (const d of snap2?.docs || []) await d.ref.delete();
    }
  }
}

(async () => {
  // Each run adds about four staff members and signs the seeded admins in a few times; the hourly
  // "10 accounts per admin" limit and the sign-in code send window are kept in Firestore, so they
  // are reset here (emulator only) to let the script run back to back.
  for (const email of Object.values(USERS)) {
    const u = await getAuth().getUserByEmail(email);
    await db.collection('rateLimits').doc(u.uid).delete();
    // Likewise the sign-in code send window (5 codes per 15 minutes per person).
    await db.collection('staff-second-step-codes').doc(u.uid).delete();
  }
  const browser = await chromium.launch();
  const only = process.argv.slice(3);
  const suites = { staffInvite, expiredPassword, rolePolicy, signUps, guestAccount, forgotPassword, idleSession };
  try {
    for (const [name, run] of Object.entries(suites)) {
      if (only.length && !only.includes(name)) continue;
      try {
        await run(browser);
      } catch (error) {
        check(`${name} ran to the end`, false, error.message.split('\n')[0]);
      }
    }
  } finally {
    await browser.close();
    await cleanUp();
  }
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
