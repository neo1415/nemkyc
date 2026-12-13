import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = process.argv[2];
const BASE = 'http://localhost:5173';
const PW = 'Emulator-Only-Pass-1!';
const b = await chromium.launch();
const log = [];
async function as(email, fn) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 200)); });
  await page.goto(BASE + '/signin'); await page.waitForSelector('#email', { timeout: 60000 });
  await page.fill('#email', email); await page.fill('#password', PW); await page.click('button[type=submit]');
  await page.waitForURL(u => !/signin/.test(u.pathname), { timeout: 60000 });
  try { await fn(page); } catch (e) { log.push('FAIL ' + email + ': ' + e.message.split('\n')[0]); await page.screenshot({ path: OUT + '/fail-' + email.split('@')[0] + '.png' }); }
  log.push(email + ' errors: ' + JSON.stringify([...new Set(errs)].slice(0, 8)));
  await ctx.close();
}
await as('ifeoma.chukwu.admin@example.com', async page => {
  await page.goto(BASE + '/admin/forms');
  await page.getByRole('link', { name: /Edit/ }).first().waitFor({ timeout: 30000 });
  log.push('sidebar has Form CMS: ' + await page.getByRole('link', { name: 'Form CMS' }).count());
  await page.screenshot({ path: OUT + '/list.png' });
  await page.getByRole('link', { name: /Edit Employers Liability/i }).click().catch(async () => page.getByRole('link', { name: /Edit/ }).first().click());
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.waitForTimeout(1500);
  log.push('title: ' + await page.getByRole('heading', { level: 1 }).textContent());
  await page.screenshot({ path: OUT + '/editor.png' });
  // select first question
  const card = page.locator('main [class*="rounded-xl p-3"]').first();
  await card.click({ position: { x: 20, y: 10 } });
  const q = page.getByLabel('Question text');
  await q.waitFor({ timeout: 5000 });
  const before = await q.inputValue();
  await q.fill(before + ' (edited)');
  await page.getByText('Draft saved').waitFor({ timeout: 10000 });
  log.push('autosaved after edit');
  await page.screenshot({ path: OUT + '/selected.png' });
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByText('Draft saved').waitFor({ timeout: 10000 });
  log.push('label back: ' + ((await q.inputValue()) === before));
  await page.getByRole('tab', { name: /Logic/ }).click(); await page.waitForTimeout(500);
  await page.screenshot({ path: OUT + '/logic.png', fullPage: true });
  await page.getByRole('tab', { name: 'Publish' }).click(); await page.waitForTimeout(500);
  await page.screenshot({ path: OUT + '/publish.png', fullPage: true });
  await page.getByRole('button', { name: 'Try it' }).click();
  await page.getByRole('dialog').waitFor();
  await page.screenshot({ path: OUT + '/try.png' });
  await page.keyboard.press('Escape');
  log.push('dialog closed: ' + (await page.getByRole('dialog').count() === 0));
  await page.getByRole('radio', { name: 'Phone' }).click(); await page.getByRole('tab', { name: 'Build' }).click();
  await page.screenshot({ path: OUT + '/phone.png' });
});
await as('ngozi.adeyemi.claims@example.com', async page => {
  await page.goto(BASE + '/admin/forms');
  await page.getByRole('link', { name: /Edit/ }).first().waitFor({ timeout: 30000 });
  log.push('claims tabs: ' + (await page.getByRole('tab').allTextContents()).join(' | '));
  await page.goto(BASE + '/admin/forms/individual-kyc');
  await page.waitForTimeout(3000);
  log.push('claims on KYC: ' + (await page.getByRole('alert').first().textContent().catch(() => 'no alert')));
});
await b.close();
console.log(log.join('\n'));
