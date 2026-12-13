// Phone-width screenshots of the saved-draft status and banner. Needs only Vite on :5244 (no backend).
// Usage: NODE_PATH=$(npm root -g) node redesign/tools/e2e/drafts-screens.cjs redesign/screens/new/drafts
const { chromium } = require('playwright');
const out = process.argv[2];
const base = 'http://localhost:5244';

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.on('pageerror', e => console.log('pageerror', e.message));
  await page.clock.install();

  await page.goto(`${base}/claims/motor`);
  const policy = page.locator('input[name="insuredSurname"]').first();
  await policy.waitFor({ timeout: 30000 });
  await policy.fill('Okafor');
  const reg = page.locator('input[name="insuredFirstName"]').first();
  if (await reg.count()) await reg.fill('Adaeze');
  await page.getByText(/Saved on this device/).waitFor({ timeout: 15000 });
  await page.clock.fastForward('02:05');
  await page.getByText(/Saved on this device · 2 min ago/).waitFor({ timeout: 15000 });
  await page.getByText(/Saved on this device/).scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 160));
  await page.screenshot({ path: `${out}/01-saved-status.png` });

  // Come back later: the banner asks before restoring.
  await page.reload();
  await page.getByText(/You have an unfinished form from/).waitFor({ timeout: 30000 });
  await page.screenshot({ path: `${out}/02-banner.png` });

  await page.getByRole('button', { name: 'Continue' }).click();
  await policy.waitFor();
  console.log('restored policy number:', await policy.inputValue());
  await policy.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${out}/03-after-continue.png` });

  // A draft whose customer had chosen files (written through the app's own storage module).
  await page.evaluate(async () => {
    const storage = await import('/src/utils/secureStorage.ts');
    const drafts = await import('/src/utils/formDraft.ts');
    const values = { insuredSurname: 'Okafor', insuredFirstName: 'Adaeze' };
    await storage.secureStorageSet('formDraft_motorClaim', drafts.buildStoredDraft(values, true, Date.now() - 3 * 86400000), 30);
  });
  await page.reload();
  await page.getByText('Files are not saved. You will need to add them again.').waitFor({ timeout: 30000 });
  await page.screenshot({ path: `${out}/04-banner-with-files.png` });

  await page.getByRole('button', { name: 'Start again' }).click();
  await policy.waitFor();
  console.log('after start again:', JSON.stringify(await policy.inputValue()),
    'stored:', await page.evaluate(() => localStorage.getItem('formDraft_motorClaim')));

  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
