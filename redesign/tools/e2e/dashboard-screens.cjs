const { chromium, devices } = require('playwright');
const OUT = process.argv[2];
const users = [['customer', 'adaeze.okafor@example.com'], ['empty', 'new.customer@example.com']];
(async () => {
  const b = await chromium.launch();
  for (const [who, email] of users) for (const [name, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['mobile', devices['iPhone 13']]]) {
    const ctx = await b.newContext(opts); const p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:5173/signin'); await p.waitForSelector('#email', { timeout: 60000 });
    await p.fill('#email', email); await p.fill('#password', 'Emulator-Only-Pass-1!'); await p.click('button[type=submit]');
    await p.waitForURL(u => !/signin/.test(u.pathname), { timeout: 60000 });
    await p.goto('http://localhost:5173/dashboard'); await p.waitForTimeout(4000);
    await p.screenshot({ path: `${OUT}/${who}-${name}.png`, fullPage: true });
    if (who === 'customer' && name === 'desktop') {
      await p.getByRole('tab', { name: 'Account' }).click(); await p.waitForTimeout(500);
      await p.screenshot({ path: `${OUT}/account.png`, fullPage: true });
    }
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    console.log(who, name, 'overflow', overflow, 'errors', errs.length ? errs : 'none');
    await ctx.close();
  }
  await b.close();
})();
