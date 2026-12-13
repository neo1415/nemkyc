// Audit P-04 (pilot): the five Smart claim forms drawn by the form engine store the same record
// as the hand-written pages.
//
// For each form the same answers are typed into the old page and into the engine page in a real
// browser, both are submitted to the backend, and the two Firestore documents are compared field
// by field. Only the values that differ between any two submissions (ticket number, timestamps,
// retry key) are compared by shape instead of by value.
//
// Emulators only. Needs the backend and TWO Vite servers (the flag is read when Vite starts):
//   LEGACY_URL (default http://localhost:5183)  started with VITE_FORM_ENGINE_FORMS= (set but empty)
//   ENGINE_URL (default http://localhost:5184)  started with all five ids in VITE_FORM_ENGINE_FORMS
// Run: NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/smart-claims-engine.cjs
// Each run sends 10 guest claims; the backend allows 20 an hour from one address, so restart it
// before a third run. The claims and the account this script creates are deleted at the end.
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { chromium } = require('playwright');
const { initializeApp } = req('firebase-admin/app');
const { getFirestore, Timestamp } = req('firebase-admin/firestore');
const { getAuth } = req('firebase-admin/auth');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-')
  || !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const LEGACY_URL = process.env.LEGACY_URL || 'http://localhost:5183';
const ENGINE_URL = process.env.ENGINE_URL || 'http://localhost:5184';
const RUN = Date.now();
const PASSWORD = 'Emulator-Only-Pass-1!';

initializeApp({ projectId: 'demo-nemforms' });
const db = getFirestore();

const FORMS = [
  { id: 'smart-motorist-protection-claim', route: '/claims/smart-motorist-protection', collection: 'smart-motorist-protection-claims', product: 'Smart Motorist Protection', nameKey: 'nameOfInsured' },
  { id: 'smart-students-protection-claim', route: '/claims/smart-students-protection', collection: 'smart-students-protection-claims', product: 'Smart Students Protection', nameKey: 'nameOfInsured' },
  { id: 'smart-traveller-protection-claim', route: '/claims/smart-traveller-protection', collection: 'smart-traveller-protection-claims', product: 'Smart Traveller Protection', nameKey: 'companyName' },
  { id: 'smart-artisan-protection-claim', route: '/claims/smart-artisan-protection', collection: 'smart-artisan-protection-claims', product: 'Smart Artisan Protection', nameKey: 'nameOfInsured' },
  { id: 'smart-generation-z-protection-claim', route: '/claims/smart-generation-z-protection', collection: 'smart-generation-z-protection-claims', product: 'Smart Generation Z Protection', nameKey: 'nameOfInsured' },
];

/** Every question answered: two witnesses, the choice that appears once a doctor is named, all dates. */
const answersFor = (form) => ({
  policyNumber: `NEM/SP/${RUN} (TEST)`,
  periodOfCoverFrom: '2026-01-01',
  periodOfCoverTo: '2026-12-31',
  [form.nameKey]: "Adaeze O'Kafor-Bello (TEST)",
  address: '12 Marina Road,\nLagos Island',
  phone: '+234 803 000 0001',
  email: 'adaeze.p04@example.com',
  accidentDate: '2026-03-05',
  accidentTime: '14:30',
  accidentLocation: 'Ikorodu Road, Lagos',
  accidentDescription: 'Slipped on a wet floor & fell; "left wrist" hurt. ₦5,000 paid at the clinic.',
  injuryDescription: 'Fractured left wrist',
  witnesses: [
    { name: 'Tunde Bakare (TEST)', address: '4 Allen Avenue, Ikeja' },
    { name: 'Ngozi Adeyemi (TEST)', address: '9 Aba Road,\nPort Harcourt' },
  ],
  doctorNameAddress: 'Dr Bello, General Hospital, Marina',
  isUsualDoctor: 'no',
  totalIncapacityFrom: '2026-03-05',
  totalIncapacityTo: '2026-03-19',
  partialIncapacityFrom: '2026-03-20',
  partialIncapacityTo: '2026-04-30',
  otherInsurerName: 'Other Insurer Plc (TEST)',
  otherInsurerAddress: '1 Broad Street, Lagos',
  otherInsurerPolicyNumber: 'OI-778',
  signature: 'Adaeze Okafor',
});

const STEPS = [
  ['policyNumber', 'periodOfCoverFrom', 'periodOfCoverTo'],
  ['NAME', 'address', 'phone', 'email'],
  ['accidentDate', 'accidentTime', 'accidentLocation', 'accidentDescription', 'injuryDescription', 'witnesses', 'doctorNameAddress', 'isUsualDoctor',
    'totalIncapacityFrom', 'totalIncapacityTo', 'partialIncapacityFrom', 'partialIncapacityTo', 'otherInsurerName', 'otherInsurerAddress', 'otherInsurerPolicyNumber'],
  ['agreeToDataPrivacy', 'declarationTrue', 'signature'],
];
const DATES = new Set(['periodOfCoverFrom', 'periodOfCoverTo', 'accidentDate', 'totalIncapacityFrom', 'totalIncapacityTo', 'partialIncapacityFrom', 'partialIncapacityTo']);
const TICKS = new Set(['agreeToDataPrivacy', 'declarationTrue']);
const ddmmyyyy = (day) => day.split('-').reverse().join('/');

const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

async function fillLegacy(page, form, answers) {
  await page.waitForSelector('#policyNumber', { timeout: 60000 });
  if (await page.locator('[data-field]').count()) throw new Error(`${LEGACY_URL} is showing the engine page: start it with VITE_FORM_ENGINE_FORMS= (set but empty)`);
  for (let step = 0; step < STEPS.length; step++) {
    for (const k of STEPS[step]) {
      const key = k === 'NAME' ? form.nameKey : k;
      if (key === 'witnesses') {
        for (let i = 0; i < answers.witnesses.length; i++) {
          await page.getByRole('button', { name: 'Add Witness' }).click();
          await page.fill(`[id="witnesses.${i}.name"]`, answers.witnesses[i].name);
          await page.fill(`[id="witnesses.${i}.address"]`, answers.witnesses[i].address);
        }
      } else if (key === 'isUsualDoctor') {
        await page.getByRole('combobox').click();
        await page.getByRole('option', { name: answers.isUsualDoctor === 'yes' ? 'Yes' : 'No' }).click();
      } else if (TICKS.has(key)) await page.click(`#${key}`);
      else if (DATES.has(key)) { await page.fill(`#${key}`, ddmmyyyy(answers[key])); await page.locator(`#${key}`).blur(); }
      else await page.fill(`#${key}`, answers[key]);
    }
    if (step < STEPS.length - 1) await page.getByRole('button', { name: 'Continue' }).click();
  }
  await page.getByRole('button', { name: 'Submit Claim' }).click();
  // The old page's summary window.
  await page.getByRole('dialog').getByRole('button', { name: 'Submit', exact: true }).click();
}

async function fillEngine(page, form, answers) {
  const control = (key) => page.locator(`[data-field="${key}"]`).locator('input, textarea, select').first();
  await control('policyNumber').waitFor({ timeout: 60000 });
  for (let step = 0; step < STEPS.length; step++) {
    for (const k of STEPS[step]) {
      const key = k === 'NAME' ? form.nameKey : k;
      if (key === 'witnesses') {
        const list = page.locator('[data-field="witnesses"]');
        for (let i = 0; i < answers.witnesses.length; i++) {
          await list.getByRole('button', { name: /^Add / }).click();
          await list.locator('[data-field="name"] input').nth(i).fill(answers.witnesses[i].name);
          await list.locator('[data-field="address"] textarea').nth(i).fill(answers.witnesses[i].address);
        }
      } else if (key === 'isUsualDoctor') await control(key).selectOption(answers.isUsualDoctor);
      else if (TICKS.has(key)) await control(key).check();
      else await control(key).fill(answers[key]);
    }
    await page.getByRole('button', { name: 'Continue' }).click();
  }
  await page.getByRole('heading', { name: 'Check your answers' }).waitFor();
  await page.getByRole('button', { name: 'Submit Claim' }).click();
}

/** Fills and submits one page; returns the stored document. */
async function submit(browser, kind, form, { guest, signInAs }) {
  const base = kind === 'legacy' ? LEGACY_URL : ENGINE_URL;
  const context = await browser.newContext({ timezoneId: 'Africa/Lagos', locale: 'en-NG' });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  try {
    if (signInAs) {
      await page.goto(`${base}/signin`);
      await page.waitForSelector('#email', { timeout: 60000 });
      await page.fill('#email', signInAs);
      await page.fill('#password', PASSWORD);
      await page.click('button[type=submit]');
      await page.waitForURL((u) => !/signin/.test(u.pathname), { timeout: 60000 });
      await page.waitForTimeout(1500);
    }
    await page.goto(`${base}${form.route}`);
    const answers = answersFor(form);
    const response = page.waitForResponse((r) => r.url().endsWith('/api/submit-form') && r.request().method() === 'POST', { timeout: 90000 });
    response.catch(() => {}); // a failed fill below must report its own error, not this one
    await (kind === 'legacy' ? fillLegacy : fillEngine)(page, form, answers);
    if (guest) {
      await page.fill('#guest-name', guest.name);
      await page.fill('#guest-email', guest.email);
      await page.locator('form:has(#guest-name) button[type=submit]').click();
    }
    const res = await response;
    const body = await res.json().catch(() => ({}));
    if (res.status() !== 201 && res.status() !== 200) throw new Error(`submit-form answered ${res.status()} ${JSON.stringify(body).slice(0, 200)}`);
    await page.getByText('Claim Submitted Successfully!').waitFor({ timeout: 30000 });
    const successText = `Your ${form.product} claim has been submitted and is being processed. You will receive a confirmation email shortly.`;
    const saidIt = await page.getByText(successText).count();
    const snap = await db.collection(form.collection).doc(body.documentId).get();
    return { doc: snap.data(), ref: snap.ref, ticketId: body.ticketId, successWindow: saidIt === 1, pageErrors };
  } finally {
    await context.close();
  }
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** Values that differ between any two submissions: compared by shape. */
const PER_SUBMISSION = {
  ticketId: (v) => /^[A-Z]{3}-\d{8}$/.test(v) && v.slice(0, 3),
  idempotencyKeyHash: (v) => /^[0-9a-f]{64}$/.test(v) && 'sha256',
  signatureDate: (v) => typeof v === 'string' && ISO_INSTANT.test(v) && 'ISO instant string',
  timestamp: (v) => v instanceof Timestamp && 'Timestamp',
  createdAt: (v) => v instanceof Timestamp && 'Timestamp',
  submittedAt: (v) => v instanceof Timestamp && 'Timestamp',
};
/** The staff workflow block is written by the server alone; its clock readings are per submission too. */
const CLAIM_TIMES = new Set(['at', 'notifiedAt', 'targetDate']);
const plain = (v, key) => {
  if (v instanceof Timestamp) return '<Timestamp>';
  if (typeof v === 'number' && CLAIM_TIMES.has(key)) return '<time>';
  if (Array.isArray(v)) return v.map((x) => plain(x));
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, plain(v[k], k)]));
  return v;
};

function compare(label, legacy, engine) {
  const a = legacy.doc, b = engine.doc;
  const keysA = Object.keys(a).sort(), keysB = Object.keys(b).sort();
  check(`${label}: the same ${keysA.length} fields are stored`, JSON.stringify(keysA) === JSON.stringify(keysB),
    `only old: [${keysA.filter((k) => !keysB.includes(k))}] only engine: [${keysB.filter((k) => !keysA.includes(k))}]`);
  const different = [];
  for (const key of keysA) {
    if (!(key in b)) continue;
    if (PER_SUBMISSION[key]) {
      const sa = PER_SUBMISSION[key](a[key]), sb = PER_SUBMISSION[key](b[key]);
      if (!sa || sa !== sb) different.push(`${key}: ${JSON.stringify(plain(a[key]))} vs ${JSON.stringify(plain(b[key]))}`);
    } else if (JSON.stringify(plain(a[key])) !== JSON.stringify(plain(b[key])) || typeof a[key] !== typeof b[key]) {
      different.push(`${key}: ${JSON.stringify(plain(a[key]))} vs ${JSON.stringify(plain(b[key]))}`);
    }
  }
  check(`${label}: every stored value has the same type and value`, different.length === 0, different.join(' | '));
  check(`${label}: both pages show the success window with the old words`, legacy.successWindow && engine.successWindow);
  check(`${label}: no page errors`, legacy.pageErrors.length + engine.pageErrors.length === 0, [...legacy.pageErrors, ...engine.pageErrors].join(' | '));
}

(async () => {
  const browser = await chromium.launch();
  const made = [];
  let uid = null;
  try {
    // Signed out: the customer gives a name and email in the "your details" window.
    for (const form of FORMS) {
      const guest = { name: 'Adaeze Okafor (TEST)', email: `p04.guest.${RUN}@example.com` };
      const legacy = await submit(browser, 'legacy', form, { guest });
      const engine = await submit(browser, 'engine', form, { guest });
      made.push(legacy.ref, engine.ref);
      compare(`${form.id} (signed out)`, legacy, engine);
      const d = engine.doc;
      check(`${form.id}: the record holds what was typed`,
        d.policyNumber === `NEM/SP/${RUN} (TEST)` && d[form.nameKey] === "Adaeze O'Kafor-Bello (TEST)" && d.isUsualDoctor === 'no'
        && d.accidentTime === '14:30' && d.witnesses.length === 2 && d.witnesses[1].address === '9 Aba Road,\nPort Harcourt'
        && d.agreeToDataPrivacy === true && d.declarationTrue === true && d.status === 'pending'
        && /^Thu Mar 05 2026 00:00:00 GMT\+0100/.test(d.accidentDate) && /^Thu Apr 30 2026 00:00:00 GMT\+0100/.test(d.partialIncapacityTo),
        `${d.ticketId} accidentDate=${d.accidentDate}`);
    }

    // Signed in: one form is enough, the path through the submit hook is shared.
    const email = `p04.customer.${RUN}@example.com`;
    uid = (await getAuth().createUser({ email, password: PASSWORD, emailVerified: true, displayName: 'Adaeze Okafor (TEST)' })).uid;
    const form = FORMS[1];
    const legacy = await submit(browser, 'legacy', form, { signInAs: email });
    const engine = await submit(browser, 'engine', form, { signInAs: email });
    made.push(legacy.ref, engine.ref);
    compare(`${form.id} (signed in)`, legacy, engine);
    check(`${form.id} (signed in): the record belongs to the account`, engine.doc.userUid === uid && engine.doc.submittedBy === email, `${engine.doc.userUid} ${engine.doc.submittedBy}`);
  } finally {
    await browser.close();
    await Promise.all(made.map((ref) => ref.delete().catch(() => {})));
    if (uid) await getAuth().deleteUser(uid).catch(() => {});
  }
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
