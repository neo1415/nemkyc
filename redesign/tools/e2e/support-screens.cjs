// Screenshots of the support desk, at 1280 and 390 wide (device scale 1), against the local
// emulators (fake data only). Needs the emulators, the backend, Vite and the seed
// (redesign/tools/seed-emulator.cjs). It deletes the emulator's support tickets first, so the
// references start again at NEM-T-1001, then makes a realistic set through the API.
// Optional third argument: an email HTML file captured by support-tickets.cjs (support-staff-email-*.html),
// rendered as the super admin sees it.
// Run from the repo root:
//   NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/support-screens.cjs <out-dir> [email.html]
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');
const { getStorage } = req('firebase-admin/storage');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const OUT = process.argv[2];
const EMAIL_HTML = process.argv[3];
if (!OUT) { console.error('Usage: support-screens.cjs <out-dir> [email.html]'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });

const SITE = process.env.FRONTEND_URL || 'http://localhost:5173';
const API = `http://localhost:${process.env.PORT || 3002}`;
const PASSWORD = process.env.SEED_PASSWORD || 'Emulator-Only-Pass-1!';
const CUSTOMER = 'adaeze.okafor@example.com';
const ADMIN = 'ifeoma.chukwu.admin@example.com';
const SUPER = process.env.SEED_SUPER_ADMIN || 'olumide.adeleke.super@example.com';
const SIZES = [['1280', { width: 1280, height: 860 }], ['390', { width: 390, height: 844 }]];
const RUN = String(Date.now()).slice(-5);

initializeApp({ projectId: 'demo-nemforms', storageBucket: process.env.FIREBASE_STORAGE_BUCKET || 'demo-nemforms.appspot.com' });
const db = getFirestore();
const problems = [];

async function wipeTickets() {
  const snap = await db.collection('support-tickets').get();
  for (const d of snap.docs) {
    for (const f of d.data().attachments || []) await getStorage().bucket().file(f.path).delete({ ignoreNotFound: true }).catch(() => {});
    await d.ref.delete();
  }
  await db.collection('support-ticket-counters').doc('tickets').delete();
}

async function token(email) {
  const r = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
  });
  return (await r.json()).idToken;
}
async function call(method, route, auth, body) {
  const r = await fetch(`${API}${route}`, {
    method, headers: { 'Content-Type': 'application/json', Origin: SITE, ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) problems.push(`${method} ${route}: ${r.status} ${JSON.stringify(data)}`);
  return data;
}
async function report(fields, files = []) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  for (const [name, bytes, type] of files) form.append('files', new Blob([bytes], { type }), name);
  const r = await fetch(`${API}/api/public/support-tickets`, { method: 'POST', headers: { Origin: SITE }, body: form });
  const data = await r.json().catch(() => ({}));
  if (r.status !== 201) problems.push(`report: ${r.status} ${JSON.stringify(data)}`);
  return data.ref;
}

(async () => {
  const browser = await chromium.launch();
  await wipeTickets();

  // A real screenshot to attach: the motor claim form as a phone shows it.
  const grab = await (await browser.newContext({ viewport: { width: 390, height: 700 }, deviceScaleFactor: 1 })).newPage();
  await grab.goto(`${SITE}/claims/motor`);
  await grab.waitForTimeout(3000);
  const formShot = await grab.screenshot();
  await grab.context().close();
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

  // ---------- a realistic set of tickets ----------
  const refs = {};
  refs.motor = await report({ category: 'technical', description: 'I filled in the motor claim form and pressed Submit, but it said "Submission failed" three times.\nI am using an Android phone. Screenshot attached.', email: `tolu.bankole.${RUN}@example.com`, name: 'Tolu Bankole (TEST)', page: '/claims/motor' }, [['submission-failed.png', formShot, 'image/png']]);
  refs.cac = await report({ category: 'submission', description: 'I uploaded my CAC certificate but the page says "File could not be read". The file is a PDF of 2 MB.', email: `kemi.adebayo.${RUN}@example.com`, name: 'Kemi Adebayo (TEST)', page: '/kyc/corporate' }, [['cac-certificate.pdf', pdf, 'application/pdf']]);
  refs.link = await report({ category: 'account', description: 'I did not get the email with the link to create my account. I asked for it twice yesterday.', email: `musa.ibrahim.${RUN}@example.com`, name: 'Musa Ibrahim (TEST)' });
  refs.payout = await report({ category: 'inquiry', description: 'How long does it take to pay a burglary claim after the loss adjuster visits?', email: `ngozi.eze.${RUN}@example.com`, name: 'Ngozi Eze (TEST)', page: '/dashboard' });
  refs.other = await report({ category: 'other', description: 'The phone number in the website footer is not going through.', email: `bayo.ade.${RUN}@example.com`, page: '/' });
  refs.burglary = await report({ category: 'technical', description: 'The burglary claim form stops at step 3. When I press Next nothing happens.', email: `chinedu.eze.${RUN}@example.com`, name: 'Chinedu Eze (TEST)', page: '/claims/burglary' });

  const admin = await token(ADMIN);
  const superToken = await token(SUPER).catch(() => null);
  const staff = (await call('GET', '/api/support-tickets/staff-members', admin)).members || [];
  const ifeoma = staff.find((m) => /ifeoma/i.test(m.name)) || staff[0];
  await call('POST', `/api/support-tickets/${refs.motor}/assign`, superToken || admin, { uid: ifeoma.uid });
  await call('POST', `/api/support-tickets/${refs.motor}/messages`, admin, { text: 'Thank you, Tolu. We can see the error on our side. Could you tell us which step you were on when it failed?' });
  await call('POST', `/api/support-tickets/${refs.motor}/status`, admin, { status: 'waiting' });
  await call('POST', `/api/support-tickets/${refs.cac}/assign`, admin, { uid: ifeoma.uid });
  await call('POST', `/api/support-tickets/${refs.cac}/status`, admin, { status: 'in_progress' });
  await call('POST', `/api/support-tickets/${refs.link}/messages`, admin, { text: 'We have sent the link again. Please check your spam folder too.' });
  await call('POST', `/api/support-tickets/${refs.link}/status`, admin, { status: 'resolved' });

  for (const [size, viewport] of SIZES) {
    const open = async () => {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
      const page = await context.newPage();
      page.on('pageerror', (e) => problems.push(`${size}: page error: ${e.message}`));
      return page;
    };
    const signIn = async (page, email) => {
      await page.goto(`${SITE}/signin`);
      await page.waitForSelector('#email', { timeout: 60000 });
      await page.fill('#email', email);
      await page.fill('#password', PASSWORD);
      await page.click('button[type=submit]');
      await page.waitForURL((u) => !/signin/.test(u.pathname), { timeout: 60000 });
      await page.waitForTimeout(1500);
    };
    const shot = async (page, name, { wait = 1200, fullPage = true, dialog = false } = {}) => {
      await page.waitForTimeout(wait);
      // A dialog scrolls inside itself: grow the window until the whole dialog fits.
      if (dialog) {
        const h = await page.locator('[data-testid=help-dialog]').evaluate((el) => { el.scrollTop = 0; return el.scrollHeight; });
        const before = page.viewportSize();
        await page.setViewportSize({ width: before.width, height: Math.max(before.height, Math.ceil(h / 0.92) + 40) });
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(OUT, `${name}-${size}.png`) });
        await page.setViewportSize(before);
        console.log(`${name}-${size}.png`);
        return;
      }
      // In the staff panel the <main> scrolls, not the page: grow the window to fit it once.
      const before = page.viewportSize();
      const needed = fullPage ? await page.evaluate(() => {
        window.scrollTo(0, 0);
        const main = document.querySelector('main#main');
        if (!main || main.scrollHeight <= main.clientHeight) return 0;
        main.scrollTop = 0;
        return window.innerHeight + main.scrollHeight - main.clientHeight;
      }) : 0;
      if (needed > before.height) await page.setViewportSize({ width: before.width, height: needed });
      await page.waitForTimeout(150);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 0) problems.push(`${size}: ${name} scrolls sideways by ${overflow}px`);
      await page.screenshot({ path: path.join(OUT, `${name}-${size}.png`), fullPage });
      if (needed > before.height) await page.setViewportSize(before);
      console.log(`${name}-${size}.png`);
    };

    // ---------- customer: Help in the dashboard header, the form in a dialog ----------
    const customer = await open();
    await signIn(customer, CUSTOMER);
    await customer.goto(`${SITE}/dashboard`);
    await customer.waitForSelector('[data-testid=support-requests]', { timeout: 30000 });
    await shot(customer, 'customer-dashboard-help-button', { fullPage: false });
    await customer.locator('[data-testid=help-button]:visible').first().click();
    await customer.waitForSelector('[data-testid=support-form]', { timeout: 30000 });
    await customer.getByLabel(/Problem with a submission/).check();
    await customer.getByTestId('report-description').fill('My motor claim shows "Step 2 of 5" on my dashboard, but the assessor already visited last week.');
    await customer.setInputFiles('[data-testid=attachment-input]', { name: 'dashboard.png', mimeType: 'image/png', buffer: formShot });
    await customer.waitForTimeout(300);
    await customer.locator('[data-testid=help-dialog]').evaluate((el) => { el.scrollTop = 0; });
    await shot(customer, 'customer-help-form', { dialog: true });
    await customer.getByRole('button', { name: 'Send to support' }).click();
    await customer.waitForSelector('[data-testid=report-sent]', { timeout: 30000 });
    await shot(customer, 'customer-help-sent', { dialog: true });

    // ---------- guest: Help on a form page (navbar and the form frame) ----------
    const guest = await open();
    await guest.goto(`${SITE}/claims/motor`);
    await guest.locator('[data-testid=help-button]:visible').first().waitFor({ timeout: 60000 });
    await shot(guest, 'form-page-help', { wait: 2000 });
    await guest.goto(`${SITE}/`);
    await shot(guest, 'landing-help-button', { wait: 2000, fullPage: false });

    // ---------- staff: list, board, ticket with history ----------
    const desk = await open();
    await signIn(desk, ADMIN);
    await desk.evaluate(() => window.localStorage.clear());
    await desk.goto(`${SITE}/admin/support`);
    await desk.waitForSelector('[data-testid=tickets-list]', { timeout: 30000 });
    await shot(desk, 'staff-list');
    await desk.getByLabel('Category').selectOption('technical');
    await shot(desk, 'staff-list-filtered-technical', { wait: 400 });
    await desk.getByLabel('Category').selectOption('all');
    await desk.getByRole('button', { name: 'Board' }).click();
    await desk.waitForSelector('[data-testid=tickets-board]');
    await shot(desk, 'staff-board');
    if (size === '390') {
      const scrolls = await desk.locator('[data-testid=tickets-board]').evaluate((el) => el.scrollWidth > el.clientWidth);
      if (!scrolls) problems.push('390: the board does not scroll sideways inside its box');
      await desk.locator('[data-testid=tickets-board]').evaluate((el) => { el.scrollLeft = el.scrollWidth; });
      await shot(desk, 'staff-board-scrolled', { wait: 300 });
    }
    await desk.goto(`${SITE}/admin/support/${refs.motor}`);
    await desk.waitForSelector('[data-testid=ticket-history]', { timeout: 30000 });
    await shot(desk, 'staff-ticket-history');
    await desk.locator('[data-testid=help-button]:visible').first().click();
    await desk.waitForSelector('[data-testid=open-support-desk]', { timeout: 30000 });
    await shot(desk, 'staff-help-dialog', { dialog: true });

    // ---------- the super admin email ----------
    if (EMAIL_HTML) {
      const mail = await open();
      await mail.setContent(fs.readFileSync(EMAIL_HTML, 'utf8'));
      await shot(mail, 'super-admin-email', { wait: 300 });
      await mail.context().close();
    }

    for (const page of [customer, guest, desk]) await page.context().close();
  }
  await browser.close();
  if (problems.length) { console.error(`\n${problems.length} problem(s):\n${problems.join('\n')}`); process.exit(1); }
  console.log('\nNo page errors, no sideways scroll.');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
