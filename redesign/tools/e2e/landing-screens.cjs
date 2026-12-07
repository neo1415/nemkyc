const { chromium, devices } = require('playwright');
const OUT = process.argv[2];
(async () => {
  for (let i = 0; i < 40; i++) { try { const r = await fetch('http://localhost:5173/'); if (r.ok) break; } catch {} await new Promise(r => setTimeout(r, 2000)); }
  const b = await chromium.launch();
  const errs = [];
  for (const [name, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['mobile', devices['iPhone 13']]]) {
    const ctx = await b.newContext(opts); const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(name + ': ' + e.message));
    await p.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
    await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); } window.scrollTo(0, 0); });
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const broken = await p.evaluate(() => [...document.images].filter(i => !i.complete || i.naturalWidth === 0).map(i => i.src));
    console.log(name, 'horizontal overflow px:', overflow, 'broken images:', broken.length ? broken : 'none');
    await ctx.close();
  }
  console.log('page errors:', errs.length ? errs : 'none');
  await b.close();
})();
