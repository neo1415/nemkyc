// Signed-in screenshot capture against the Firebase Local Emulator Suite (see EMULATOR.md).
//
// Usage:
//   node redesign/tools/capture-auth.mjs [--base http://localhost:5173] [--roles super-admin,admin,...]
//        [--only <regex on route>] [--concurrency 3] [--no-extras]
//   node redesign/tools/capture-auth.mjs --public     # signed-out re-capture into redesign/screens/public
//
// Reads redesign/tools/.seed-output.json (written by seed-emulator.cjs) for the users, the
// emulator-only password and the ids of seeded records. Signs in through the app's real /signin
// page, then visits every route in auth-routes.txt plus detail routes, at 1440x900 and 390x844.
// Auth uses browserSessionPersistence (sessionStorage), so each role keeps ONE tab for its whole run.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright-core')); }

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : def; };
const BASE = opt('base', 'http://localhost:5173');
const ONLY = opt('only') ? new RegExp(opt('only')) : null;
const CONCURRENCY = Number(opt('concurrency', 3));
const EXTRAS = !args.includes('--no-extras');
const PUBLIC = args.includes('--public');
// Capture-only workaround for the backend bug where res.json() turns every JS Date into {}
// (apps/backend/server-utils/securityMiddleware.cjs sanitizeObject). With --patch-empty-dates the
// browser sees null instead of {} for date-like keys, so pages that crash on {} can still be shown.
// Files get a "--patched-dates" suffix so they are never mistaken for the real behaviour.
const PATCH_DATES = args.includes('--patch-empty-dates');
const SUFFIX = PATCH_DATES ? '--patched-dates' : '';
const seed = JSON.parse(fs.readFileSync(path.join(here, '.seed-output.json'), 'utf8'));

const VIEWPORTS = [{ tag: 'desktop', width: 1440, height: 900 }, { tag: 'mobile', width: 390, height: 844 }];
const baseRoutes = fs.readFileSync(path.join(here, 'auth-routes.txt'), 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
const slug = (r) => (r === '/' ? 'home' : r.replace(/^\//, '').replace(/[/:]+/g, '__'));

const S = seed.sample;
const brokerList = seed.identityLists.find((l) => l.owner.includes('broker')) || seed.identityLists[0];
const adminList = seed.identityLists.find((l) => l.owner.includes('admin')) || seed.identityLists[0];
const batch = seed.remediationBatches.find((b) => b.status === 'in_progress') || seed.remediationBatches[0];
const DETAIL = [
  { route: `/admin/form/${S.claim.collection}/${S.claim.id}`, slug: 'admin__form__motor-claims__sample-registered', extra: 'moveClaim' },
  { route: `/admin/form/${S.claimOffer.collection}/${S.claimOffer.id}`, slug: 'admin__form__motor-claims__sample-offer-issued', extra: 'moveClaim' },
  { route: `/admin/form/${S.kyc.collection}/${S.kyc.id}`, slug: 'admin__form__Individual-kyc-form__sample' },
  { route: `/admin/form/${S.corporateKyc.collection}/${S.corporateKyc.id}`, slug: 'admin__form__corporate-kyc-form__sample' },
  { route: `/admin/form/${S.nfiu.collection}/${S.nfiu.id}`, slug: 'admin__form__individual-nfiu-form__sample' },
  { route: `/admin/form/${S.cdd.collection}/${S.cdd.id}`, slug: 'admin__form__individual-kyc__sample' },
  { route: `/submission/${S.customerClaim.collection}/${S.customerClaim.id}`, slug: 'submission__motor-claims__sample' },
  { route: `/submission/${S.customerKyc.collection}/${S.customerKyc.id}`, slug: 'submission__Individual-kyc-form__sample' },
  { route: `/admin/identity/${brokerList.id}`, slug: 'admin__identity__broker-list' },
  { route: `/admin/identity/${adminList.id}`, slug: 'admin__identity__admin-list' },
  { route: `/admin/remediation/${batch.id}`, slug: 'admin__remediation__in-progress-batch' },
  { route: '/auth/mfa/enroll', slug: 'auth__mfa__enroll' },
  { route: '/auth/mfa/verify', slug: 'auth__mfa__verify' },
  { route: '/auth/password-reset', slug: 'auth__password-reset' },
];
const ALL = [...baseRoutes.map((r) => ({ route: r, slug: slug(r) })), ...DETAIL];
const EXTRA_BY_ROUTE = {
  '/admin/users': 'users', '/admin/identity': 'identity', '/admin/remediation': 'remediation', '/admin/events-log': 'events',
  '/admin/analytics': 'analytics', '/admin/kyc/individual': 'emptySearch', '/admin/claims/motor': 'emptySearch', '/dashboard': 'openFirstCard',
};

const ROLE_PLAN = PUBLIC ? [] : [
  { role: 'super-admin', routes: ALL },
  { role: 'admin', routes: ALL },
  { role: 'compliance', routes: ALL },
  { role: 'claims', routes: ALL },
  { role: 'broker', routes: ALL },
  { role: 'customer', routes: ALL },
  { role: 'customer-empty', routes: ALL.filter((r) => ['/dashboard', '/admin', '/admin/kyc/individual'].includes(r.route)) },
];
const rolesArg = opt('roles');
const plan = rolesArg ? ROLE_PLAN.filter((p) => rolesArg.split(',').includes(p.role)) : ROLE_PLAN;

async function settle(page) {
  // Wait until no loading text / spinner remains (max 30s), then a short paint delay.
  const t0 = Date.now();
  let timedOut = false;
  try {
    await page.waitForFunction(() => {
      const txt = document.body ? document.body.innerText : '';
      if (/\bLoading\b[^\n]{0,40}(\.\.\.|…)|^\s*Loading\s*$/im.test(txt)) return false;
      const spinners = [...document.querySelectorAll('.animate-spin, .MuiCircularProgress-root, [role="progressbar"][aria-busy="true"]')]
        .filter((el) => el.getBoundingClientRect().width > 0);
      return spinners.length === 0;
    }, null, { timeout: 30000, polling: 250 });
  } catch { timedOut = true; }
  await page.waitForTimeout(900);
  return { waitMs: Date.now() - t0, timedOut };
}

// The admin layout (src/components/layout/Layout.tsx) is `flex h-screen` with an inner
// `main.overflow-y-auto`, so the document never grows and fullPage screenshots stop at the
// viewport. Unclip that shell for the screenshot only, then restore it.
const UNCLIP_CSS = `
  div.flex.h-screen { height: auto !important; min-height: 100vh; }
  div.flex.h-screen > div.overflow-hidden { overflow: visible !important; min-width: 0 !important; }
  main.overflow-y-auto { overflow-y: visible !important; overflow-x: clip !important; }
  @media (min-width: 1024px) { div.flex.h-screen > div.w-64.h-full { height: auto !important; align-self: stretch; } }`;
async function shoot(page, file) {
  await page.evaluate((css) => { const s = document.createElement('style'); s.id = '__unclip'; s.textContent = css; document.head.appendChild(s); }, UNCLIP_CSS).catch(() => {});
  await page.waitForTimeout(250);
  let ok = false;
  try { await page.screenshot({ path: file, fullPage: true, timeout: 60000 }); ok = true; }
  catch { try { await page.screenshot({ path: file, timeout: 30000 }); ok = true; } catch { ok = false; } }
  await page.evaluate(() => document.getElementById('__unclip')?.remove()).catch(() => {});
  return ok;
}

async function signIn(page, user) {
  await page.goto(BASE + '/signin', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#email', { timeout: 60000 });
  await page.fill('#email', user.email);
  await page.fill('#password', seed.password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !/\/(auth\/)?signin/.test(u.pathname), { timeout: 60000 });
  await settle(page);
}

const clickText = async (page, re, opts = {}) => {
  const loc = page.getByRole(opts.role || 'button', { name: re }).first();
  if (!(await loc.count())) return false;
  await loc.click({ timeout: 5000 });
  return true;
};

async function runExtra(kind, page, outDir, base, notes) {
  const shot = async (suffix) => { await page.waitForTimeout(900); await shoot(page, path.join(outDir, `${base}--desktop--${suffix}${SUFFIX}.png`)); notes.push(suffix); };
  const esc = async () => { await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(400); };
  try {
    if (kind === 'moveClaim') { if (await clickText(page, /move claim/i)) await shot('move-claim-dialog'); await esc(); }
    if (kind === 'users') {
      if (await clickText(page, /create user/i)) await shot('create-user-dialog'); await esc();
      if (await clickText(page, /^edit$/i)) await shot('edit-dialog'); await esc();
    }
    if (kind === 'identity') { if (await clickText(page, /upload new list/i)) await shot('upload-dialog'); await esc(); }
    if (kind === 'remediation') { if (await clickText(page, /new batch/i)) await shot('new-batch-dialog'); await esc(); }
    if (kind === 'events') {
      const row = page.locator('.MuiDataGrid-row').first();
      if (await row.count()) { await row.click({ timeout: 5000 }); await shot('row-detail'); await esc(); }
    }
    if (kind === 'analytics') {
      const combos = page.getByRole('combobox');
      if (await combos.count()) {
        await combos.first().click({ timeout: 5000 });
        const opt1 = page.getByRole('option', { name: /datapro/i }).first();
        if (await opt1.count()) { await opt1.click(); await settle(page); await shot('filtered-datapro'); }
        else await esc();
      }
    }
    if (kind === 'emptySearch') {
      const input = page.locator('input[placeholder*="earch" i], input[type="search"]').first();
      if (await input.count()) { await input.fill('zzzz-no-match-test'); await page.waitForTimeout(1200); await shot('empty-search'); }
    }
    if (kind === 'openFirstCard') {
      const card = page.getByRole('button', { name: /view|details/i }).first();
      if (await card.count()) { await card.click({ timeout: 5000 }); await settle(page); await shot('first-card-opened'); }
    }
  } catch (e) { notes.push(`extra ${kind} failed: ${String(e.message).slice(0, 100)}`); }
}

async function captureRole(browser, { role, routes }, outRoot, logAll) {
  const outDir = PUBLIC ? outRoot : path.join(outRoot, role);
  fs.mkdirSync(outDir, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  if (PATCH_DATES) {
    await page.route(/localhost:3002\/api\//, async (route) => {
      const resp = await route.fetch();
      const type = resp.headers()['content-type'] || '';
      if (!type.includes('json')) return route.fulfill({ response: resp });
      const fix = (v, k = '') => {
        if (Array.isArray(v)) return v.map((x) => fix(x));
        if (v && typeof v === 'object') {
          if (Object.keys(v).length === 0 && /(At|Date|date|timestamp|Timestamp)$/.test(k)) return null;
          return Object.fromEntries(Object.entries(v).map(([kk, vv]) => [kk, fix(vv, kk)]));
        }
        return v;
      };
      return route.fulfill({ response: resp, body: JSON.stringify(fix(await resp.json())) });
    });
  }
  let current = null;
  page.on('pageerror', (e) => current && current.errors.push('pageerror: ' + String(e.message).slice(0, 240)));
  page.on('console', (m) => { if (current && m.type() === 'error') current.errors.push(m.text().slice(0, 240)); });
  page.on('response', (r) => { if (current && r.status() >= 400 && /localhost:3002|127\.0\.0\.1:(8080|9099|9199)/.test(r.url())) current.failedRequests.push(`${r.status()} ${r.request().method()} ${r.url().replace(/[?].*$/, '').slice(0, 160)}`); });
  if (!PUBLIC) {
    const user = seed.users[role];
    try { await signIn(page, user); } catch (e) { logAll.push({ role, route: '/signin', error: 'sign-in failed: ' + e.message }); await ctx.close(); return; }
  }
  for (const { route, slug: s, extra } of routes) {
    if (ONLY && !ONLY.test(route)) continue;
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      current = { role: PUBLIC ? 'signed-out' : role, route, slug: s + SUFFIX, patchedDates: PATCH_DATES, viewport: vp.tag, errors: [], failedRequests: [], extras: [] };
      const t0 = Date.now();
      try { await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 45000 }); }
      catch (e) { current.errors.push('goto: ' + e.message.slice(0, 120)); }
      const { timedOut } = await settle(page);
      current.loadMs = Date.now() - t0;
      current.stillLoadingAfter30s = timedOut;
      current.finalUrl = page.url().replace(BASE, '');
      current.bodyTextLength = await page.evaluate(() => (document.body ? document.body.innerText.trim().length : 0)).catch(() => -1);
      current.blank = current.bodyTextLength < 15;
      current.shot = await shoot(page, path.join(outDir, `${s}--${vp.tag}${SUFFIX}.png`));
      if (vp.tag === 'desktop' && EXTRAS && !PUBLIC) {
        const kind = extra || EXTRA_BY_ROUTE[route];
        if (kind && current.finalUrl.split('?')[0] === route) await runExtra(kind, page, outDir, s, current.extras);
      }
      current.errors = [...new Set(current.errors)].slice(0, 12);
      current.failedRequests = [...new Set(current.failedRequests)].slice(0, 12);
      logAll.push(current);
    }
    process.stdout.write(`[${PUBLIC ? 'public' : role}] ${route}\n`);
  }
  current = null;
  await ctx.close();
}

const browser = await chromium.launch();
if (PUBLIC) {
  const outRoot = path.join(root, 'screens', 'public');
  const publicRoutes = ['/cdd/partners', '/cdd/naicom-partners', '/cdd/individual', '/cdd/agents', '/cdd/brokers', '/demo/config', '/demo/verify/nin', '/demo/verify/cac', '/verify/invalid-token-test', '/dashboard', '/admin', '/unauthorized', '/this-route-does-not-exist']
    .map((r) => ({ route: r, slug: slug(r) }));
  if (seed.identityVerifyToken) publicRoutes.push({ route: `/verify/${seed.identityVerifyToken}`, slug: 'verify__valid-identity-token' });
  if (seed.remediationVerifyToken) publicRoutes.push({ route: `/verify/${seed.remediationVerifyToken}`, slug: 'verify__valid-remediation-token' });
  const log = [];
  await captureRole(browser, { role: 'public', routes: publicRoutes }, outRoot, log);
  // Merge into the existing public log: replace entries for the re-captured routes.
  const logFile = path.join(outRoot, '_capture-log.json');
  const prev = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, 'utf8')) : [];
  const fresh = log.map((l) => ({ ...l, route: l.slug.startsWith('verify__valid') ? '/verify/<' + l.slug.replace('verify__', '') + '>' : l.route, finalUrl: l.finalUrl.replace(/\/verify\/[A-Za-z0-9_-]{30,}/, '/verify/<token>'), recapturedWithEmulator: true }));
  const redone = new Set(fresh.map((l) => `${l.route}|${l.viewport}`));
  const kept = prev.filter((l) => !redone.has(`${l.route}|${l.viewport}`));
  fs.writeFileSync(logFile, JSON.stringify([...kept, ...fresh], null, 2));
} else {
  const outRoot = path.join(root, 'screens', 'auth');
  const logFile = path.join(outRoot, '_capture-log.json');
  fs.mkdirSync(outRoot, { recursive: true });
  const prev = fs.existsSync(logFile) && (rolesArg || ONLY) ? JSON.parse(fs.readFileSync(logFile, 'utf8')) : [];
  const log = [];
  const queue = [...plan];
  const worker = async () => { while (queue.length) await captureRole(browser, queue.shift(), outRoot, log); };
  const timer = setInterval(() => fs.writeFileSync(logFile, JSON.stringify([...prev, ...log], null, 2)), 15000);
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, plan.length) }, worker));
  clearInterval(timer);
  const keys = new Set(log.map((l) => `${l.role}|${l.slug}|${l.viewport}`));
  const merged = [...prev.filter((l) => !keys.has(`${l.role}|${l.slug}|${l.viewport}`)), ...log];
  fs.writeFileSync(logFile, JSON.stringify(merged, null, 2));
}
await browser.close();
console.log('done');
