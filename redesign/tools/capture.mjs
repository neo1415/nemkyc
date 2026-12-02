// Usage: node capture.mjs <baseUrl> <outDir> <routesFile> [profileDir] [--headed]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = await import('playwright-core')); } catch { ({ chromium } = require('playwright')); }
import fs from 'node:fs';
import path from 'node:path';

const [base, outDir, routesFile, profileDir] = process.argv.slice(2);
const headed = process.argv.includes('--headed');
const routes = fs.readFileSync(routesFile, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'));
fs.mkdirSync(outDir, { recursive: true });

const exe = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined);
const ctx = profileDir
  ? await chromium.launchPersistentContext(profileDir, { executablePath: exe, headless: !headed, viewport: { width: 1440, height: 900 } })
  : await (await chromium.launch({ executablePath: exe, headless: !headed })).newContext({ viewport: { width: 1440, height: 900 } });

const slug = r => (r === '/' ? 'home' : r.replace(/^\//, '').replace(/[/:]+/g, '__'));
const log = [];

async function shoot(page, name) {
  await page.waitForTimeout(1200);
  try { await page.screenshot({ path: path.join(outDir, name + '.png'), fullPage: true, timeout: 60000 }); }
  catch { try { await page.screenshot({ path: path.join(outDir, name + '.png'), timeout: 30000 }); } catch (e) { console.log('shot failed', name); } }
}
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;

for (const r of routes) {
  if (only && !only.test(r)) continue;
  const name = slug(r);
  for (const vp of [{ tag: 'desktop', w: 1440, h: 900 }, { tag: 'mobile', w: 390, h: 844 }]) {
    const page = await ctx.newPage();
    await page.setViewportSize({ width: vp.w, height: vp.h });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e.message).slice(0, 200)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    const t0 = Date.now();
    try {
      await page.goto(base + r, { waitUntil: 'networkidle', timeout: 45000 });
    } catch (e) { errors.push('goto: ' + e.message.slice(0, 120)); }
    // wait for app-level "Loading..." spinner to go away (lazy route chunks)
    try { await page.waitForFunction(() => !/^\s*Loading\.\.\.\s*$/m.test(document.body.innerText), null, { timeout: 90000 }); } catch { errors.push('still Loading... after 90s'); }
    const loadMs = Date.now() - t0;
    await shoot(page, `${name}--${vp.tag}`);
    const finalUrl = page.url().replace(base, '');
    let nextClicked = false;
    if (vp.tag === 'desktop') {
      // Try to trigger the empty-submit validation state on forms
      const btn = page.getByRole('button', { name: /^(next|continue|proceed)/i }).first();
      if (await btn.count()) {
        try { await btn.click({ timeout: 3000 }); nextClicked = true; await shoot(page, `${name}--desktop--empty-next`); } catch {}
      }
    }
    log.push({ route: r, viewport: vp.tag, finalUrl, loadMs, nextClicked, errors: [...new Set(errors)].slice(0, 8) });
    await page.close();
  }
  console.log('done', r);
  fs.writeFileSync(path.join(outDir, '_capture-log.json'), JSON.stringify(log, null, 2));
}
fs.writeFileSync(path.join(outDir, '_capture-log.json'), JSON.stringify(log, null, 2));
await ctx.close();
