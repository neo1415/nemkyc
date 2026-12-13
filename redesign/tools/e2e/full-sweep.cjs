// One data-driven sweep over every customer form, the staff screens, PDFs, customer emails and the
// identity flows. Emulator only. See the "full-sweep" section of redesign/tools/e2e/README.md.
//
// Needs (all local): the Firebase emulators, a backend whose mail goes to a local sink
// (sweep-backend.cjs, port 3011), and Vite on 5181 pointed at that backend.
//
//   NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/full-sweep.cjs \
//     [--phase=forms,staff,pdf,dashboard,identity,emails] [--forms=motor-claim,all-risk-claim] \
//     [--as=guest,customer,broker] [--branches=yes,no] [--sizes=1280,390]
//
// Environment: SWEEP_APP (default http://localhost:5181), SWEEP_API (default http://localhost:3011),
// SWEEP_OUT (output folder, default ./sweep-out), SWEEP_MAIL (the sink's folder, default
// ./sweep-mail), SEED_OUTPUT (path of redesign/tools/.seed-output.json).
const fs = require('fs');
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { chromium } = require('playwright');
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3).split(',').filter(Boolean) : fallback;
};
const APP = process.env.SWEEP_APP || 'http://localhost:5181';
const API = process.env.SWEEP_API || 'http://localhost:3011';
const OUT = path.resolve(process.env.SWEEP_OUT || 'sweep-out');
const MAIL = path.resolve(process.env.SWEEP_MAIL || 'sweep-mail');
const SEED = JSON.parse(fs.readFileSync(process.env.SEED_OUTPUT || path.join(ROOT, 'redesign/tools/.seed-output.json'), 'utf8'));
const PASSWORD = SEED.password;
const PHASES = arg('phase', ['forms']);
const ONLY = arg('forms', null);
const ROLES = arg('as', ['guest']);
const BRANCHES = arg('branches', ['yes', 'no']);
const SIZES = arg('sizes', ['1280', '390']);
const QA_EMAIL = 'qa.tester502@gmail.com';

adminInit({ projectId: 'demo-nemforms' });
const db = getFirestore();
fs.mkdirSync(path.join(OUT, 'forms'), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

// ---------------------------------------------------------------------------------------------
// The 36 customer forms. The engine seed schemas hold every field and the collection it saves to.
// ---------------------------------------------------------------------------------------------
const SEED_DIR = path.join(ROOT, 'src/formEngine/seed');
const loadSchema = (formId) => JSON.parse(fs.readFileSync(path.join(SEED_DIR, `${formId}.json`), 'utf8')).schema;
const ROUTE = {
  'motor-claim': '/claims/motor',
  'individual-kyc': '/kyc/individual', 'corporate-kyc': '/kyc/corporate',
  'individual-nfiu': '/nfiu/individual', 'corporate-nfiu': '/nfiu/corporate',
  'individual-cdd': '/cdd/individual', 'corporate-cdd': '/cdd/corporate', 'naicom-corporate-cdd': '/cdd/naicom-corporate',
  'partners-cdd': '/cdd/partners', 'naicom-partners-cdd': '/cdd/naicom-partners', 'agents-cdd': '/cdd/agents', 'brokers-cdd': '/cdd/brokers',
};
const CLAIM_IDS = ['professional-indemnity', 'public-liability', 'employers-liability', 'combined-gpa-employers-liability', 'burglary',
  'group-personal-accident', 'fire-special-perils', 'rent-assurance', 'money-insurance', 'goods-in-transit', 'contractors-plant-machinery',
  'all-risk', 'fidelity-guarantee', 'nem-home-protection', 'farm-property-produce', 'livestock', 'poultry', 'fishery-fish-farm',
  'multi-perils-crop'].map((s) => `${s}-claim`);
const SMART_IDS = ['motorist', 'students', 'traveller', 'artisan', 'generation-z'].map((s) => `smart-${s}-protection-claim`);
for (const id of [...CLAIM_IDS, ...SMART_IDS]) ROUTE[id] = `/claims/${id.replace(/-claim$/, '')}`;
ROUTE['yield-index-insurance-claim'] = '/claims/yield-index-insurance';
const FORM_IDS = Object.keys(ROUTE);
const kindOf = (id) => (/-cdd$/.test(id) ? 'CDD' : /-kyc$/.test(id) ? 'KYC' : /-nfiu$/.test(id) ? 'NFIU' : SMART_IDS.includes(id) ? 'Smart claim' : 'Claim');

// ---------------------------------------------------------------------------------------------
// Dummy files: tiny but valid.
// ---------------------------------------------------------------------------------------------
const FILES = path.join(OUT, 'files');
fs.mkdirSync(FILES, { recursive: true });
const PDF = path.join(FILES, 'qa-sweep-document.pdf');
const JPG = path.join(FILES, 'qa-sweep-photo.jpg');
fs.writeFileSync(PDF, Buffer.from('JVBERi0xLjQKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAyIDAgUj4+ZW5kb2JqCjIgMCBvYmo8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PmVuZG9iagozIDAgb2JqPDwvVHlwZS9QYWdlL1BhcmVudCAyIDAgUi9NZWRpYUJveFswIDAgMjAwIDIwMF0vQ29udGVudHMgNCAwIFIvUmVzb3VyY2VzPDwvRm9udDw8L0YxIDUgMCBSPj4+Pj4+ZW5kb2JqCjQgMCBvYmo8PC9MZW5ndGggNDQ+PnN0cmVhbQpCVCAvRjEgMTQgVGYgMjAgMTAwIFRkIChRQSBTd2VlcCkgVGogRVQKZW5kc3RyZWFtCmVuZG9iago1IDAgb2JqPDwvVHlwZS9Gb250L1N1YnR5cGUvVHlwZTEvQmFzZUZvbnQvSGVsdmV0aWNhPj5lbmRvYmoKdHJhaWxlcjw8L1Jvb3QgMSAwIFIvU2l6ZSA2Pj4KJSVFT0YK', 'base64'));
fs.writeFileSync(JPG, Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64'));

// ---------------------------------------------------------------------------------------------
// Realistic Nigerian dummy answers, chosen from what a field is called.
// ---------------------------------------------------------------------------------------------
const PEOPLE = [['Chidinma', 'Okafor'], ['Babatunde', 'Adewale'], ['Ngozi', 'Eze'], ['Ibrahim', 'Musa'], ['Funke', 'Balogun'], ['Emeka', 'Nwosu'], ['Aisha', 'Bello'], ['Segun', 'Ogunleye']];
const STREETS = ['14 Adeola Odeku Street, Victoria Island, Lagos', '7 Awolowo Road, Ikoyi, Lagos', '22 Aminu Kano Crescent, Wuse II, Abuja', '3 Trans-Amadi Road, Port Harcourt, Rivers', '18 Ring Road, Ibadan, Oyo'];
const BANKS = ['First Bank of Nigeria', 'Guaranty Trust Bank', 'Zenith Bank', 'Access Bank'];
const NARRATIVES = ['The incident happened at about 2pm on a busy road; nobody was hurt and the police were informed.', 'Water damage after heavy rainfall overnight; photographs are attached.'];
const rand = (() => { let s = 7; return (n) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % n; }; })();
const digits = (n) => Array.from({ length: n }, () => rand(10)).join('');
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** A dd/mm/yyyy answer for a calendar box, chosen from what it is called. */
function dateAnswer(k, state) {
  if (/birth|dob/.test(k)) return state.identity && !/director|partner|witness/.test(k) ? '01/01/1990' : '15/03/1985';
  if (state.identity && /incorporat|registration|date of reg/.test(k)) return '01/01/2010';
  if (/expir|valid until|\bto\b|\bend\b|\buntil\b|renewal/.test(k) && !/start|from/.test(k)) return '31/12/2030';
  if (/issue|incorporat|registration|commenc|opened|\bfrom\b|inception|start|purchase|employment|engaged|cover/.test(k)) return '12/05/2019';
  return '05/12/2026';
}

/**
 * One answer for a text-like box, from its name and label. `kind` is the input type.
 * Returns the string to type.
 */
function answerFor({ id, label, kind, max, min, datepicker }, state) {
  const k = slug(`${id} ${label}`);
  // The mock NIN/CAC providers return one fixed record; the forms compare what is typed with it.
  const person = state.identity && !/director|partner|witness|other|beneficial|signator|next of kin/.test(k) ? ['Test', 'Customer'] : PEOPLE[state.person % PEOPLE.length];
  const mockDob = state.identity && !/director|partner|witness/.test(k);
  let v;
  if (kind === 'email' || /\bemail\b/.test(k)) v = QA_EMAIL;
  else if (kind === 'time') v = '14:30';
  else if (datepicker) v = dateAnswer(slug(String(id || '').replace(/([a-z])([A-Z])/g, '$1 $2')) + (String(label || '').length < 32 ? ` ${slug(label)}` : ''), state);
  else if (kind === 'datetime-local') v = '2026-12-05T10:30';
  else if (kind === 'month') v = '2026-11';
  else if (kind === 'date' && /birth|dob/.test(k)) v = '1985-03-15';
  else if (kind === 'date') v = '2026-12-05';
  else if (/\bnin\b|national identification|national id number/.test(k)) v = '12345678901';
  else if (/\bbvn\b|bank verification/.test(k)) v = '22334455667';
  else if (state.identity && state.corporate && /business type|nature of business|type of entity/.test(k)) v = 'PRIVATE COMPANY LIMITED BY SHARES';
  else if (/police station|station/.test(k)) v = 'Area C Police Station, Ikeja';
  else if (/vehicle reg|registration n|reg no|plate/.test(k) && state.claim) v = 'LND-' + digits(3) + 'KJA';
  else if (/\bcac\b|\brc\b|incorporation number|registration number|company reg/.test(k) && !/vehicle|vat/.test(k)) v = 'RC1234567';
  else if (/\btin\b|tax id|tax identification|vat/.test(k)) v = digits(10) + '-0001';
  else if (/account number|account no|acct/.test(k)) v = digits(10);
  else if (/phone|mobile|\bgsm\b|telephone|tel\b|contact (person )?number|whatsapp/.test(k) || kind === 'tel') v = '0803' + digits(7);
  else if (/birth|\bdob\b/.test(k) && kind !== 'number') v = mockDob ? '01/01/1990' : '15/03/1985';
  else if (/expir|expiry|valid until|period to|\bto date\b|end date|\bto\b$/.test(k) && /date|period|\bto\b/.test(k)) v = '31/12/2030';
  else if (state.identity && /date/.test(k) && /incorporat|registration|date of reg/.test(k)) v = '01/01/2010';
  else if (/issue|incorporat|registration date|date of reg|commenc|opened|\bfrom\b|inception|start|purchase|employment|engaged/.test(k) && /date|\bfrom\b|period/.test(k)) v = '12/05/2019';
  else if (/\bdate\b|\bdob\b/.test(k) || kind === 'date') v = '05/12/2026';
  else if (kind === 'number' || /amount|sum insured|value|cost|premium|salary|income|price|limit|loss|estimate|turnover|worth|total|fee|\bnaira\b|₦/.test(k)) {
    if (/year|yr/.test(k)) v = '2020';
    else if (/age\b/.test(k)) v = '35';
    else if (/number of|no of|how many|count|quantity|\bqty\b|units|persons|employees|passengers|seats|animals|birds|heads/.test(k)) v = '12';
    else if (/percent|%/.test(k)) v = '40';
    else v = '350000';
  } else if (/policy/.test(k)) v = 'NEM/QA/2026/' + digits(5);
  else if (/vehicle reg|registration n|reg no|plate/.test(k)) v = 'LND-' + digits(3) + 'KJA';
  else if (/chassis|engine/.test(k)) v = 'CH' + digits(10);
  else if (/surname|last ?name|family name/.test(k)) v = person[1];
  else if (/first ?name|given name/.test(k)) v = person[0];
  else if (/middle name|other name/.test(k)) v = 'Chukwuemeka';
  else if (/maiden/.test(k)) v = 'Adeyemi';
  else if (/bank/.test(k) && /name|bank$/.test(k)) v = BANKS[state.person % BANKS.length];
  else if (/branch/.test(k)) v = 'Ikeja branch';
  else if (/address|location|place of|situat|premises|where/.test(k)) v = STREETS[state.person % STREETS.length];
  else if (/city|town/.test(k)) v = 'Ikeja';
  else if (/\bstate\b|\blga\b|local government/.test(k)) v = 'Lagos';
  else if (/country|nationality/.test(k)) v = 'Nigeria';
  else if (/occupation|profession|position|designation|job|title|business|nature of|trade/.test(k)) v = /title/.test(k) && !/job|position/.test(k) ? 'Mr' : 'Logistics manager';
  else if (/company|business name|insured|employer|organi[sz]ation|firm|name of/.test(k) && /name|company|insured|employer|firm/.test(k)) v = /company|business|organi|firm|employer|insured/.test(k) && !/\b(first|surname|person)\b/.test(k) ? (state.identity ? 'Test Company Ltd' : 'QA Sweep Trading Limited') : person.join(' ');
  else if (/name|witness|driver|owner|claimant|beneficiar|doctor|landlord|solicitor|signature|signed/.test(k)) v = person.join(' ');
  else if (/website|url/.test(k)) v = 'https://www.example.com';
  else if (/make|model|colou?r/.test(k)) v = /colou?r/.test(k) ? 'Silver' : 'Toyota Camry';
  else if (/description|details|circumstance|explain|narrat|nature|cause|how|reason|remarks?|comment|particulars|statement|please/.test(k) || state.textarea) v = NARRATIVES[state.person % NARRATIVES.length];
  else v = `QA Sweep ${String(label || id).replace(/\*/g, '').trim().slice(0, 40)}`;
  if (max && Number(max) > 0 && v.length > Number(max)) v = v.slice(0, Number(max));
  return v;
}

// ---------------------------------------------------------------------------------------------
// Reading and filling whatever is on screen.
// ---------------------------------------------------------------------------------------------
/** Tags every visible, enabled control on the page with data-sw and describes it. */
const SCAN = () => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
  };
  const labelOf = (el) => {
    let text = '';
    if (el.id) {
      const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l) text = l.innerText;
    }
    if (!text && el.getAttribute('aria-label')) text = el.getAttribute('aria-label');
    if (!text && el.getAttribute('aria-labelledby')) {
      text = el.getAttribute('aria-labelledby').split(' ').map((i) => (document.getElementById(i) || {}).innerText || '').join(' ');
    }
    if (!text) {
      const wrap = el.closest('div');
      const l = wrap && wrap.querySelector('label');
      if (l) text = l.innerText;
    }
    return (text || '').replace(/\s+/g, ' ').replace(/\*/g, '').replace('(required)', '').trim();
  };
  const out = [];
  let n = 0;
  document.querySelectorAll('[data-sw]').forEach((e) => e.removeAttribute('data-sw'));
  const root = document.querySelector('form') || document.body;
  const holders = [];
  const add = (el, info) => {
    el.setAttribute('data-sw', String(n));
    const holder = (el.closest('[role="radiogroup"]') || (el.parentElement && el.parentElement.parentElement && el.parentElement.parentElement.parentElement)) || document.body;
    let gk = holders.indexOf(holder); if (gk < 0) { holders.push(holder); gk = holders.length - 1; }
    out.push({ sw: n, gk, ...info }); n += 1;
  };
  root.querySelectorAll('input, textarea, select, button[role="combobox"], button[role="radio"], button[role="checkbox"], button[aria-haspopup="dialog"]').forEach((el) => {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (el.closest('[role="dialog"]') && !el.closest('form')) return;
    if (type === 'file') {
      add(el, { control: 'file', id: el.id, label: labelOf(el), accept: el.getAttribute('accept') || '', has: el.files.length > 0, multiple: el.multiple });
      return;
    }
    if (el.disabled || el.readOnly || type === 'hidden' || (tag === 'input' && (type === 'submit' || type === 'button'))) return;
    if (el.getAttribute('aria-hidden') === 'true' && type !== 'radio' && type !== 'checkbox') return;
    if (!visible(el)) return;
    if (tag === 'button' && el.getAttribute('aria-haspopup') === 'dialog' && el.getAttribute('role') !== 'combobox') {
      // A calendar button that is the whole date field (no typing box beside it).
      if (/^(pick a date|date|select date|choose date)/i.test(el.innerText.trim()) && !/choose .* from a calendar/i.test(el.getAttribute('aria-label') || '')) {
        add(el, { control: 'datebtn', id: el.id, label: labelOf(el) || el.innerText.trim() });
      }
    } else if (tag === 'button' && el.getAttribute('role') === 'combobox') {
      add(el, { control: 'select', id: el.id, label: labelOf(el), value: el.innerText.trim(), empty: !!el.querySelector('[data-placeholder]') || el.hasAttribute('data-placeholder') });
    } else if (el.getAttribute('role') === 'radio') {
      const group = el.closest('[role="radiogroup"]');
      add(el, { control: 'radio', id: el.id, label: el.innerText.trim() || el.getAttribute('value') || '', value: el.getAttribute('value') || '', checked: el.getAttribute('aria-checked') === 'true', group: group ? (group.id || group.getAttribute('aria-labelledby') || [...document.querySelectorAll('[role=radiogroup]')].indexOf(group)) : '', groupLabel: group ? labelOf(group) : '' });
    } else if (el.getAttribute('role') === 'checkbox') {
      add(el, { control: 'checkbox', id: el.id, label: labelOf(el) || (el.closest('div') || {}).innerText || '', checked: el.getAttribute('aria-checked') === 'true' });
    } else if (type === 'radio') {
      add(el, { control: 'nradio', id: el.id, name: el.name, label: labelOf(el), value: el.value, checked: el.checked });
    } else if (type === 'checkbox') {
      add(el, { control: 'ncheckbox', id: el.id, name: el.name, label: labelOf(el) || (el.closest('label') || {}).innerText || '', checked: el.checked });
    } else if (tag === 'select') {
      add(el, { control: 'nselect', id: el.id, label: labelOf(el), value: el.value, options: [...el.options].map((o) => o.value) });
    } else if (tag === 'textarea') {
      add(el, { control: 'text', textarea: true, id: el.id, name: el.name, label: labelOf(el), value: el.value, max: el.maxLength > 0 ? el.maxLength : 0 });
    } else {
      add(el, { control: 'text', kind: type || 'text', datepicker: !!(el.parentElement && el.parentElement.querySelector('button[aria-label*="calendar" i]')), id: el.id, name: el.name, label: labelOf(el), value: el.value, max: el.maxLength > 0 ? el.maxLength : 0, min: el.getAttribute('min') || '' });
    }
  });
  return out;
};

const pickOption = async (page, trigger, which) => {
  await trigger.click();
  const opts = page.locator('[role="option"]:visible');
  await opts.first().waitFor({ timeout: 4000 }).catch(() => {});
  const n = await opts.count();
  if (!n) { await page.keyboard.press('Escape'); return null; }
  const texts = await opts.allInnerTexts();
  // Prefer a real answer over a placeholder row; "which" picks the first or the last.
  const usable = texts.map((t, i) => [t.trim(), i]).filter(([t]) => t && !/^(select|choose|please select)/i.test(t));
  const choice = which === 'no' ? usable[usable.length - 1] : usable[0];
  if (!choice) { await page.keyboard.press('Escape'); return null; }
  await opts.nth(choice[1]).click();
  return choice[0];
};

/**
 * Fills every untouched control on the page once. Returns how many it filled. The caller repeats it
 * until nothing new appears (answering "Yes" can reveal more questions).
 */
async function fillRound(page, ctx) {
  // A mismatch window (mock provider record vs what was typed) blocks the page until it is closed.
  const fix = page.getByRole('button', { name: /correct my details|close|got it/i }).first();
  if (await page.getByRole('dialog').filter({ hasText: /do not match|does not match/i }).isVisible().catch(() => false)) {
    ctx.notes.push('identity mismatch window: ' + (await page.getByRole('dialog').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)); await fix.click().catch(() => {});
  }
  // Some forms open an instructions window first; read it, close it, carry on.
  const dlg = page.getByRole('dialog').first();
  if (await dlg.isVisible().catch(() => false) && !(await page.locator('#guest-name, [data-testid="submission-reference"]').first().isVisible().catch(() => false))) {
    const title = (await dlg.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 60);
    ctx.notes.push(`closed window: ${title}`);
    await dlg.getByRole('button', { name: /close|got it|understand|continue|ok/i }).first().click({ timeout: 3000 }).catch(() => page.keyboard.press('Escape'));
    await sleep(400);
  }
  const controls = await page.evaluate(SCAN);
  // Some forms draw Yes and No as two checkboxes; treat each such pair as one radio group.
  controls.forEach((c) => { if ((c.control === 'checkbox' || c.control === 'ncheckbox') && /^(yes|no)$/i.test((c.label || '').trim())) { c.control = 'nradio'; c.name = `yn-${c.gk}`; c.value = c.label.trim(); } });
  controls.forEach((c) => { if (c.control === 'radio' && (c.group === '' || c.group === undefined)) c.group = `gk${c.gk}`; });
  let filled = 0;
  const seenRadioGroups = new Set();
  for (const c of controls) {
    const el = page.locator(`[data-sw="${c.sw}"]`).first();
    if (process.env.SWEEP_DEBUG && /declare/.test(c.label || '') && !ctx.shotDecl) { ctx.shotDecl = true; await page.screenshot({ path: path.join(OUT, 'decl.png'), fullPage: true }).catch(() => {}); }
    if (process.env.SWEEP_DEBUG) log(`     . ${c.sw} ${c.control} "${(c.label || c.id || '').slice(0, 40)}" ${c.value ? 'has value' : ''}`);
    try {
      if (c.control === 'file') {
        // A multi-file box (claim photos and videos) forgets its input after each upload: add one file only.
        const fileKey = `${c.id}|${c.label}`;
        if (c.has || (c.multiple && ctx.fileKeys.has(fileKey))) continue;
        ctx.fileKeys.add(fileKey);
        const wantsImage = /image|jpe?g|png/i.test(c.accept) && !/pdf/i.test(c.accept);
        await el.setInputFiles(wantsImage ? JPG : (/pdf/i.test(c.accept) || !c.accept ? PDF : JPG));
        ctx.files.push(c.label || c.id);
        filled += 1;
      } else if (c.control === 'text') {
        if (c.value && !(c.kind === 'number' && Number(c.value) === 0)) continue;
        let value = answerFor({ ...c, kind: c.kind }, ctx.state);
        if (c.kind === 'number' && !/^\d+(\.\d+)?$/.test(value)) value = '12';
        await el.scrollIntoViewIfNeeded();
        await el.click({ timeout: 3000 }).catch(() => {});
        await el.fill(value);
        await el.blur().catch(() => {});
        ctx.typed.push({ label: c.label || c.id, id: c.id, value });
        if (/\bnin\b|national identification|\bcac\b|\brc\b|incorporation number/i.test(`${c.id} ${c.label}`)) await sleep(1800);
        filled += 1;
      } else if (c.control === 'datebtn') {
        await el.scrollIntoViewIfNeeded();
        await el.click();
        const day = page.locator('[role="gridcell"]:not([aria-disabled="true"]):not([disabled]):not(.day-outside)').filter({ hasText: /^(5|6|7)$/ }).first();
        await day.click({ timeout: 4000 }).catch(async () => { await page.getByRole('gridcell', { name: /^(5|6|7)$/ }).first().click({ force: true }); });
        await page.keyboard.press('Escape').catch(() => {});
        ctx.typed.push({ label: c.label || c.id, id: c.id, value: 'calendar day', choice: true });
        filled += 1;
      } else if (c.control === 'select') {
        if (!c.empty && c.value && !/^select/i.test(c.value)) continue;
        await el.scrollIntoViewIfNeeded();
        const chosen = await pickOption(page, el, ctx.branch);
        if (chosen) { ctx.typed.push({ label: c.label || c.id, id: c.id, value: chosen, choice: true }); filled += 1; }
      } else if (c.control === 'nselect') {
        if (c.value) continue;
        const opts = c.options.filter(Boolean);
        if (!opts.length) continue;
        await el.selectOption(ctx.branch === 'no' ? opts[opts.length - 1] : opts[0]);
        ctx.typed.push({ label: c.label || c.id, id: c.id, value: ctx.branch === 'no' ? opts[opts.length - 1] : opts[0], choice: true });
        filled += 1;
      } else if (c.control === 'radio' || c.control === 'nradio') {
        const key = `${c.control}:${c.group ?? c.name}`;
        if (seenRadioGroups.has(key)) continue;
        seenRadioGroups.add(key);
        const group = controls.filter((o) => o.control === c.control && `${o.control}:${o.group ?? o.name}` === key);
        if (group.some((o) => o.checked)) continue;
        const text = (o) => `${o.label} ${o.value}`.toLowerCase();
        let target = ctx.branch === 'yes' ? group.find((o) => /\byes\b/.test(text(o))) : group.find((o) => /\bno\b/.test(text(o)));
        if (!target) target = ctx.branch === 'yes' ? group[0] : group[group.length - 1];
        const tl = page.locator(`[data-sw="${target.sw}"]`).first();
        await tl.evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => {});
        await tl.click({ force: true, timeout: 3000 }).catch(() => tl.evaluate((e) => e.click()));
        ctx.typed.push({ label: c.groupLabel || c.label || String(c.group), id: c.id, value: target.label || target.value, choice: true });
        filled += 1;
      } else if (c.control === 'checkbox' || c.control === 'ncheckbox') {
        if (c.checked) continue;
        // Centre it: a forced click on a box under the sticky Back/Continue bar would hit the bar.
        await el.evaluate((e) => e.scrollIntoView({ block: 'center' })).catch(() => {});
        await el.click({ force: true, timeout: 3000 }).catch(() => el.evaluate((e) => e.click()));
        filled += 1;
      }
    } catch (e) {
      // A box that vanished when an earlier answer hid it is not a failure: the next scan will not see it.
      const msg = `fill ${c.control} "${c.label || c.id}": ${String(e.message).split('\n')[0]}`;
      (/scrollIntoViewIfNeeded|Timeout/.test(msg) ? ctx.notes : ctx.problems).push(msg);
      if (process.env.SWEEP_DEBUG) { log(`   ! ${msg} :: ${await page.evaluate((n) => { const e = document.querySelector(`[data-sw="${n}"]`); if (!e) return 'detached'; const r = e.getBoundingClientRect(); const chain = []; for (let x = e; x && x !== document.body; x = x.parentElement) chain.push(x.tagName + (typeof x.className === 'string' ? '.' + x.className.split(' ').slice(0, 2).join('.') : '') + (x.getAttribute('aria-hidden') ? '[ah]' : '') + (x.hasAttribute('inert') ? '[inert]' : '')); return `${Math.round(r.width)}x${Math.round(r.height)}@${Math.round(r.left)},${Math.round(r.top)} ` + chain.slice(0, 6).join('<'); }, c.sw).catch((x) => 'eval failed')}`); if (!ctx.dbgShot) { ctx.dbgShot = true; await page.screenshot({ path: path.join(OUT, 'debug.png') }).catch(() => {}); } }
    }
  }
  return filled;
}

// ---------------------------------------------------------------------------------------------
// Browser helpers
// ---------------------------------------------------------------------------------------------
let fakeIp = 10;
/** A new browser context. Every context gets its own X-Forwarded-For so the backend's per-IP limits treat runs apart. */
async function newContext(browser, width, tag) {
  const height = width < 600 ? 800 : 900;
  const ip = `10.${(fakeIp >> 8) & 255}.${fakeIp & 255}.${(fakeIp * 7) % 250 + 2}`;
  fakeIp += 1;
  const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
  await context.route(`${API}/**`, (route) => route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } }));
  context.sweepTag = tag;
  return context;
}

async function signIn(page, email) {
  await page.goto(`${APP}/signin`);
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => !/\/(signin|auth\/signin)/.test(u.pathname), { timeout: 20000 });
  await sleep(800);
}

const stepInfo = (page) => page.evaluate(() => {
  const m = document.body.innerText.match(/Step (\d+) of (\d+)/);
  return m ? { n: Number(m[1]), of: Number(m[2]) } : null;
});

const errorsOnScreen = (page) => page.evaluate(() => [
  ...document.querySelectorAll('[role="alert"], .text-destructive, [aria-invalid="true"]'),
].map((e) => (e.innerText || e.getAttribute('aria-label') || e.id || '').trim()).filter(Boolean).slice(0, 8));

const toastText = (page) => page.evaluate(() => [...document.querySelectorAll('[role="status"], li[data-state="open"], [data-sonner-toast]')].map((e) => e.innerText.trim()).filter(Boolean).slice(0, 3).join(' | '));

/** When a step says "at least one ... is required", press its Add button so there is a row to fill. */
const addRowIfNeeded = async (page, ctx, evidence) => {
  if (!/at least one|add (a|an|at least)|required to add/i.test(evidence)) return;
  const add = page.getByRole('button', { name: /^(\+\s*)?add\b/i }).first();
  if (await add.isVisible().catch(() => false)) {
    await add.scrollIntoViewIfNeeded().catch(() => {});
    await add.click().catch(() => {});
    ctx.notes.push(`pressed "${(await add.innerText().catch(() => 'Add')).trim()}" to add a row`);
    await sleep(500);
  }
};

/** Closes the "details do not match" window the mock NIN/CAC record can raise, if it is open. */
const dismissMismatch = async (page, ctx) => {
  if (await page.getByRole('dialog').filter({ hasText: /do not match|does not match/i }).isVisible().catch(() => false)) {
    ctx.notes.push('identity mismatch window: ' + (await page.getByRole('dialog').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300));
    await page.getByRole('button', { name: /correct my details|close|got it/i }).first().click().catch(() => {});
    await sleep(300);
  }
};

/** Walks one form to its end and presses submit. */
async function walkForm(page, formId, branch, shots) {
  const ctx = { state: { person: rand(PEOPLE.length), textarea: false, claim: /claim/.test(formId), identity: !/claim/.test(formId), corporate: /corporate|partners|brokers|agents/.test(formId) }, branch, typed: [], files: [], fileKeys: new Set(), problems: [], notes: [], steps: 0, trace: [] };
  page.sweepCtx = ctx;
  const first = await stepInfo(page);
  ctx.totalSteps = first ? first.of : 0;
  await shots('first-step');
  for (let guard = 0; guard < 40; guard += 1) {
    for (let round = 0; round < 10; round += 1) {
      const n = await fillRound(page, ctx);
      if (!n) break;
      await sleep(250);
    }
    const info = await stepInfo(page);
    if (process.env.SWEEP_DEBUG) log(`   [${formId}] step ${info && info.n}/${info && info.of}, typed ${ctx.typed.length}`);
    const cont = page.getByRole('button', { name: /^(continue|next)/i }).first();
    if (await cont.isVisible().catch(() => false)) {
      ctx.steps += 1;
      let moved = false;
      for (let attempt = 0; attempt < 4 && !moved; attempt += 1) {
        await dismissMismatch(page, ctx);
        await cont.scrollIntoViewIfNeeded().catch(() => {});
        await cont.click({ timeout: 8000 }).catch(async () => { await dismissMismatch(page, ctx); await cont.click({ timeout: 8000 }); });
        await sleep(900);
        const after = await stepInfo(page);
        if (process.env.SWEEP_DEBUG) log(`   clicked continue on ${info && info.n}; now ${after && after.n}`);
        if (after && info && after.n !== info.n) { moved = true; break; }
        const errs = await errorsOnScreen(page);
        const toast = await toastText(page);
        if (process.env.SWEEP_DEBUG) log(`   step ${info && info.n} blocked ${JSON.stringify(errs).slice(0, 300)} ${toast.slice(0, 200)}`);
        ctx.trace.push(`step ${info && info.n}: blocked ${JSON.stringify(errs).slice(0, 220)} toast=${toast.slice(0, 160)}`);
        await addRowIfNeeded(page, ctx, `${errs.join(' ')} ${toast}`);
        await fillRound(page, ctx);
      }
      if (!moved) { ctx.problems.push(`stuck on step ${info && info.n}`); await shots('stuck'); return ctx; }
      continue;
    }
    // Last step: send it. A few forms put a review dialog in between.
    await shots('last-step');
    const submit = page.getByRole('button', { name: /^(submit|send|confirm|finish)/i }).last();
    if (!(await submit.isVisible().catch(() => false))) { ctx.problems.push('no continue or submit button'); return ctx; }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await dismissMismatch(page, ctx);
      await submit.scrollIntoViewIfNeeded().catch(() => {});
      await submit.click({ timeout: 8000 }).catch(async () => { await dismissMismatch(page, ctx); await submit.click({ timeout: 8000 }); });
      // After the click: a guest is asked for a name and email, some forms show a review dialog,
      // and then the success window appears.
      let guestDone = false;
      for (let waited = 0; waited < 40000; waited += 500) {
        if (await page.locator('[data-testid="submission-reference"]').isVisible().catch(() => false)) break;
        if (!guestDone && await page.locator('#guest-name').isVisible().catch(() => false)) {
          await page.locator('#guest-name').fill('QA Sweep Tester');
          await page.locator('#guest-email').fill(QA_EMAIL);
          await page.locator('[role="dialog"] button[type="submit"]').first().click();
          guestDone = true;
          ctx.guestDialog = true;
        } else {
          const confirm = page.getByRole('dialog').getByRole('button', { name: /^(confirm|submit|yes|send)/i }).first();
          if (await confirm.isVisible().catch(() => false) && !(await page.locator('#guest-name').isVisible().catch(() => false))) await confirm.click().catch(() => {});
        }
        await sleep(500);
      }
      if (await page.locator('[data-testid="submission-reference"]').isVisible().catch(() => false)) {
        ctx.ticket = (await page.locator('[data-testid="submission-reference"] p.font-mono').innerText()).trim();
        return ctx;
      }
      const errs = await errorsOnScreen(page);
      if (process.env.SWEEP_DEBUG) log(`   submit blocked ${JSON.stringify(errs).slice(0, 300)}`);
      ctx.trace.push(`submit blocked ${JSON.stringify(errs).slice(0, 220)} toast=${(await toastText(page)).slice(0, 200)}`);
      const back = await stepInfo(page);
      await addRowIfNeeded(page, ctx, `${errs.join(' ')} ${await toastText(page)}`);
      await fillRound(page, ctx);
      if (back && info && back.n !== info.n) break;
    }
    if (!ctx.ticket && (await stepInfo(page))?.n !== info?.n) continue;
    ctx.problems.push('submit did not produce a reference');
    await shots('submit-failed');
    return ctx;
  }
  ctx.problems.push('too many steps');
  return ctx;
}

// ---------------------------------------------------------------------------------------------
// Stored record comparison
// ---------------------------------------------------------------------------------------------
const norm = (v) => String(v).toLowerCase().replace(/[\s,\-/().₦#:]/g, '');
const flatten = (value, out = []) => {
  if (value === null || value === undefined) return out;
  if (value && typeof value.toDate === 'function') { const d = value.toDate(); out.push(d.toISOString(), d.toISOString().slice(0, 10), `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`, String(d.getUTCFullYear())); return out; }
  if (Array.isArray(value)) { value.forEach((v) => flatten(v, out)); return out; }
  if (typeof value === 'object') { Object.values(value).forEach((v) => flatten(v, out)); return out; }
  out.push(String(value));
  return out;
};

async function findRecord(ticket, formId) {
  const schema = loadSchema(formId);
  for (const collection of [schema.collection, 'corporate-kyc', 'partnersCDD']) {
    const snap = await db.collection(collection).where('ticketId', '==', ticket).limit(1).get();
    if (!snap.empty) return { collection, id: snap.docs[0].id, data: snap.docs[0].data() };
  }
  return null;
}

/** Which typed answers cannot be found anywhere in the saved record. */
function missingAnswers(typed, data) {
  const haystack = flatten(data).map(norm);
  const joined = haystack.join('|');
  const missing = [];
  for (const t of typed) {
    if (t.choice) continue;
    const want = norm(t.value);
    if (!want) continue;
    const iso = t.value.match(/^(\d{4})-(\d\d)-(\d\d)$/);
    const asDate = t.value.match(/^(\d\d)\/(\d\d)\/(\d{4})$/) || (iso && [t.value, iso[3], iso[2], iso[1]]);
    const alt = asDate ? `${asDate[3]}-${asDate[2]}-${asDate[1]}` : null;
    const asString = asDate ? (() => { const u = new Date(Date.UTC(+asDate[3], +asDate[2] - 1, +asDate[1])).toUTCString().split(' '); return `${u[0].replace(',', '')} ${u[2]} ${u[1]} ${u[3]}`; })() : null;
    const phoneAlt = /^0\d{10}$/.test(t.value) ? t.value.slice(1) : null;
    const found = haystack.includes(want) || joined.includes(want) || (alt && joined.includes(norm(alt))) || (phoneAlt && joined.includes(phoneAlt))
      || (asString && joined.includes(norm(asString))) || (asDate && haystack.some((h) => h.includes(asDate[3]) && h.includes(asDate[2])));
    if (!found) missing.push(`${t.label}: ${t.value}`);
  }
  return missing;
}

// ---------------------------------------------------------------------------------------------
// Phase 1: every form
// ---------------------------------------------------------------------------------------------
const ACCOUNTS = { guest: null, customer: 'adaeze.okafor@example.com', broker: 'tunde.bakare.broker@example.com' };

async function runOne(browser, formId, role, branch, width) {
  const tag = `${formId}--${role}--${branch}--${width}`;
  const result = { formId, kind: kindOf(formId), role, branch, width, ok: false };
  const context = await newContext(browser, width, tag);
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const consoleErrors = [];
  const badResponses = [];
  page.on('pageerror', (e) => consoleErrors.push(`pageerror ${String(e.message).slice(0, 200)}`));
  page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(API)) badResponses.push(`${r.status()} ${r.request().method()} ${r.url().replace(API, '').slice(0, 80)}`); });
  const shots = async (name) => {
    if (!['first-step', 'success'].includes(name) && !/stuck|failed/.test(name)) return;
    const dir = path.join(OUT, 'forms');
    await page.screenshot({ path: path.join(dir, `${formId}__${role}__${name}__${width}.png`), fullPage: name === 'first-step' }).catch(() => {});
  };
  try {
    if (ACCOUNTS[role]) await signIn(page, ACCOUNTS[role]);
    await page.goto(`${APP}${ROUTE[formId]}`);
    // A signed-in customer with an unfinished saved draft is offered it first; start clean.
    const again = page.getByRole('button', { name: /start again/i });
    await again.waitFor({ timeout: 4000 }).then(() => again.click()).catch(() => {});
    await page.waitForSelector('form input, form textarea, form button[role="combobox"]', { timeout: 20000 });
    await sleep(600);
    const ctx = await walkForm(page, formId, branch, shots);
    Object.assign(result, { typedAnswers: ctx.typed, steps: ctx.totalSteps, typed: ctx.typed.length, files: ctx.files.length, problems: ctx.problems, notes: ctx.notes, trace: ctx.trace, ticket: ctx.ticket });
    if (ctx.ticket) {
      await sleep(400);
      await shots('success');
      const record = await findRecord(ctx.ticket, formId);
      result.collection = record && record.collection;
      result.recordId = record && record.id;
      if (!record) result.problems.push('no stored record for the ticket');
      else {
        result.missing = missingAnswers(ctx.typed, record.data);
        const urls = flatten(record.data).filter((v) => /^(gs|https?):\/\/.*(storage|upload|firebase|127\.0\.0\.1|localhost|appspot)/i.test(v));
        result.fileUrls = urls.length;
        if (ctx.files.length && urls.length < Math.min(ctx.files.length, 1)) result.problems.push('files typed but no stored file links');
      }
      result.ok = !!record && result.problems.length === 0 && (result.missing || []).length === 0;
    }
  } catch (e) {
    result.problems = [...(result.problems || []), `crash: ${String(e.message).split('\n')[0]}`];
    result.screenErrors = await errorsOnScreen(page).catch(() => []);
    result.typedAnswers = page.sweepCtx ? page.sweepCtx.typed : [];
    result.continueDisabled = await page.getByRole('button', { name: /^(continue|next)/i }).first().isDisabled().catch(() => null);
    await page.screenshot({ path: path.join(OUT, 'forms', `${tag}--crash.png`) }).catch(() => {});
  }
  result.consoleErrors = consoleErrors.slice(0, 5);
  result.badResponses = badResponses.slice(0, 8);
  await context.close();
  return result;
}

async function formsPhase(browser) {
  const ids = (ONLY || FORM_IDS).filter((id) => ROUTE[id]);
  const jobs = [];
  ids.forEach((formId, i) => {
    ROLES.forEach((role) => {
      // Customers and brokers: a sample of forms only (every third one, rotating), as asked.
      if (role !== 'guest' && (i + (role === 'broker' ? 1 : 0)) % 3 !== 0 && !ONLY) return;
      BRANCHES.forEach((branch, b) => jobs.push([formId, role, branch, Number(SIZES[(b + i) % SIZES.length])]));
    });
  });
  const resultsFile = path.join(OUT, 'forms-results.json');
  // Results are kept between runs; --resume skips combinations that already passed.
  const results = readJson(resultsFile, []);
  const key = (r) => `${r.formId}|${r.role}|${r.branch}`;
  const todo = process.argv.includes('--resume') ? jobs.filter(([f, r, b]) => !results.some((x) => x.ok && key(x) === `${f}|${r}|${b}`)) : jobs;
  const workers = Number(process.env.SWEEP_WORKERS || 3);
  let next = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    while (next < todo.length) {
      const job = todo[next]; next += 1;
      let r;
      try {
        r = await Promise.race([runOne(browser, ...job), new Promise((resolve) => setTimeout(() => resolve({ formId: job[0], kind: kindOf(job[0]), role: job[1], branch: job[2], width: job[3], ok: false, problems: ['timed out after 5 minutes'] }), 300000))]);
      } catch (e) { r = { formId: job[0], kind: kindOf(job[0]), role: job[1], branch: job[2], width: job[3], ok: false, problems: [`crash: ${e.message}`] }; }
      const at = results.findIndex((x) => key(x) === key(r));
      if (at >= 0) results[at] = r; else results.push(r);
      log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.formId} as ${r.role} (${r.branch}, ${r.width}px) ${r.ticket || ''} ${r.problems && r.problems.length ? '| ' + r.problems.join('; ').slice(0, 300) : ''} ${(r.missing || []).length ? '| missing: ' + r.missing.slice(0, 4).join('; ') : ''}`);
      fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2));
    }
  }));
  return results;
}

// ---------------------------------------------------------------------------------------------
// Phase 2: staff side (access, PDFs, status changes, users, analytics)
// ---------------------------------------------------------------------------------------------
const { execFileSync } = require('child_process');
const EMAILS = { claims: 'ngozi.adeyemi.claims@example.com', motor: 'emeka.nwosu.motor@example.com', compliance: 'fatima.bello.compliance@example.com', admin: 'ifeoma.chukwu.admin@example.com', super: 'olumide.adeleke.super@example.com' };
const staffFor = (formId) => (kindOf(formId) === 'Claim' || kindOf(formId) === 'Smart claim' ? 'claims' : 'compliance');

async function staffContext(browser, who, width = 1280) {
  const context = await newContext(browser, width, `staff-${who}`);
  const page = await context.newPage();
  await signIn(page, EMAILS[who]);
  return { context, page };
}

/** Downloads a record's PDF, renders page 1 and checks the text. */
async function pdfCheck(page, rec, typed) {
  const dir = path.join(OUT, 'pdfs');
  fs.mkdirSync(dir, { recursive: true });
  const out = { formId: rec.formId, ticket: rec.ticket, ok: false, problems: [] };
  await page.goto(`${APP}/admin/form/${rec.collection}/${rec.recordId}`);
  await page.getByRole('button', { name: /download pdf/i }).waitFor({ timeout: 20000 });
  await sleep(800);
  const screenText = await page.evaluate(() => document.body.innerText);
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: /download pdf/i }).click()]);
  const file = path.join(dir, `${rec.formId}__${rec.ticket}.pdf`);
  await download.saveAs(file);
  try {
    execFileSync('pdftoppm', ['-png', '-r', '70', '-f', '1', '-l', '1', '-singlefile', file, file.replace(/\.pdf$/, '')]);
    const text = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
    // The KYC/CDD/NFIU viewers print a picture of the screen: the PDF holds only the letterhead and title
    // as text, so the answers are read from the screen that was photographed.
    out.pictureOfScreen = text.replace(/\s+/g, ' ').length < 400;
    const flat = norm(out.pictureOfScreen ? `${text} ${screenText}` : text);
    if (!text.trim()) out.problems.push('PDF has no text');
    if (!text.includes(rec.ticket)) out.problems.push('ticket not in PDF');
    if (/undefined|\[object Object\]|NaN\b/.test(out.pictureOfScreen ? screenText : text)) out.problems.push(`bad text in PDF: ${((out.pictureOfScreen ? screenText : text).match(/.{0,30}(undefined|\[object Object\]|NaN\b).{0,30}/) || [''])[0].replace(/\s+/g, ' ')}`);
    if (!/NEM Insurance|199 Ikorodu/i.test(text)) out.problems.push('letterhead text not found');
    const missing = (typed || []).filter((t) => !t.choice && norm(t.value).length > 3 && !/^\d\d\/\d\d\/\d{4}$/.test(t.value) && !flat.includes(norm(t.value).slice(0, 40)));
    out.pdfMissing = missing.map((t) => `${t.label}: ${t.value}`).slice(0, 12);
    out.pages = Number((execFileSync('pdfinfo', [file], { encoding: 'utf8' }).match(/Pages:\s+(\d+)/) || [])[1]);
  } catch (e) { out.problems.push(`pdf tools: ${String(e.message).split('\n')[0]}`); }
  out.ok = out.problems.length === 0;
  return out;
}


/** Turns every captured message into .eml, rendered .html and a PNG (only ones not exported yet). */
async function exportEmails(browser) {
  const dir = path.join(OUT, 'emails');
  fs.mkdirSync(dir, { recursive: true });
  const decodeWord = (s) => s.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, enc, text) => (enc.toLowerCase() === 'b' ? Buffer.from(text, 'base64').toString('utf8') : text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (__, h) => String.fromCharCode(parseInt(h, 16)))));
  const out = [];
  const page = await browser.newPage({ viewport: { width: 700, height: 900 } });
  for (const f of fs.readdirSync(MAIL).filter((x) => x.endsWith('.eml')).sort()) {
    const raw = fs.readFileSync(path.join(MAIL, f), 'utf8');
    const unfold = raw.replace(/\r\n[ \t]+/g, ' ');
    const header = (n) => (unfold.match(new RegExp(`^${n}:\\s*(.*)$`, 'im')) || [])[1] || '';
    const subject = decodeWord(header('Subject')).trim();
    const to = header('X-Envelope-To');
    const parts = {};
    for (const type of ['text/plain', 'text/html']) {
      const at = raw.search(new RegExp(`Content-Type: ${type}`, 'i'));
      if (at === -1) continue;
      const rest = raw.slice(at);
      const bodyAt = rest.indexOf('\r\n\r\n');
      const enc = (rest.slice(0, bodyAt).match(/Content-Transfer-Encoding:\s*(\S+)/i) || [])[1] || '7bit';
      const boundary = (raw.match(/boundary="?([^";\r\n]+)"?/i) || [])[1];
      let body = rest.slice(bodyAt + 4);
      if (boundary) body = body.split(`\r\n--${boundary}`)[0];
      if (/quoted-printable/i.test(enc)) body = Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
      else if (/base64/i.test(enc)) body = Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
      parts[type] = body;
    }
    const base = `${f.replace('.eml', '')}-${slug(subject).replace(/ /g, '-').slice(0, 50)}`;
    fs.copyFileSync(path.join(MAIL, f), path.join(dir, `${base}.eml`));
    fs.writeFileSync(path.join(dir, `${base}.html`), parts['text/html'] || `<pre>${parts['text/plain'] || ''}</pre>`);
    await page.setContent(parts['text/html'] || `<pre>${parts['text/plain'] || ''}</pre>`, { waitUntil: 'load' }).catch(() => {});
    await page.screenshot({ path: path.join(dir, `${base}.png`), fullPage: true }).catch(() => {});
    const text = parts['text/plain'] || '';
    out.push({ file: f, to, subject, hasText: text.length > 20, bad: /undefined|\[object Object\]|NaN\b/.test((parts['text/html'] || '') + text), nin: /\b\d{11}\b/.test(text) });
  }
  await page.close();
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(out, null, 2));
  return out;
}

/** Presses a status button in the record viewer and confirms whatever window asks. */
async function changeStatus(page, label, reason) {
  await page.getByRole('button', { name: label }).first().click();
  await sleep(700);
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible().catch(() => false)) {
    const box = dialog.locator('textarea, input[type="text"]').first();
    if (await box.isVisible().catch(() => false)) await box.fill(reason);
    const buttons = await dialog.getByRole('button').allInnerTexts();
    const confirm = buttons.filter((t) => !/cancel|close/i.test(t)).pop();
    if (confirm) await dialog.getByRole('button', { name: confirm.trim() }).last().click();
  }
  await sleep(1500);
}

async function staffPhase(browser) {
  const results = readJson(path.join(OUT, 'forms-results.json'), []).filter((r) => r.ticket && r.recordId);
  const seen = new Set();
  const recs = results.filter((r) => (seen.has(r.formId) ? false : seen.add(r.formId)));
  const report = { access: [], pdfs: [], actions: [], users: [], analytics: null };
  const save = () => fs.writeFileSync(path.join(OUT, 'staff-results.json'), JSON.stringify(report, null, 2));

  // 1. Who can open which screens.
  const ROUTES = ['/admin', '/admin/claims-queue', '/admin/motor-claims', '/admin/all-risk-claims', '/admin/kyc/individual', '/admin/cdd/individual', '/admin/nfiu/individual', '/admin/users', '/admin/analytics', '/admin/events-log', '/admin/support', '/admin/remediation'];
  const EXPECT = {
    claims: ['/admin', '/admin/claims-queue', '/admin/motor-claims', '/admin/all-risk-claims'],
    motor: ['/admin', '/admin/claims-queue', '/admin/motor-claims'],
    compliance: ['/admin', '/admin/kyc/individual', '/admin/cdd/individual', '/admin/nfiu/individual'],
    admin: ROUTES.filter((r) => !['/admin/users', '/admin/analytics'].includes(r)),
    super: ROUTES,
  };
  for (const who of Object.keys(EMAILS)) {
    const { context, page } = await staffContext(browser, who);
    for (const route of ROUTES) {
      await page.goto(`${APP}${route}`);
      await sleep(1800);
      const url = new URL(page.url()).pathname;
      const allowed = url === route;
      const rows = await page.evaluate(() => (document.body.innerText.match(/of (\d+)\s*$/m) || document.body.innerText.match(/(\d+)\s+(?:submissions?|claims?)/) || [])[1] || (/No (submissions|claims|records)/i.test(document.body.innerText) ? '0' : ''));
      const row = { who, route, allowed, landed: url, rows };
      const expected = EXPECT[who].includes(route);
      // The motor-only claims user: other claim tables should show nothing of other classes.
      row.ok = allowed === expected || (who === 'motor' && route === '/admin/all-risk-claims');
      if (who === 'motor' && route === '/admin/all-risk-claims') row.ok = !allowed || rows === '0' || rows === '';
      report.access.push(row);
    }
    await context.close();
  }
  save();

  // 2. PDFs for every submitted form, opened by the right role.
  const byRole = { claims: recs.filter((r) => staffFor(r.formId) === 'claims'), compliance: recs.filter((r) => staffFor(r.formId) === 'compliance') };
  for (const role of Object.keys(byRole)) {
    const { context, page } = await staffContext(browser, role);
    for (const rec of byRole[role]) {
      let res;
      try { res = await pdfCheck(page, rec, rec.typedAnswers); } catch (e) { res = { formId: rec.formId, ticket: rec.ticket, ok: false, problems: [`crash: ${String(e.message).split('\n')[0]}`] }; }
      log(`${res.ok ? 'PASS' : 'FAIL'}  pdf ${res.formId} ${res.ticket} ${res.problems.join('; ')} ${(res.pdfMissing || []).length ? '| not in PDF: ' + res.pdfMissing.slice(0, 3).join('; ') : ''}`);
      report.pdfs.push(res);
      save();
    }
    await context.close();
  }

  // 3. Staff decisions on QA records: each should send the customer an email.
  // Prefer records a signed-in customer sent, so the dashboard and the customer's emails can be checked.
  const all = results.filter((r) => r.role === 'customer' || r.role === 'guest');
  const used = new Set();
  const take = (kinds, i = 0) => {
    const pool = all.filter((r) => kinds.includes(r.kind) && !used.has(r.formId));
    const hit = pool.filter((r) => r.role === 'customer')[i] || pool[i];
    if (hit) used.add(hit.formId);
    return hit;
  };
  const compliance = await staffContext(browser, 'compliance');
  for (const [kinds, button, reason] of [[['KYC', 'CDD'], /^approved/i, 'Documents checked'], [['CDD', 'KYC'], /^rejected/i, 'The ID document is not readable. Please send a clearer copy.'], [['NFIU', 'KYC'], /^processing/i, 'Under review']]) {
    const rec = take(kinds);
    const formId = rec && rec.formId;
    if (!rec) continue;
    const row = { formId, ticket: rec.ticket, action: String(button), ok: false };
    try {
      await compliance.page.goto(`${APP}/admin/form/${rec.collection}/${rec.recordId}`);
      await compliance.page.getByRole('button', { name: /download pdf/i }).waitFor({ timeout: 20000 });
      await changeStatus(compliance.page, button, reason);
      const snap = await db.collection(rec.collection).doc(rec.recordId).get();
      row.status = snap.data().status;
      row.ok = ['approved', 'rejected', 'processing'].includes(String(row.status).toLowerCase());
    } catch (e) { row.error = String(e.message).split('\n')[0]; }
    log(`${row.ok ? 'PASS' : 'FAIL'}  decision ${formId} ${row.ticket} -> ${row.status || row.error}`);
    report.actions.push(row); save();
  }
  await compliance.context.close();
  const claims = await staffContext(browser, 'claims');
  for (const [kinds, next, note] of [[['Claim'], 'Documents requested', 'Please send the police report'], [['Claim'], 'Claim declined', 'Not covered under the policy wording'], [['Smart claim'], 'Claim file complete', 'All documents received']]) {
    const rec = take(kinds);
    const formId = rec && rec.formId;
    if (!rec) continue;
    const row = { formId, ticket: rec.ticket, action: next, ok: false };
    try {
      await claims.page.goto(`${APP}/admin/form/${rec.collection}/${rec.recordId}`);
      await claims.page.getByRole('button', { name: /move claim/i }).click();
      const dialog = claims.page.getByRole('dialog');
      await dialog.getByText(next, { exact: false }).first().click();
      const note1 = dialog.locator('textarea').first();
      if (await note1.isVisible().catch(() => false)) await note1.fill(note);
      const more = dialog.locator('input[type="text"]');
      if (await more.count()) await more.first().fill('Police report').catch(() => {});
      await dialog.getByRole('button').filter({ hasNotText: /cancel|close/i }).last().click();
      await sleep(2500);
      const snap = await db.collection(rec.collection).doc(rec.recordId).get();
      row.step = snap.data().claim && snap.data().claim.step;
      row.status = snap.data().status;
      row.ok = !!row.step && row.step !== 'registered';
    } catch (e) { row.error = String(e.message).split('\n')[0]; await claims.page.screenshot({ path: path.join(OUT, `claim-move-${formId}.png`) }).catch(() => {}); }
    log(`${row.ok ? 'PASS' : 'FAIL'}  claim move ${formId} ${row.ticket} -> ${row.step || row.error}`);
    report.actions.push(row); save();
  }
  await claims.context.close();
  await sleep(2500);
  report.emails = await exportEmails(browser);
  save();
}

// ---------------------------------------------------------------------------------------------
// Phase 3: users page, analytics, customer dashboard, identity screens (light)
// ---------------------------------------------------------------------------------------------
async function usersPhase(browser) {
  const rows = [];
  const add = (name, ok, detail = '') => { rows.push({ name, ok, detail }); log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
  const { context, page } = await staffContext(browser, 'super');
  const email = 'qa.tester503@gmail.com';
  const roleOf = async () => { const s = await db.collection('userroles').where('email', '==', email).limit(1).get(); return s.empty ? null : s.docs[0].data(); };
  try {
    await page.goto(`${APP}/admin/users`);
    await page.getByRole('button', { name: /create user/i }).waitFor({ timeout: 20000 });
    if (!(await roleOf())) {
      await page.getByRole('button', { name: /create user/i }).click();
      const d = page.getByRole('dialog');
      await d.getByLabel(/full name/i).fill('QA Sweep Staffer');
      await d.getByLabel(/^email/i).fill(email);
      await d.getByRole('combobox').click();
      await page.getByRole('option', { name: /^claims/i }).first().click();
      await d.getByRole('button', { name: /^create user/i }).click();
      await sleep(3000);
    }
    const created = await roleOf();
    add('super admin creates a staff user', !!created, created ? `role ${created.role}` : 'not stored');
    await page.screenshot({ path: path.join(OUT, 'users-page.png') });
    await page.getByRole('tab', { name: /^staff/i }).click();
    await sleep(600);
    const row = page.locator('tr, [role="row"], li, div').filter({ hasText: 'QA Sweep Staffer' }).filter({ has: page.getByRole('combobox') }).last();
    await row.getByRole('combobox').click();
    await page.getByRole('option', { name: /^compliance/i }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^change role/i }).click();
    await sleep(2500);
    const afterRole = await roleOf();
    add('super admin changes the user role to Compliance', afterRole && /compliance/i.test(afterRole.role), afterRole && afterRole.role);
    await page.getByRole('button', { name: /edit claim access for qa sweep/i }).click({ timeout: 4000 }).catch(() => {});
    await sleep(500);
    await page.screenshot({ path: path.join(OUT, 'users-role-changed.png') });
  } catch (e) {
    add('users page flow', false, String(e.message).split('\n')[0]);
    await page.screenshot({ path: path.join(OUT, 'users-crash.png') }).catch(() => {});
  }
  await context.close();
  const admin = await staffContext(browser, 'admin');
  await admin.page.goto(`${APP}/admin/users`);
  await sleep(1500);
  add('plain admin is not allowed on the users page (super admin only by design)', /unauthorized/.test(admin.page.url()), admin.page.url());
  await admin.context.close();
  const sup = await staffContext(browser, 'super');
  await sup.page.goto(`${APP}/admin/analytics`);
  await sleep(4000);
  const text = await sup.page.evaluate(() => document.body.innerText);
  await sup.page.screenshot({ path: path.join(OUT, 'analytics-1280.png'), fullPage: true });
  add('super admin sees analytics with numbers', /analytics/i.test(text) && /\d/.test(text) && !/undefined|NaN\b|\[object Object\]/.test(text), text.replace(/\s+/g, ' ').slice(0, 120));
  await sup.context.close();
  fs.writeFileSync(path.join(OUT, 'users-results.json'), JSON.stringify(rows, null, 2));
}

async function dashboardPhase(browser) {
  const rows = [];
  const add = (name, ok, detail = '') => { rows.push({ name, ok, detail }); log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
  const results = readJson(path.join(OUT, 'forms-results.json'), []).filter((r) => r.role === 'customer' && r.ticket);
  const context = await newContext(browser, 1280, 'dashboard');
  const page = await context.newPage();
  await signIn(page, ACCOUNTS.customer);
  await page.goto(`${APP}/dashboard`);
  await sleep(4000);
  await page.screenshot({ path: path.join(OUT, 'customer-dashboard.png'), fullPage: true });
  const text = await page.evaluate(() => document.body.innerText);
  add('dashboard has no broken text', !/undefined|\[object Object\]|NaN\b/.test(text));
  let shown = 0;
  for (const r of results) {
    const snap = await db.collection(r.collection).doc(r.recordId).get();
    const status = String((snap.data() || {}).status || '');
    const there = text.includes(r.ticket);
    if (there) shown += 1;
    rows.push({ ticket: r.ticket, formId: r.formId, status, shown: there });
  }
  add(`dashboard lists the customer's QA submissions`, shown === results.length, `${shown} of ${results.length} tickets visible on the first screen`);
  await context.close();
  fs.writeFileSync(path.join(OUT, 'dashboard-results.json'), JSON.stringify(rows, null, 2));
}

/** Light check only (the real provider clients are tested elsewhere): the screens work with mock providers on. */
async function identityPhase(browser) {
  const crypto = require('crypto');
  const { Timestamp } = req('firebase-admin/firestore');
  const rows = [];
  const add = (name, ok, detail = '') => { rows.push({ name, ok, detail }); log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
  const listId = (await db.collection('identity-lists').add({ name: 'QA Sweep identity list', createdBy: 'sweep', listType: 'individual', totalEntries: 2 })).id;
  const mk = async (type, extra) => {
    const token = crypto.randomBytes(24).toString('base64url');
    await db.collection('identity-entries').add({ listId, token, status: 'link_sent', verificationType: type, email: QA_EMAIL, displayName: 'Test Customer', policyNumber: 'NEM/QA/0001',
      tokenExpiresAt: Timestamp.fromDate(new Date(Date.now() + 86400000)), verificationAttempts: 0, data: { firstName: 'Test', lastName: 'Customer', dateOfBirth: '1990-01-01', gender: 'Male' }, createdAt: Timestamp.now(), ...extra });
    return token;
  };
  const context = await newContext(browser, 390, 'identity');
  const page = await context.newPage();
  for (const [type, number] of [['NIN', '12345678901'], ['CAC', 'RC1234567']]) {
    const token = await mk(type, type === 'CAC' ? { data: { companyName: 'Test Company Ltd', registrationNumber: 'RC1234567', registrationDate: '2010-01-01', businessAddress: '14 Adeola Odeku Street, Victoria Island, Lagos' } } : {});
    await page.goto(`${APP}/verify/${token}`);
    await sleep(2500);
    await page.screenshot({ path: path.join(OUT, `verify-${type}-link.png`), fullPage: true });
    const box = page.locator('#identity-number');
    if (await box.isVisible().catch(() => false)) {
      await box.fill(number);
      const pdfFile = path.join(OUT, 'qa-sample.pdf');
      if (!fs.existsSync(pdfFile)) fs.writeFileSync(pdfFile, '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
      const inputs = page.locator('input[type="file"]');
      for (let i = 0; i < await inputs.count(); i += 1) await inputs.nth(i).setInputFiles(pdfFile);
      await page.getByRole('button', { name: /verify|submit|confirm|send|continue/i }).last().click().catch(() => {});
      await sleep(3500);
    }
    const text = await page.evaluate(() => document.body.innerText);
    await page.screenshot({ path: path.join(OUT, `verify-${type}-result.png`), fullPage: true });
    add(`${type} link page: number accepted with mock provider`, /thank|verified|confirmed|received|done|success/i.test(text), text.replace(/\s+/g, ' ').slice(0, 100));
  }
  await context.close();
  // Autofill on the forms: NIN fills names and date of birth, CAC says it verified.
  const c2 = await newContext(browser, 1280, 'autofill');
  const p2 = await c2.newPage();
  const seen = []; p2.on('response', async (r) => { if (/autofill/.test(r.url())) seen.push(`${r.status()} ${r.url().split('/api')[1]} ${(await r.text().catch(() => '')).slice(0, 160)}`); });
  await signIn(p2, ACCOUNTS.customer); // autofill only runs for signed-in customers (guests are checked at submit)
  await p2.goto(`${APP}/kyc/individual`);
  await p2.waitForSelector('form input');
  const nin = p2.locator('input[name="NIN"], input#NIN, input[id*="nin" i], input[name*="nin" i]').first();
  const ninOk = await nin.isVisible().catch(() => false);
  if (ninOk) { await nin.fill('12345678901'); await nin.press('Tab'); await sleep(3000); }
  const first = await p2.locator('#firstName').inputValue().catch(() => '');
  await p2.screenshot({ path: path.join(OUT, 'autofill-nin.png'), fullPage: true });
  const shownMsg = await p2.evaluate(() => document.body.innerText);
  add('NIN autofill: a signed-in customer is told the number is checked on submit (match-only by design)', ninOk && /when you submit/i.test(shownMsg) && !/could not verify this NIN/i.test(shownMsg), `first name "${first}" ${seen.join(' | ')}`);
  await c2.close();
  fs.writeFileSync(path.join(OUT, 'identity-results.json'), JSON.stringify(rows, null, 2));
}

(async () => {
  const browser = await chromium.launch();
  try {
    if (PHASES.includes('forms')) await formsPhase(browser);
    if (PHASES.includes('staff')) await staffPhase(browser);
    if (PHASES.includes('users')) await usersPhase(browser);
    if (PHASES.includes('dashboard')) await dashboardPhase(browser);
    if (PHASES.includes('identity')) await identityPhase(browser);
    if (PHASES.includes('emails')) await exportEmails(browser);
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
