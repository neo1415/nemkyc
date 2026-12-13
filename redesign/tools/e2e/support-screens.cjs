// Screenshots of every support-ticket screen and state, desktop and phone, against the local
// emulators (fake data only). Needs the emulators, the backend, Vite and the seed
// (redesign/tools/seed-emulator.cjs). It deletes the emulator's support tickets first, so the
// references start again at NEM-T-1001 and the "no tickets" screen is real.
// Run from the repo root:
//   NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/support-screens.cjs redesign/screens/new/support
const path = require('path');
const fs = require('fs');
const { chromium, devices } = require('playwright');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const OUT = process.argv[2];
if (!OUT) { console.error('Usage: support-screens.cjs <out-dir>'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });

const SITE = process.env.FRONTEND_URL || 'http://localhost:5173';
const API = `http://localhost:${process.env.PORT || 3002}`;
const PASSWORD = process.env.SEED_PASSWORD || 'Emulator-Only-Pass-1!';
const CUSTOMER = 'adaeze.okafor@example.com';
const ADMIN = 'ifeoma.chukwu.admin@example.com';
const VIEWPORTS = [['desktop', { viewport: { width: 1440, height: 900 } }], ['mobile', devices['iPhone 13']]];
// One address may send 5 reports an hour, so guest addresses differ from run to run.
const RUN = String(Date.now()).slice(-5);
const GUEST_REPORTS = [
  ['The burglary claim form stops at step 3. When I press Next nothing happens.', `chinedu.eze.${RUN}@example.com`, 'Chinedu Eze (TEST)', '/claims/burglary'],
  ['I uploaded my CAC certificate but the page says "File could not be read". The file is a PDF of 2 MB.', `kemi.adebayo.${RUN}@example.com`, '', '/kyc/corporate'],
  ['I did not get the email with the link to create my account. I asked for it twice yesterday.', `musa.ibrahim.${RUN}@example.com`, 'Musa Ibrahim (TEST)', ''],
];

initializeApp({ projectId: 'demo-nemforms' });
const db = getFirestore();
const problems = [];

async function wipeTickets() {
  const docs = await db.collection('support-tickets').listDocuments();
  await Promise.all(docs.map((d) => d.delete()));
  await db.collection('support-ticket-counters').doc('tickets').delete();
}

(async () => {
  const browser = await chromium.launch();
  for (const [size, options] of VIEWPORTS) {
    await wipeTickets();

    const open = async () => {
      const context = await browser.newContext(options);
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
    const shot = async (page, name, wait = 1200) => {
      await page.waitForTimeout(wait);
      // Start from the top, and make the window as tall as the staff layout's own scrolling area,
      // so a full-page picture shows the whole screen once (no sticky header across the middle).
      const before = page.viewportSize();
      const needed = await page.evaluate(() => {
        window.scrollTo(0, 0);
        const main = document.querySelector('main');
        if (!main || main.scrollHeight <= main.clientHeight) return 0;
        main.scrollTop = 0;
        return window.innerHeight + main.scrollHeight - main.clientHeight;
      });
      if (needed > before.height) await page.setViewportSize({ width: before.width, height: needed });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(OUT, `${name}-${size}.png`), fullPage: true });
      if (needed > before.height) await page.setViewportSize(before);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 0) problems.push(`${size}: ${name} scrolls sideways by ${overflow}px`);
      console.log(`${name}-${size}.png`);
    };

    // ---------- staff: nothing reported yet ----------
    const staff = await open();
    await signIn(staff, ADMIN);
    await staff.goto(`${SITE}/admin/support`);
    await staff.waitForSelector('[data-testid=tickets-empty]', { timeout: 30000 });
    await shot(staff, 'staff-list-empty');

    // ---------- guest: form, mistakes, send failures, confirmation ----------
    const guest = await open();
    await guest.goto(`${SITE}/support?from=${encodeURIComponent('/claims/motor')}`);
    await guest.waitForSelector('#report-description', { timeout: 60000 });
    await shot(guest, 'form-guest');
    await guest.click('button[type=submit]');
    await shot(guest, 'form-errors', 400);

    await guest.fill('#report-description', 'I filled in the motor claim form and pressed Submit, but it said "Submission failed" three times.\nI am using an Android phone.');
    await guest.fill('#report-email', `tolu.bankole.${RUN}@example.com`);
    await guest.fill('#report-name', 'Tolu Bankole (TEST)');
    // The two failures are shown by answering the request in the browser, so no reports are wasted.
    await guest.route('**/api/public/support-tickets', (route) => route.fulfill({
      status: 429, contentType: 'application/json',
      body: JSON.stringify({ code: 'RATE_LIMITED', message: 'You have sent several reports in the last hour. Please wait a while, or call +234 811 793 5563.' }),
    }));
    await guest.click('button[type=submit]');
    await shot(guest, 'form-too-many', 800);
    await guest.unroute('**/api/public/support-tickets');
    await guest.route('**/api/public/support-tickets', (route) => route.abort());
    await guest.click('button[type=submit]');
    await shot(guest, 'form-not-sent', 800);
    await guest.unroute('**/api/public/support-tickets');

    await guest.click('button[type=submit]');
    await guest.waitForSelector('[data-testid=report-sent]', { timeout: 30000 });
    await shot(guest, 'confirmation-guest', 500);

    await guest.goto(`${SITE}/#help`);
    await guest.waitForTimeout(2500);
    await guest.locator('#help').screenshot({ path: path.join(OUT, `landing-help-link-${size}.png`) });
    await guest.locator('footer').screenshot({ path: path.join(OUT, `footer-link-${size}.png`) });

    for (const [description, email, name, page] of GUEST_REPORTS) {
      const r = await fetch(`${API}/api/public/support-tickets`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: SITE }, body: JSON.stringify({ description, email, name, page }),
      });
      if (r.status !== 201) problems.push(`${size}: could not create a guest ticket (${r.status})`);
    }

    // ---------- signed-in customer: form and confirmation ----------
    const customer = await open();
    await signIn(customer, CUSTOMER);
    await customer.goto(`${SITE}/dashboard`);
    await customer.waitForSelector('[data-testid=support-requests]', { timeout: 30000 });
    await customer.locator('[data-testid=support-requests]').scrollIntoViewIfNeeded();
    await customer.locator('[data-testid=support-requests]').screenshot({ path: path.join(OUT, `dashboard-no-requests-${size}.png`) });
    await customer.getByRole('link', { name: 'Report a problem' }).first().click();
    await customer.waitForSelector('#report-description', { timeout: 30000 });
    await customer.fill('#report-description', 'My motor claim shows "Step 2 of 5" on my dashboard, but the assessor already visited last week.');
    await shot(customer, 'form-signed-in');
    await customer.click('button[type=submit]');
    await customer.waitForSelector('[data-testid=report-sent]', { timeout: 30000 });
    const customerRef = (await customer.textContent('[data-testid=ticket-ref]')).trim();
    await shot(customer, 'confirmation-signed-in', 500);

    // ---------- staff: list, ticket, reply, resolve, filter ----------
    await staff.goto(`${SITE}/admin/support`);
    await staff.waitForSelector('[data-testid=tickets-list]', { timeout: 30000 });
    await shot(staff, 'staff-list');
    await staff.click(`a[href="/admin/support/${customerRef}"]`);
    await staff.waitForSelector('[data-testid=ticket-conversation]', { timeout: 30000 });
    await shot(staff, 'staff-ticket-open');
    await staff.click('button:has-text("Send reply")');
    await shot(staff, 'staff-ticket-empty-reply', 300);
    await staff.fill('#ticket-reply', 'Thank you for telling us. The assessor\'s report reached us on Friday and your claim page now shows step 3. Please refresh your dashboard.');
    await staff.click('button:has-text("Send reply")');
    await staff.waitForSelector('text=In progress', { timeout: 30000 });
    await shot(staff, 'staff-ticket-replied');

    await staff.goto(`${SITE}/admin/support/NEM-T-1002`);
    await staff.waitForSelector('[data-testid=ticket-conversation]', { timeout: 30000 });
    await staff.click('button:has-text("Mark resolved")');
    await staff.waitForSelector('button:has-text("Reopen")', { timeout: 30000 });
    await shot(staff, 'staff-ticket-resolved');
    await staff.goto(`${SITE}/admin/support/NEM-T-9999`);
    await shot(staff, 'staff-ticket-missing', 2000);

    await staff.goto(`${SITE}/admin/support`);
    await staff.waitForSelector('[data-testid=tickets-list]', { timeout: 30000 });
    await shot(staff, 'staff-list-mixed');
    await staff.click('button:has-text("Resolved")');
    await shot(staff, 'staff-list-resolved-only', 400);

    // ---------- customer: dashboard section, the conversation, answering ----------
    await customer.goto(`${SITE}/dashboard`);
    await customer.waitForSelector('#support-heading', { timeout: 30000 });
    await customer.locator('[data-testid=support-requests]').scrollIntoViewIfNeeded();
    await shot(customer, 'dashboard-requests', 2500);
    await customer.click(`a[href="/support/requests/${customerRef}"]`);
    await customer.waitForSelector('[data-testid=ticket-conversation]', { timeout: 30000 });
    await shot(customer, 'customer-request');
    await customer.fill('#ticket-reply', 'I can see it now. Thank you.');
    await customer.click('button:has-text("Send reply")');
    await customer.waitForSelector('text=I can see it now. Thank you.', { timeout: 30000 });
    await shot(customer, 'customer-request-answered');
    await customer.goto(`${SITE}/support/requests/NEM-T-1001`); // the guest's ticket: not this customer's
    await shot(customer, 'customer-request-not-yours', 2000);

    for (const page of [staff, guest, customer]) await page.context().close();
  }
  await browser.close();
  if (problems.length) { console.error(`\n${problems.length} problem(s):\n${problems.join('\n')}`); process.exit(1); }
  console.log('\nNo page errors, no sideways scroll.');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  if (String(e.message).includes('report-sent')) {
    console.error('\nA report was not accepted. The seeded customer may have sent 5 reports this hour (2 per run of this script): restart the backend to reset the limits.');
  }
  process.exit(1);
});
