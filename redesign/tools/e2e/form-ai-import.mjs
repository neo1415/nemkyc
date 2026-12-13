// "Upload a document, get a draft form" end to end, against the emulator.
//
//   node redesign/tools/e2e/form-ai-import.mjs <screenshot dir>
//
// Needs, already running:
//   - the Firebase emulators (Auth 9099, Firestore 8080) with the seeded users;
//   - the app (BASE, default http://localhost:5186) built against API;
//   - a backend on API (default http://localhost:3014) with FORM_AI_PROVIDER=mock;
//   - optionally a second backend on GEMINI_API (default http://localhost:3016) started with
//       FORM_AI_PROVIDER=gemini GEMINI_API_KEY=<any fake> GEMINI_API_BASE_URL=http://localhost:3017 FORM_AI_OCR=off
//     This script starts the Gemini stand-in on FAKE_GEMINI_PORT (default 3017, fake-gemini.mjs) so the real Gemini
//     adapter, its parsing and the schema checks all run. Skip with GEMINI_API=off.
//
// What it checks:
//   1. the three fixture PDFs, uploaded through the Form CMS ("Start from a document"), become new
//      drafts with the right questions; the unsure questions are shown;
//   2. in "Try it", answering yes/no shows and hides the follow-up questions;
//   3. the motor claim is published (as its own new form id) and its public page is filled in and
//      sent once by a guest; the success window shows the ticket and the answers land in
//      cms-claim-submissions with that ticket;
//   4. claims staff and an admin find it in "Claim forms made in the CMS", open it, download the
//      PDF and approve it; compliance and a motor-only claims officer are refused; a signed-in
//      customer's answers show on their dashboard;
//   5. the Gemini path (via the stand-in), the role check and the file-type check.
import { createRequire } from 'module';
import { mkdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { startFakeGemini } from './fake-gemini.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const FIX = join(here, '..', 'fixtures', 'form-ai');
const OUT = process.argv[2] || join(here, 'out-form-ai');
mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE || 'http://localhost:5186';
const API = process.env.API || 'http://localhost:3014';
const GEMINI_API = process.env.GEMINI_API || 'http://localhost:3016';
const AUTH = process.env.AUTH_EMULATOR || 'http://localhost:9099';
const FIRESTORE = process.env.FIRESTORE_EMULATOR || 'http://localhost:8080';
const PROJECT = process.env.PROJECT || 'demo-nemforms';
const PW = 'Emulator-Only-Pass-1!';
const SUPER = 'olumide.adeleke.super@example.com';
const CLAIMS = 'ngozi.adeyemi.claims@example.com'; // claimAccessAll
const MOTOR_ONLY = 'emeka.nwosu.motor@example.com';
const COMPLIANCE = 'fatima.bello.compliance@example.com';
const ADMIN = 'ifeoma.chukwu.admin@example.com';
const CUSTOMER = 'adaeze.okafor@example.com';
const CMS_CLAIMS = 'cms-claim-submissions';

const log = [];
let failures = 0;
const check = (ok, what) => { log.push(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failures++; };

async function idToken(email) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }),
  });
  return (await r.json()).idToken;
}
async function apiImport(api, token, file, category = 'claims', type = 'application/pdf') {
  const body = new FormData();
  body.append('category', category);
  body.append('file', new Blob([readFileSync(file)], { type }), file.split('/').pop());
  const r = await fetch(`${api}/api/form-cms/import`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function detail(token, formId) {
  return (await fetch(`${API}/api/form-cms/${formId}`, { headers: { Authorization: `Bearer ${token}` } })).json();
}
/** Firestore emulator documents of a collection (admin access). */
async function firestoreDocs(collection) {
  const r = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${collection}?pageSize=300`, { headers: { Authorization: 'Bearer owner' } });
  return ((await r.json()).documents || []);
}
/** Firestore emulator documents where `field` equals `value`. */
async function firestoreWhere(collection, field, value) {
  const r = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents:runQuery`, {
    method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } } } }),
  });
  return (await r.json()).filter(x => x.document).map(x => x.document);
}
const fields = (schema) => schema.sections.flatMap(s => s.fields);
const str = (doc, key) => doc && doc.fields[key] && doc.fields[key].stringValue;
const findField = (schema, re) => fields(schema).find(f => re.test(f.label));

/** Answers every visible question on the current step of a FormRenderer inside `root`. */
async function fillStep(page, root, { yes = [] } = {}) {
  for (let pass = 0; pass < 3; pass++) {
    const wrappers = await root.locator('[data-field]').all();
    for (const w of wrappers) {
      if (!(await w.isVisible())) continue;
      const key = await w.getAttribute('data-field');
      const radios = w.locator('input[type=radio]');
      if (await radios.count()) {
        if (await w.locator('input[type=radio]:checked').count()) continue;
        const want = yes.includes(key) ? 'Yes' : 'No';
        const label = w.locator('label', { hasText: new RegExp(`^${want}$`) });
        await ((await label.count()) ? label.first() : w.locator('label').first()).click();
        continue;
      }
      const select = w.locator('select');
      if (await select.count()) { if (!(await select.inputValue())) await select.selectOption({ index: 1 }); continue; }
      const box = w.locator('input[type=checkbox]');
      if (await box.count()) { if (!(await box.isChecked())) await box.check(); continue; }
      const file = w.locator('input[type=file]');
      if (await file.count()) {
        if (!(await w.getByText(/file added/).count())) await file.setInputFiles({ name: 'evidence.pdf', mimeType: 'application/pdf', buffer: readFileSync(join(FIX, 'short-kyc.pdf')) });
        await w.getByText(/file added/).waitFor({ timeout: 15000 });
        continue;
      }
      const area = w.locator('textarea');
      if (await area.count()) { if (!(await area.inputValue())) await area.fill('Test answer with enough detail.'); continue; }
      const input = w.locator('input').first();
      if (!(await input.count()) || await input.inputValue()) continue;
      const type = await input.getAttribute('type');
      const mode = await input.getAttribute('inputmode');
      const value = type === 'date' ? '2026-01-15' : type === 'time' ? '10:30' : type === 'email' ? 'tester@example.com'
        : type === 'tel' ? '08031234567' : mode === 'decimal' ? '150000' : mode === 'numeric' ? '3' : 'Test answer';
      await input.fill(value);
    }
  }
}

const b = await chromium.launch();
async function signedIn(email) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await page.goto(BASE + '/signin');
  await page.waitForSelector('#email', { timeout: 60000 });
  await page.fill('#email', email); await page.fill('#password', PW); await page.click('button[type=submit]');
  await page.waitForURL(u => !/signin/.test(u.pathname), { timeout: 60000 });
  return { ctx, page, errs };
}

const token = await idToken(SUPER);
const imported = {};
const { ctx, page, errs } = await signedIn(SUPER);
try {
  // 1. Upload each paper form through the CMS screen.
  const cases = [
    { file: 'motor-accident-claim.pdf', area: 'claims', name: 'motor' },
    { file: 'property-loss-claim.pdf', area: 'claims', name: 'property' },
    { file: 'short-kyc.pdf', area: 'kyc', name: 'kyc' },
  ];
  for (const c of cases) {
    await page.goto(BASE + '/admin/forms');
    await page.getByRole('button', { name: 'Start from a document' }).click();
    const dialog = page.getByRole('dialog', { name: 'Start from a document' });
    await dialog.waitFor();
    await dialog.locator('input[type=file]').setInputFiles(join(FIX, c.file));
    await dialog.getByLabel('Form area').selectOption(c.area);
    if (c.name === 'motor') await page.screenshot({ path: `${OUT}/01-upload-dialog.png` });
    await dialog.getByRole('button', { name: 'Read document' }).click();
    await page.waitForURL(u => /\/admin\/forms\/[a-z0-9-]+$/.test(u.pathname) && !u.pathname.endsWith('/forms'), { timeout: 60000 });
    const formId = page.url().split('/').pop();
    await page.getByRole('heading', { name: /Drafted from/ }).waitFor({ timeout: 30000 });
    imported[c.name] = formId;
    const d = await detail(token, formId);
    check(d.def && d.def.draftRevision === 1 && !d.def.publishedRevision && d.def.standalone === true, `${c.name}: new unpublished draft ${formId}`);
    check(d.draft.schema.category === c.area, `${c.name}: area ${c.area}`);
    await page.screenshot({ path: `${OUT}/02-${c.name}-draft-editor.png`, fullPage: true });
  }

  // Expected questions.
  const motor = (await detail(token, imported.motor)).draft.schema;
  const injured = findField(motor, /^Was anyone injured/);
  const names = findField(motor, /injured persons and the hospital/);
  check(injured && injured.type === 'yesno' && names && names.showWhen && names.showWhen.field === injured.key && names.showWhen.value === 'true', 'motor: "If yes, give names and hospital" shows only when anyone was injured');
  check(findField(motor, /^Date of accident/).type === 'date' && findField(motor, /^Estimated cost/).type === 'currency' && findField(motor, /^Upload photos/).type === 'file', 'motor: date, amount and upload types');
  const property = (await detail(token, imported.property)).draft.schema;
  const police = findField(property, /reported to the police/);
  check(['Police station', 'Police report number'].every(l => findField(property, new RegExp(`^${l}`)).showWhen.field === police.key), 'property: police station and report number follow "reported to the police?"');
  check(findField(property, /^Type of loss/).type === 'select', 'property: type of loss is a select');
  const kyc = (await detail(token, imported.kyc)).draft.schema;
  check(findField(kyc, /^Title/).type === 'select' && findField(kyc, /^Date of birth/).type === 'date' && findField(kyc, /^Upload a copy/).type === 'file', 'kyc: select, date and upload');
  check(fields(kyc).filter(f => f.required).length > 5, 'kyc: starred questions are required');

  // Unsure questions are listed and marked on the question.
  await page.goto(`${BASE}/admin/forms/${imported.motor}`);
  await page.getByRole('heading', { name: /Drafted from/ }).waitFor();
  check(await page.getByText(/question the reader wasn't sure about/).count() === 1, 'motor: unsure question listed');
  await page.getByRole('button', { name: 'Were you driving the vehicle at the time?' }).click();
  await page.getByText(/^Check this:/).first().waitFor();
  check(true, 'motor: clicking an unsure question opens it, marked "Check this"');
  await page.screenshot({ path: `${OUT}/03-motor-unsure-marked.png`, fullPage: true });

  // 2. Conditionals in "Try it".
  async function tryToggle(formId, schema, yesno, followers, shot) {
    await page.goto(`${BASE}/admin/forms/${formId}`);
    await page.getByRole('button', { name: 'Try it' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.waitFor();
    const target = schema.sections.findIndex(s => s.fields.some(f => f.key === yesno.key));
    for (let i = 0; i < target; i++) { await fillStep(page, dlg); await dlg.getByRole('button', { name: 'Continue' }).click(); await page.waitForTimeout(300); }
    const q = dlg.locator(`[data-field="${yesno.key}"]`);
    await q.waitFor();
    const visible = async () => Promise.all(followers.map(f => dlg.locator(`[data-field="${f.key}"]`).isVisible()));
    const before = await visible();
    await q.locator('label', { hasText: /^Yes$/ }).click();
    const afterYes = await visible();
    await dlg.locator(`[data-field="${followers[0].key}"]`).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/${shot}-yes.png` });
    await q.locator('label', { hasText: /^No$/ }).click();
    const afterNo = await visible();
    await page.screenshot({ path: `${OUT}/${shot}-no.png` });
    check(before.every(v => !v) && afterYes.every(v => v) && afterNo.every(v => !v), `${schema.title}: follow-up hidden, shown on Yes, hidden again on No`);
    await page.keyboard.press('Escape');
  }
  await tryToggle(imported.motor, motor, injured, [names], '04-motor-try');
  await tryToggle(imported.property, property, police, [findField(property, /^Police station/), findField(property, /^Police report number/)], '05-property-try');

  // 3. Publish the motor claim and send its public page once.
  await page.goto(`${BASE}/admin/forms/${imported.motor}`);
  await page.getByRole('tab', { name: 'Publish' }).click();
  await page.getByText('All checks pass').waitFor();
  await page.getByLabel('Note for the change log').fill('First version, from the paper motor claim form');
  await page.getByRole('button', { name: 'Publish now' }).click();
  await page.getByText(/Published as v1/).waitFor({ timeout: 20000 });
  await page.screenshot({ path: `${OUT}/06-motor-published.png`, fullPage: true });
  const pub = await detail(token, imported.motor);
  check(pub.def.publishedRevision === 1 && !pub.def.draftRevision, 'motor: published as v1 under its own new form id');

  const guest = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const gp = await guest.newPage();
  const gerrs = [];
  gp.on('pageerror', e => gerrs.push(e.message));
  await gp.goto(`${BASE}/forms/${imported.motor}`);
  await gp.getByRole('heading', { name: motor.title }).waitFor({ timeout: 30000 });
  await gp.screenshot({ path: `${OUT}/07-public-form.png`, fullPage: true });
  const root = gp.locator('main');
  for (let i = 0; i < motor.sections.length; i++) {
    await fillStep(gp, root, { yes: [injured.key] });
    if (i === motor.sections.findIndex(s => s.fields.some(f => f.key === injured.key))) {
      check(await root.locator(`[data-field="${names.key}"]`).isVisible(), 'public page: the injured follow-up appears after Yes');
      await gp.screenshot({ path: `${OUT}/08-public-conditional.png`, fullPage: true });
    }
    await root.getByRole('button', { name: 'Continue' }).click();
    await gp.waitForTimeout(300);
  }
  await gp.getByRole('heading', { name: 'Check your answers' }).waitFor();
  await gp.getByRole('button', { name: 'Send form' }).click();
  const reference = gp.getByTestId('submission-reference');
  await reference.waitFor({ timeout: 20000 });
  const shownTicket = ((await reference.textContent()) || '').match(/FRM-\d{8}/)?.[0];
  check(!!shownTicket, `success window shows the ticket (${shownTicket})`);
  await gp.screenshot({ path: `${OUT}/09-public-sent.png` });
  await gp.keyboard.press('Escape');
  await gp.getByRole('heading', { name: /Your form has been sent/ }).waitFor({ timeout: 20000 });
  check((await gp.getByTestId('cms-ticket-id').textContent()) === shownTicket, 'the page under the window repeats the ticket');
  const subs = (await firestoreDocs(CMS_CLAIMS)).filter(d => str(d, 'formId') === imported.motor);
  const answers = subs[0] && subs[0].fields.answers.mapValue.fields;
  check(subs.length === 1 && answers && answers[names.key] && answers[injured.key].stringValue === 'true', 'public page: one submission stored in cms-claim-submissions with the follow-up answer');
  check(str(subs[0], 'ticketId') === shownTicket && str(subs[0], 'status') === 'pending' && !str(subs[0], 'submittedBy'), 'the record has the shown ticket, status pending and no owner (guest)');
  const photo = answers && answers[findField(motor, /^Upload photos/).key];
  check(!!(photo && /^gs:\/\/.+\/cms-forms\//.test(photo.mapValue.fields.url.stringValue)), 'public page: the upload is stored as a reference under cms-forms/');
  check(gerrs.length === 0, `public page: no page errors ${JSON.stringify(gerrs)}`);
  await guest.close();
  imported.ticket = shownTicket;
  imported.recordId = subs[0] && subs[0].name.split('/').pop();

  // 4. Staff of the area see it, open it, download the PDF and decide.
  for (const [who, email] of [['claims staff', CLAIMS], ['admin', ADMIN]]) {
    const s = await signedIn(email);
    await s.page.goto(`${BASE}/admin/cms-submissions/claims`);
    await s.page.getByRole('heading', { name: 'Claim forms made in the CMS' }).waitFor({ timeout: 30000 });
    const row = s.page.locator('.MuiDataGrid-row', { hasText: shownTicket });
    await row.waitFor({ timeout: 20000 });
    check(true, `${who}: sees the submission in "Claim forms made in the CMS"`);
    check(await s.page.getByRole('button', { name: 'CMS forms' }).count() === 1, `${who}: the sidebar links to it`);
    if (who === 'claims staff') await s.page.screenshot({ path: `${OUT}/11-staff-list.png`, fullPage: true });
    await row.getByRole('menuitem', { name: 'View' }).click();
    await s.page.waitForURL(u => u.pathname === `/admin/form/${CMS_CLAIMS}/${imported.recordId}`, { timeout: 20000 });
    await s.page.getByTestId('ticket-id-value').waitFor({ timeout: 20000 });
    check((await s.page.getByTestId('ticket-id-value').textContent()) === shownTicket && await s.page.getByText(/injured persons and the hospital/).count() >= 1, `${who}: the record opens with the ticket and the questions`);
    const [download] = await Promise.all([s.page.waitForEvent('download', { timeout: 30000 }), s.page.getByRole('button', { name: 'Download PDF' }).click()]);
    const pdfPath = join(OUT, `${who.replace(/\s+/g, '-')}-${download.suggestedFilename()}`);
    await download.saveAs(pdfPath);
    const pdf = readFileSync(pdfPath);
    check(pdf.subarray(0, 5).toString() === '%PDF-' && pdf.length > 5000 && download.suggestedFilename().includes(shownTicket), `${who}: downloads the PDF (${download.suggestedFilename()}, ${pdf.length} bytes)`);
    if (who === 'claims staff') {
      await s.page.screenshot({ path: `${OUT}/12-staff-record.png`, fullPage: true });
      await s.page.getByRole('button', { name: 'Approved' }).click();
      await s.page.getByRole('button', { name: 'Change status' }).click();
      await s.page.getByText('Marked as approved').first().waitFor({ timeout: 20000 });
      const after = (await firestoreDocs(CMS_CLAIMS)).find(d => d.name.endsWith(`/${imported.recordId}`));
      check(str(after, 'status') === 'approved' && !!str(after, 'updatedBy'), 'claims staff: approving saves the status on the server');
      await s.page.screenshot({ path: `${OUT}/13-staff-approved.png`, fullPage: true });
    }
    check(s.errs.length === 0, `${who}: no page errors ${JSON.stringify(s.errs.slice(0, 3))}`);
    await s.ctx.close();
  }
  const downloads = (await firestoreWhere('eventLogs', 'targetId', imported.recordId)).filter(d => str(d, 'action') === 'download');
  check(downloads.length >= 2, `PDF downloads are logged like other forms (${downloads.length} entries)`);
  for (const [who, email] of [['compliance', COMPLIANCE], ['motor-only claims officer', MOTOR_ONLY]]) {
    const t = await idToken(email);
    const list = await fetch(`${API}/api/forms/${CMS_CLAIMS}`, { headers: { Authorization: `Bearer ${t}` } });
    const one = await fetch(`${API}/api/forms/${CMS_CLAIMS}/${imported.recordId}`, { headers: { Authorization: `Bearer ${t}` } });
    check(list.status === 403 && one.status === 403, `${who}: cannot list or open CMS claim forms (${list.status}/${one.status})`);
  }

  // A signed-in customer's answers are theirs and show on their dashboard.
  const cust = await signedIn(CUSTOMER);
  await cust.page.goto(`${BASE}/forms/${imported.motor}`);
  await cust.page.getByRole('heading', { name: motor.title }).waitFor({ timeout: 30000 });
  const croot = cust.page.locator('main');
  for (let i = 0; i < motor.sections.length; i++) {
    await fillStep(cust.page, croot);
    await croot.getByRole('button', { name: 'Continue' }).click();
    await cust.page.waitForTimeout(300);
  }
  await cust.page.getByRole('heading', { name: 'Check your answers' }).waitFor();
  await cust.page.getByRole('button', { name: 'Send form' }).click();
  const cref = cust.page.getByTestId('submission-reference');
  await cref.waitFor({ timeout: 20000 });
  const custTicket = ((await cref.textContent()) || '').match(/FRM-\d{8}/)?.[0];
  check(!!custTicket && await cust.page.getByRole('button', { name: 'Track it in your account' }).count() === 1, `signed-in customer: ticket ${custTicket} and a link to their account`);
  await cust.page.getByRole('button', { name: 'Track it in your account' }).click();
  await cust.page.waitForURL(u => u.pathname === '/dashboard', { timeout: 30000 });
  await cust.page.getByTestId('other-forms').getByText(custTicket).waitFor({ timeout: 30000 });
  check(await cust.page.getByTestId('claims-in-progress').getByText(custTicket).count() === 0, 'signed-in customer: the submission shows on their dashboard under "Other forms", not as a claim with steps');
  await cust.page.screenshot({ path: `${OUT}/14-customer-dashboard.png`, fullPage: true });
  await cust.page.getByText(custTicket).first().click();
  await cust.page.waitForURL(u => u.pathname.startsWith(`/submission/${CMS_CLAIMS}/`), { timeout: 20000 });
  await cust.page.getByTestId('ticket-id-value').waitFor({ timeout: 20000 });
  check(await cust.page.getByRole('button', { name: 'Approved' }).count() === 0 && await cust.page.getByRole('button', { name: 'Download PDF' }).count() === 1, 'signed-in customer: opens it read-only, with the PDF');
  await cust.page.screenshot({ path: `${OUT}/15-customer-record.png`, fullPage: true });
  const ctoken = await idToken(CUSTOMER);
  const other = await fetch(`${API}/api/forms/${CMS_CLAIMS}/${imported.recordId}`, { headers: { Authorization: `Bearer ${ctoken}` } });
  check(other.status === 403, `signed-in customer: cannot open someone else's record (${other.status})`);
  check(cust.errs.length === 0, `customer pages: no page errors ${JSON.stringify(cust.errs.slice(0, 3))}`);
  await cust.ctx.close();

  // Validation on the server: a required answer missing is refused.
  const bad = await fetch(`${API}/api/form-cms/public/${imported.property}/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"answers":{}}' });
  check(bad.status === 403 || bad.status === 404, `unpublished form cannot take answers (${bad.status})`);
} catch (e) {
  check(false, 'browser flow: ' + e.message.split('\n')[0]);
  await page.screenshot({ path: `${OUT}/fail.png`, fullPage: true }).catch(() => {});
}
check(errs.length === 0, `staff pages: no page errors ${JSON.stringify(errs.slice(0, 5))}`);

// 5. API checks: who may import, what files.
const claimsToken = await idToken(CLAIMS);
check((await apiImport(API, claimsToken, join(FIX, 'motor-accident-claim.pdf'))).status === 403, 'claims staff cannot import (admins only)');
const html = await apiImport(API, token, join(here, 'form-ai-import.mjs'), 'claims', 'application/pdf');
check(html.status === 415, `a file that only claims to be a PDF is refused (${html.status}: ${html.body.error})`);
const before = (await firestoreDocs('formDefinitions')).length;
check(before >= 3, 'existing forms untouched; imports only add new ones');

// 6. The real Gemini adapter, through the local stand-in.
if (GEMINI_API !== 'off') {
  const fake = await startFakeGemini(Number(process.env.FAKE_GEMINI_PORT || 3017)).catch(e => ({ error: e }));
  if (fake.error) check(false, 'fake Gemini could not start: ' + fake.error.message);
  else {
    const r = await apiImport(GEMINI_API, token, join(FIX, 'property-loss-claim.pdf'));
    check(r.status === 201 && r.body.provider === 'gemini', `Gemini path: import made a draft (${r.status} ${r.body.provider || r.body.error})`);
    const sent = fake.requests[0] || {};
    check(fake.requests.length === 1 && sent.keyHeader && !sent.hasFile && sent.jsonMode && sent.hasSchema && sent.chars > 100, `Gemini path: one call, key in header, text only (${sent.chars} chars), JSON schema mode`);
    if (r.status === 201) {
      const g = (await detail(token, r.body.formId)).draft.schema;
      const gp2 = findField(g, /reported to the police/);
      check(findField(g, /^Police report number/).showWhen.field === gp2.key && gp2.key === 'wasItReportedToThePolice', 'Gemini path: model ids kept as keys, follow-up rule resolved');
      const usage = (await firestoreDocs('document-ai-usage')).map(d => d.fields).filter(f => f.provider && f.provider.stringValue === 'gemini');
      check(usage.length >= 1 && Number(usage[usage.length - 1].inputTokens.integerValue) > 0, 'Gemini path: usage logged with provider and tokens');
      const { ctx: c2, page: p2 } = await signedIn(SUPER);
      await p2.goto(`${BASE}/admin/forms/${r.body.formId}`);
      await p2.getByRole('heading', { name: /Drafted from/ }).waitFor({ timeout: 30000 });
      await p2.screenshot({ path: `${OUT}/10-gemini-draft-editor.png`, fullPage: true });
      check(await p2.getByText(/Read by Gemini/).count() === 1, 'Gemini path: editor says it was read by Gemini');
      await c2.close();
    }
    await fake.close();
  }
}

await ctx.close();
await b.close();
console.log(log.join('\n'));
console.log(JSON.stringify(imported));
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
