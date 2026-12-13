// The live path: the REAL backend, with MOCK_IDENTITY_PROVIDERS unset and VERIFICATION_MODE=datapro,
// talking to local fakes that speak Datapro's, VerifyData's, Document AI's and Gemini's real wire
// format (redesign/tools/fake-providers). Every production client function runs: request building,
// credential headers, TLS, parsing, retries, error mapping, encryption at rest and usage/cost rows.
// This, not MOCK_IDENTITY_PROVIDERS, is the proof that going live needs only valid keys.
//
// It starts, on this machine only:
//   - the fake providers (ports 4610-4614, or FAKE_PORT_BASE..+4)
//   - the backend under test on LIVE_PATH_PORT (default 3015) with dummy-but-well-formed keys
//   - a second backend on LIVE_PATH_WRONG_KEY_PORT (default 3016) whose keys the fakes reject
//   - Vite on LIVE_PATH_VITE_PORT (default 5187) pointed at the first backend, unless already up
// Nothing leaves the machine: provider URLs point at 127.0.0.1, email is suppressed by the env file.
//
// Run from the repo root, with the emulators running:
//   NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/live-path.cjs
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend'), ...(process.env.NODE_PATH || '').split(':').filter(Boolean)] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore, Timestamp } = req('firebase-admin/firestore');
const { getStorage } = req('firebase-admin/storage');
const { decryptData } = require(path.join(ROOT, 'apps/backend/server-utils/encryption.cjs'));
const fakeProviders = require(path.join(ROOT, 'redesign/tools/fake-providers/server.cjs'));

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}

const PORT = Number(process.env.LIVE_PATH_PORT || 3015);
const WRONG_PORT = Number(process.env.LIVE_PATH_WRONG_KEY_PORT || 3016);
const VITE_PORT = Number(process.env.LIVE_PATH_VITE_PORT || 5187);
const VITE = `http://localhost:${VITE_PORT}`;
const FAKE_BASE = Number(process.env.FAKE_PORT_BASE || 4610);
const LOGS = process.env.E2E_LOG_DIR || os.tmpdir();
const SHOTS = process.env.E2E_SCREENSHOT_DIR || null;
const PW = 'Live-Path-Pass-1!';

adminInit({ projectId: 'demo-nemforms', storageBucket: process.env.FIREBASE_STORAGE_BUCKET || 'demo-nemforms.appspot.com' });
const db = getFirestore();
const results = [];
const sections = {};
let section = 'setup';
const check = (name, ok, detail = '') => {
  results.push(ok);
  (sections[section] = sections[section] || []).push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? '  — ' + detail : ''}`);
};
const heading = (name) => { section = name; console.log(`\n== ${name}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function eventually(fn, ms = 8000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(250); }
  return last;
}

// ---------- numbers: unique per run, the last two digits choose the fake's scenario ----------
const tag = String(Date.now()).slice(-6);
let seq = 20;
const nin = (scenario = '42') => `7${tag}${String(seq++).padStart(2, '0')}${scenario}`;
const rc = (scenario = '42') => `RC8${tag}${String(seq++).padStart(2, '0')}${scenario}`;
const NIN_PREFIX = `7${tag.slice(0, 3)}`;
const RC_PREFIX = `RC8${tag[0]}`;

// ---------- processes ----------
const children = [];
function startBackend(port, extraEnv, name) {
  const log = fs.openSync(path.join(LOGS, `live-path-${name}-${port}.log`), 'w');
  const env = {
    ...process.env,
    ...fakes.env,
    PORT: String(port),
    VERIFICATION_MODE: 'datapro', // the production value (src/config/env.cjs)
    IDENTITY_PROVIDER_TIMEOUT_MS: '1500', // production: 30000; same code path, shorter wait
    IDENTITY_PROVIDER_RETRY_DELAY_MS: '50', // production: 1000
    DOCUMENT_AI_COST_PER_PAGE: '1.5',
    GUEST_HOURLY_LOOKUP_LIMIT: '1000',
    GUEST_PER_IDENTITY_HOURLY_LIMIT: '1000',
    USER_HOURLY_LOOKUP_LIMIT: '1000',
    FRONTEND_URL: VITE,
    APP_URL: VITE,
    SKIP_EMAIL_VERIFY: 'true',
    ...extraEnv,
  };
  delete env.MOCK_IDENTITY_PROVIDERS;
  delete env.TURNSTILE_SECRET_KEY;
  const child = spawn(process.execPath, ['apps/backend/server.js'], { cwd: ROOT, env, stdio: ['ignore', log, log] });
  children.push(child);
  return child;
}
async function waitFor(url, tries = 120) {
  for (let i = 0; i < tries; i++) {
    try { if ((await fetch(url)).ok) return true; } catch { /* not up yet */ }
    await sleep(500);
  }
  return false;
}
async function ensureVite() {
  if (await waitFor(VITE, 1)) return { started: false };
  const log = fs.openSync(path.join(LOGS, `live-path-vite-${VITE_PORT}.log`), 'w');
  const env = {
    ...process.env,
    VITE_USE_FIREBASE_EMULATORS: 'true', VITE_FIREBASE_API_KEY: 'fake-api-key', VITE_FIREBASE_AUTH_DOMAIN: 'demo-nemforms.firebaseapp.com',
    VITE_FIREBASE_PROJECT_ID: 'demo-nemforms', VITE_FIREBASE_STORAGE_BUCKET: 'demo-nemforms.appspot.com', VITE_FIREBASE_MESSAGING_SENDER_ID: '0',
    VITE_FIREBASE_APP_ID: '1:0:web:demo', VITE_API_BASE_URL: `http://localhost:${PORT}`, VITE_NODE_ENV: 'development', VITE_VERIFICATION_MODE: 'datapro',
  };
  delete env.VITE_FIREBASE_EMULATOR_HOST;
  const child = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(VITE_PORT), '--strictPort', '--configLoader', 'runner'], { cwd: ROOT, env, stdio: ['ignore', log, log] });
  children.push(child);
  return { started: await waitFor(VITE, 180) };
}

// ---------- users and API ----------
async function makeUser(role) {
  const email = `live.${role.replace(/\s/g, '')}.${tag}@example.com`;
  let user;
  try { user = await getAuth().getUserByEmail(email); } catch { user = await getAuth().createUser({ email, password: PW, emailVerified: true }); }
  await db.collection('userroles').doc(user.uid).set({ email, role, name: `Live ${role} (TEST)` });
  const { initializeApp } = req('firebase/app');
  const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
  const app = initializeApp({ apiKey: 'fake-api-key', projectId: 'demo-nemforms' }, `live-${role}-${tag}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099'}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, PW);
  return { uid: user.uid, email, token: await auth.currentUser.getIdToken() };
}
async function api(method, route, { token, body, port = PORT } = {}) {
  const headers = { 'Content-Type': 'application/json', Origin: VITE };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`http://localhost:${port}${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

// ---------- fixtures ----------
async function linkEntry(listId, type, data) {
  const token = crypto.randomBytes(24).toString('base64url');
  const ref = await db.collection('identity-entries').add({
    listId, token, status: 'link_sent', verificationType: type, email: `live.link.${tag}.${seq}@example.com`,
    displayName: type === 'NIN' ? 'Test Customer' : 'Test Company Ltd', policyNumber: `POL/LIVE/${tag}`,
    tokenExpiresAt: Timestamp.fromDate(new Date(Date.now() + 86400000)), verificationAttempts: 0,
    data, createdAt: Timestamp.now(),
  });
  return { token, ref };
}
const PERSON = { firstName: 'Test', lastName: 'Customer', dateOfBirth: '1990-01-01', gender: 'Male' };
const COMPANY = { companyName: 'Test Company Ltd', registrationDate: '2010-01-01' };

/** api-usage-logs rows written by this run (real-provider rows only), oldest first. */
async function usageRows(provider) {
  const snap = await db.collection('api-usage-logs').where('apiProvider', '==', provider).where('mock', '==', false).get();
  const prefix = provider === 'datapro' ? NIN_PREFIX : RC_PREFIX;
  return snap.docs.map((d) => d.data())
    .filter((r) => String(r.ninMasked || r.rcNumberMasked || '').startsWith(prefix))
    .sort((a, b) => (a.timestamp?.toMillis?.() || 0) - (b.timestamp?.toMillis?.() || 0));
}
/** Runs `action`, then returns the usage rows it added. */
async function withUsage(provider, action) {
  const before = (await usageRows(provider)).length;
  const result = await action();
  const rows = await eventually(async () => { const all = await usageRows(provider); return all.length > before ? all : null; }, 4000) || await usageRows(provider);
  await sleep(300);
  const all = await usageRows(provider);
  return { result, added: all.slice(before) };
}
const lookups = (provider) => fakes.calls(provider).filter((c) => c.path === (provider === 'datapro' ? '/verifynin/' : '/api/ValidateRcNumber/Initiate'));
const isEncrypted = (v) => v && typeof v === 'object' && typeof v.encrypted === 'string' && typeof v.iv === 'string';
const decrypts = (v, plain) => { try { return isEncrypted(v) && decryptData(v.encrypted, v.iv) === plain; } catch { return false; } };

function pdf(text, pages = 1) {
  // A small but well-formed PDF; the marker text tells the fake which document it is.
  const pageObjs = Array.from({ length: pages }, (_, i) => `${3 + i} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj`).join('\n');
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(' ');
  return Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [${kids}] /Count ${pages} >> endobj\n${pageObjs}\n% ${text}\ntrailer << /Root 1 0 R >>\n%%EOF\n`, 'latin1');
}

let fakes;
(async () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'live-path-'));
  fakes = await fakeProviders.start({
    dir: state,
    ports: { control: FAKE_BASE, datapro: FAKE_BASE + 1, verifydata: FAKE_BASE + 2, documentai: FAKE_BASE + 3, gemini: FAKE_BASE + 4 },
  });

  // A second service account with the same e-mail but a key Google never issued.
  const wrongSa = path.join(state, 'wrong-service-account.json');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  fs.writeFileSync(wrongSa, JSON.stringify({ ...fakes.serviceAccount, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));

  startBackend(PORT, {}, 'good-keys');
  startBackend(WRONG_PORT, { DATAPRO_SERVICE_ID: 'WRONG-SERVICEID-9999', VERIFYDATA_SECRET_KEY: 'sk_wrong_key_0000', GOOGLE_APPLICATION_CREDENTIALS: wrongSa }, 'wrong-keys');
  const [up, wrongUp, vite] = await Promise.all([waitFor(`http://localhost:${PORT}/health`), waitFor(`http://localhost:${WRONG_PORT}/health`), ensureVite()]);
  heading('setup');
  check(`backend under test is up on ${PORT}`, up);
  check(`wrong-key backend is up on ${WRONG_PORT}`, wrongUp);
  if (!up || !wrongUp) throw new Error(`backend did not start; see ${LOGS}/live-path-*.log`);
  const goodLog = fs.readFileSync(path.join(LOGS, `live-path-good-keys-${PORT}.log`), 'utf8');
  check('no mock provider is active (MOCK_IDENTITY_PROVIDERS unset)', !/MOCK IDENTITY PROVIDERS ACTIVE/.test(goodLog));
  check('verification mode is the production value "datapro"', /Verification mode: datapro/.test(goodLog));

  const broker = await makeUser('broker');
  const admin = await makeUser('admin');
  const compliance = await makeUser('compliance');
  const customer = await makeUser('default');

  // ================= customer verification link: NIN =================
  heading('customer link: NIN');
  const listId = (await db.collection('identity-lists').add({ name: `Live path ${tag} (TEST)`, createdBy: broker.uid, listType: 'individual', totalEntries: 0, createdAt: Timestamp.now() })).id;
  {
    const number = nin('42');
    const e = await linkEntry(listId, 'NIN', PERSON);
    fakes.reset();
    const { result: r, added } = await withUsage('datapro', () => api('POST', `/api/identity/verify/${e.token}`, { body: { identityNumber: number } }));
    const doc = (await e.ref.get()).data();
    check('a matching NIN is confirmed', r.body.success === true && r.body.verified === true, JSON.stringify(r.body));
    check('the entry is verified and the NIN stored encrypted (AES-GCM, decrypts to the number)', doc.status === 'verified' && decrypts(doc.nin, number) && !JSON.stringify(doc).includes(number), JSON.stringify(doc.nin));
    check('no registry values are stored on the entry', !/CUSTOMER|01-Jan-1990|08012345678|Ikeja/.test(JSON.stringify(doc.verificationDetails || {})));
    check('the fake received exactly one GET /verifynin/ with the SERVICEID header', lookups('datapro').length === 1 && lookups('datapro')[0].status === 200);
    const row = added[0] || {};
    check('one usage row, billed ₦100, attributed to the list owner', added.length === 1 && row.cost === 100 && row.billable === true && row.success === true && row.mock === false && row.userId === broker.uid && row.entryId === e.ref.id, JSON.stringify(added));
    const audit = await db.collection('verification-audit-logs').where('eventType', '==', 'api_call').where('metadata.entryId', '==', e.ref.id).get();
    const auditText = JSON.stringify(audit.docs.map((d) => d.data()));
    check('the audit log records the call without the NIN or the registry record', audit.size === 1 && !auditText.includes(number) && !/"TEST"|CUSTOMER|01-Jan-1990/.test(auditText), auditText.slice(0, 300));
  }
  {
    const e = await linkEntry(listId, 'NIN', { ...PERSON, dateOfBirth: '1985-02-02' });
    const { result: r, added } = await withUsage('datapro', () => api('POST', `/api/identity/verify/${e.token}`, { body: { identityNumber: nin('42') } }));
    check('details that differ from the register: refused, a try used, the call still billed', r.body.success === false && r.body.attemptsRemaining === 2 && added.length === 1 && added[0].cost === 100 && added[0].errorCode === 'FIELD_MISMATCH', JSON.stringify(r.body) + JSON.stringify(added));
    check('the mismatch message does not name the field', !/date of birth/i.test(r.body.error || ''), r.body.error);
  }
  const failureCases = [
    ['01', 'not found', /couldn't find this NIN/i, 2, 'NIN_NOT_FOUND', 1],
    ['03', 'insufficient balance', /couldn't reach the official register.*not been counted/i, 3, 'INSUFFICIENT_BALANCE', 1],
    ['04', '5xx on every try', /couldn't reach the official register.*not been counted/i, 3, 'SERVER_ERROR', 3],
    ['05', 'no answer (timeout)', /couldn't reach the official register.*not been counted/i, 3, 'NETWORK_ERROR', 3],
    ['10', 'unreadable answer', /couldn't reach the official register.*not been counted/i, 3, 'PARSE_ERROR', 1],
  ];
  for (const [scenario, label, message, left, code, tries] of failureCases) {
    const e = await linkEntry(listId, 'NIN', PERSON);
    fakes.reset();
    const { result: r, added } = await withUsage('datapro', () => api('POST', `/api/identity/verify/${e.token}`, { body: { identityNumber: nin(scenario) } }));
    const doc = (await e.ref.get()).data();
    check(`${label}: customer sees "${String(message).slice(1, 40)}…", ${left} tries left`, r.body.success === false && message.test(r.body.error || '') && r.body.attemptsRemaining === left, JSON.stringify(r.body));
    check(`${label}: one usage row, ₦0, errorCode ${code}; ${tries} provider call(s)`, added.length === 1 && added[0].cost === 0 && added[0].errorCode === code && lookups('datapro').length === tries, JSON.stringify(added) + ' calls ' + lookups('datapro').length);
    if (code === 'INSUFFICIENT_BALANCE') check('insufficient balance: staff see the reason on the entry', /balance/i.test(doc.lastAttemptError || ''), doc.lastAttemptError);
  }
  {
    const e = await linkEntry(listId, 'NIN', PERSON);
    fakes.reset();
    const { result: r, added } = await withUsage('datapro', () => api('POST', `/api/identity/verify/${e.token}`, { body: { identityNumber: nin('11') } }));
    check('a 502 then success is retried once and billed once', r.body.success === true && lookups('datapro').length === 2 && added.length === 1 && added[0].cost === 100, JSON.stringify(added));
  }

  // ================= customer verification link: CAC / RC and document upload =================
  heading('customer link: CAC and documents');
  const corpList = (await db.collection('identity-lists').add({ name: `Live path corporate ${tag} (TEST)`, createdBy: broker.uid, listType: 'corporate', totalEntries: 0, createdAt: Timestamp.now() })).id;
  {
    const number = rc('42');
    const e = await linkEntry(corpList, 'CAC', COMPANY);
    const file = pdf('certificate FAKE_DOCAI:cac');
    const form = new FormData();
    form.append('file', new Blob([file], { type: 'application/pdf' }), 'certificate.pdf');
    form.append('documentType', 'certificate_of_incorporation');
    const up1 = await (await fetch(`http://localhost:${PORT}/api/identity/verify/${e.token}/upload-document`, { method: 'POST', headers: { Origin: VITE }, body: form })).json();
    check('a CAC document uploads on the customer link', up1.success === true && !!up1.documentId, JSON.stringify(up1));
    const meta = (await db.collection('cac-document-metadata').doc(up1.documentId || 'x').get()).data() || {};
    let stored = Buffer.alloc(0);
    try { [stored] = await getStorage().bucket().file(meta.storagePath).download(); } catch (err) { console.log('    storage read:', err.message); }
    const roundTrip = (() => { try { return Buffer.from(decryptData(stored.toString('base64'), meta.encryptionIV), 'base64').equals(file); } catch { return false; } })();
    check('the stored file is encrypted at rest (not the PDF bytes) and decrypts back to the upload', stored.length > 0 && !stored.includes(Buffer.from('%PDF')) && roundTrip);
    fakes.reset();
    const { result: r, added } = await withUsage('verifydata', () => api('POST', `/api/identity/verify/${e.token}`, { body: { identityNumber: number } }));
    const doc = (await e.ref.get()).data();
    check('a matching RC number is confirmed', r.body.success === true, JSON.stringify(r.body));
    check('the RC number is stored encrypted', doc.status === 'verified' && decrypts(doc.cac, number) && !JSON.stringify(doc).includes(number));
    const call = lookups('verifydata')[0] || {};
    check('the fake received exactly one POST /api/ValidateRcNumber/Initiate with the secretKey in the body', lookups('verifydata').length === 1 && call.status === 200);
    check('one usage row, ₦100, list owner', added.length === 1 && added[0].cost === 100 && added[0].userId === broker.uid, JSON.stringify(added));
  }
  for (const [scenario, label, message, code] of [
    ['01', 'RC not found', /couldn't find this RC number/i, 'CAC_NOT_FOUND'],
    ['03', 'insufficient balance (IB)', /not been counted/i, 'INSUFFICIENT_BALANCE'],
    ['04', '500 on every try', /not been counted/i, 'SERVER_ERROR'],
    ['08', 'no active service (EE)', /not been counted/i, 'NO_ACTIVE_SERVICE'],
  ]) {
    const e = await linkEntry(corpList, 'CAC', COMPANY);
    const { result: r, added } = await withUsage('verifydata', () => api('POST', `/api/identity/verify/${e.token}`, { body: { identityNumber: rc(scenario) } }));
    check(`${label}: customer message and one ₦0 usage row with ${code}`, r.body.success === false && message.test(r.body.error || '') && added.length === 1 && added[0].cost === 0 && added[0].errorCode === code, JSON.stringify(r.body) + JSON.stringify(added));
  }

  // ================= autofill =================
  heading('autofill: guest and signed-in');
  {
    const number = nin('42');
    fakes.reset();
    const { result: g, added } = await withUsage('datapro', () => api('POST', '/api/autofill/verify-nin', { body: { nin: number, match: { firstName: 'Test', lastName: 'Customer', dateOfBirth: '1990-01-01', gender: 'male' } } }));
    check('guest NIN autofill: a match verdict, no registry data returned', g.status === 200 && g.body.status === true && g.body.match?.matches === true && g.body.data === undefined, JSON.stringify(g.body));
    check('guest NIN autofill: one provider call and one ₦100 usage row', lookups('datapro').length === 1 && added.length === 1 && added[0].cost === 100, JSON.stringify(added));
    const cache = await db.collection('verified-identities').where('identityType', '==', 'NIN').where('source', '==', 'auto-fill').get();
    const mine = cache.docs.map((d) => d.data()).find((d) => { try { return decryptData(d.encryptedIdentityNumber, d.encryptedIV) === number; } catch { return false; } });
    check('the registry answer is cached with the NIN encrypted and only the kept fields', !!mine && !JSON.stringify(mine).includes(number) && mine.verificationData.phoneNumber === undefined && mine.verificationData.firstName === 'TEST');
    const { result: again, added: added2 } = await withUsage('datapro', () => api('POST', '/api/autofill/verify-nin', { token: customer.token, body: { nin: number, match: { firstName: 'Test', lastName: 'Customer', dateOfBirth: '1990-01-01', gender: 'male' } } }));
    check('signed-in customer, same NIN: served from the cache, no provider call, ₦0 cache row', again.body.status === true && again.body.match?.matches === true && lookups('datapro').length === 1 && added2.length === 1 && added2[0].source === 'cache' && added2[0].cost === 0, JSON.stringify(added2));
    const wrong = await api('POST', '/api/autofill/verify-nin', { body: { nin: number, match: { firstName: 'Someone', lastName: 'Else', dateOfBirth: '1990-01-01', gender: 'male' } } });
    check('guest with different details: "does not match", still no data', wrong.body.match?.matches === false && wrong.body.data === undefined, JSON.stringify(wrong.body));
    const staff = await api('POST', '/api/autofill/verify-nin', { token: broker.token, body: { nin: nin('42') } });
    check('signed-in broker: the record fills the form in the real formats (upper-case names, "Male", DD-Mon-YYYY)', staff.body.status === true && staff.body.data?.firstName === 'TEST' && staff.body.data?.lastName === 'CUSTOMER' && staff.body.data?.gender === 'Male' && staff.body.data?.dateOfBirth === '01-Jan-1990' && staff.body.data?.phoneNumber === undefined, JSON.stringify(staff.body));
    const outage = await api('POST', '/api/autofill/verify-nin', { body: { nin: nin('03'), match: { firstName: 'Test', lastName: 'Customer' } } });
    check('autofill on an account problem: 503 and "service unavailable" (not "check your NIN")', outage.status === 503 && /unavailable/i.test(outage.body.message || ''), `${outage.status} ${JSON.stringify(outage.body)}`);
    const notFound = await api('POST', '/api/autofill/verify-nin', { body: { nin: nin('01'), match: { firstName: 'Test', lastName: 'Customer' } } });
    check('autofill, NIN not on the register: 422 and "not found"', notFound.status === 422 && /not found/i.test(notFound.body.message || ''), `${notFound.status} ${JSON.stringify(notFound.body)}`);
  }
  {
    fakes.reset();
    const number = rc('42');
    const { result: g, added } = await withUsage('verifydata', () => api('POST', '/api/autofill/verify-cac', { body: { rc_number: number, match: { companyName: 'Test Company Ltd', registrationNumber: number, registrationDate: '2010-01-01' } } }));
    check('guest CAC autofill: match verdict, no data, one ₦100 row', g.body.status === true && g.body.match?.matches === true && g.body.data === undefined && added.length === 1 && added[0].cost === 100, JSON.stringify(g.body) + JSON.stringify(added));
    const staff = await api('POST', '/api/autofill/verify-cac', { token: admin.token, body: { rc_number: rc('42') } });
    check('signed-in admin CAC autofill: company record in the real formats', staff.body.status === true && staff.body.data?.name === 'TEST COMPANY LTD' && staff.body.data?.registrationDate === '2010-01-01' && staff.body.data?.companyStatus === 'Verified', JSON.stringify(staff.body));
  }

  // ================= broker/admin identity lists =================
  heading('identity lists: bulk verify');
  {
    const good = nin('42');
    const mismatch = nin('42');
    const down = nin('04');
    const created = await api('POST', '/api/identity/lists', {
      token: broker.token,
      body: {
        name: `Live path bulk ${tag} (TEST)`, listType: 'individual', uploadMode: 'template', fileType: 'csv', originalFileName: 'live.csv',
        columns: ['First Name', 'Last Name', 'Email', 'Date of Birth', 'Gender', 'NIN'], emailColumn: 'Email', nameColumns: { firstName: 'First Name', lastName: 'Last Name' },
        entries: [
          { 'First Name': 'Test', 'Last Name': 'Customer', Email: `bulk.a.${tag}@example.com`, 'Date of Birth': '01/01/1990', Gender: 'Male', NIN: good },
          { 'First Name': 'Other', 'Last Name': 'Person', Email: `bulk.b.${tag}@example.com`, 'Date of Birth': '02/02/1985', Gender: 'Female', NIN: mismatch },
          { 'First Name': 'Test', 'Last Name': 'Customer', Email: `bulk.c.${tag}@example.com`, 'Date of Birth': '01/01/1990', Gender: 'Male', NIN: down },
        ],
      },
    });
    const bulkList = created.body.listId || created.body.id;
    check('broker uploads a list; NINs are encrypted on upload', created.status === 201 || created.status === 200, `${created.status} ${JSON.stringify(created.body).slice(0, 200)}`);
    const entries = (await db.collection('identity-entries').where('listId', '==', bulkList || 'x').get()).docs;
    check('no plain NIN on the uploaded entries', entries.length === 3 && entries.every((d) => !JSON.stringify(d.data()).includes(good) && !JSON.stringify(d.data()).includes(down)));
    fakes.reset();
    const before = (await usageRows('datapro')).length;
    const started = await api('POST', `/api/identity/lists/${bulkList}/bulk-verify`, { token: broker.token, body: {} });
    check('bulk verify starts', started.status === 202 && !!started.body.jobId, `${started.status} ${JSON.stringify(started.body)}`);
    const job = await eventually(async () => { const s = await api('GET', `/api/identity/bulk-verify/${started.body.jobId}/status`, { token: broker.token }); return s.body.completed ? s.body : null; }, 30000);
    check('bulk verify completes', !!job && job.status === 'completed', JSON.stringify(job));
    const byNin = {};
    for (const d of (await db.collection('identity-entries').where('listId', '==', bulkList).get()).docs) {
      const data = d.data();
      for (const n of [good, mismatch, down]) if (decrypts(data.nin, n)) byNin[n] = { id: d.id, ...data };
    }
    check('the matching entry is verified, NIN still encrypted', byNin[good]?.status === 'verified', byNin[good]?.status);
    check('the mismatching entry is verification_failed', byNin[mismatch]?.status === 'verification_failed', byNin[mismatch]?.status);
    check('the provider outage does NOT mark its entry failed; staff see why', byNin[down] && byNin[down].status !== 'verification_failed' && /SERVER_ERROR/.test(byNin[down].lastAttemptError || ''), `${byNin[down]?.status} ${byNin[down]?.lastAttemptError}`);
    await sleep(500);
    const added = (await usageRows('datapro')).slice(before).filter((r) => r.listId === bulkList);
    check('one usage row per lookup, attributed to the broker: ₦100 + ₦100 (mismatch billed) + ₦0', added.length === 3 && added.every((r) => r.userId === broker.uid) && added.map((r) => r.cost).sort().join(',') === '0,100,100', JSON.stringify(added.map((r) => [r.cost, r.errorCode])));
    const list = await api('GET', `/api/identity/lists/${bulkList}/entries?limit=50`, { token: admin.token });
    const shown = (list.body.entries || []).find((x) => x.id === byNin[down]?.id) || {};
    check('the staff list returns masked numbers and the last error for the details dialog', /SERVER_ERROR/.test(shown.lastAttemptError || '') && (list.body.entries || []).every((x) => !String(x.nin || '').includes(good)), JSON.stringify(shown).slice(0, 300));
  }

  // ================= Document AI =================
  heading('Document AI OCR');
  {
    const process = async (content, documentType, port = PORT) => api('POST', '/api/document-ai/process', { port, body: { document: { content: content.toString('base64'), mimeType: 'application/pdf' }, documentType } });
    const before = (await db.collection('document-ai-usage').get()).size;
    fakes.reset();
    const cac = await process(pdf('FAKE_DOCAI:cac', 2), 'cac');
    check('a CAC certificate is read over gRPC: company, RC number, date', cac.status === 200 && cac.body.extractedData?.companyName === 'TEST COMPANY LTD' && cac.body.extractedData?.rcNumber === 'RC1234567' && cac.body.extractedData?.registrationDate === '01/01/2010', JSON.stringify(cac.body));
    check('the fake checked the signed Google credentials and the processor name', fakes.calls('documentai').some((c) => /ok cac 2p/.test(c.note || '')));
    const ind = await process(pdf('FAKE_DOCAI:individual'), 'individual');
    check('a NIN slip is read: names, date of birth, an empty middle name stays empty', ind.body.extractedData?.firstName === 'TEST' && ind.body.extractedData?.lastName === 'CUSTOMER' && ind.body.extractedData?.middleName === '' && ind.body.extractedData?.dateOfBirth === '01/01/1990', JSON.stringify(ind.body));
    const corrupt = await process(pdf('FAKE_DOCAI:corrupt'), 'cac');
    check('a file Google cannot read: 400 "We could not read this document"', corrupt.status === 400 && /could not read this document/i.test(corrupt.body.message || ''), `${corrupt.status} ${JSON.stringify(corrupt.body)}`);
    const quota = await process(pdf('FAKE_DOCAI:quota'), 'cac');
    check('Google quota exhausted: 429 "temporarily busy"', quota.status === 429 && /busy/i.test(quota.body.message || ''), `${quota.status} ${JSON.stringify(quota.body)}`);
    const t0 = Date.now();
    const quick = await process(pdf('FAKE_DOCAI:quota'), 'cac');
    check('the quota answer comes at once, not after the library\'s 10-minute retry loop', quick.status === 429 && Date.now() - t0 < 5000, `${Date.now() - t0}ms`);
    const unavailable = await process(pdf('FAKE_DOCAI:unavailable'), 'cac');
    check('Google unavailable: one retry, then 503 "temporarily unavailable" (not "upload a clear PDF")', unavailable.status === 503 && /temporarily unavailable/i.test(unavailable.body.message || ''), `${unavailable.status} ${JSON.stringify(unavailable.body)}`);
    await sleep(500);
    const rows = (await db.collection('document-ai-usage').get()).docs.map((d) => d.data()).sort((a, b) => (a.timestamp?.toMillis?.() || 0) - (b.timestamp?.toMillis?.() || 0));
    const mine = rows.slice(-6);
    check('one usage row per request; the 2-page certificate costs 2 x ₦1.5; failures cost nothing', rows.length - before === 6 && mine[0].pages === 2 && mine[0].cost === 3 && mine[0].success === true && mine.slice(2).every((r) => r.success === false && r.cost === 0), JSON.stringify(mine));
  }

  // ================= health monitor =================
  heading('health monitor');
  {
    await api('POST', '/api/autofill/verify-nin', { token: broker.token, body: { nin: nin('42') } });
    await api('POST', '/api/autofill/verify-cac', { token: broker.token, body: { rc_number: rc('42') } });
    const h = await api('POST', '/api/health/check', { token: admin.token });
    check('both providers reachable and the last lookups went through: "up"', h.status === 200 && h.body.status === 'up' && h.body.services?.datapro?.status === 'up' && h.body.services?.verifydata?.status === 'up', JSON.stringify(h.body));
    const probe = fakes.calls('datapro').filter((c) => c.path === '/');
    check('the health check never makes a paid lookup (only a credential-free GET /)', probe.length >= 1 && probe.every((c) => c.note === 'wrong path'));
    const s = await api('GET', '/api/health/status', { token: admin.token });
    check('/api/health/status gives the dashboard one status and message', typeof s.body.status === 'string' && typeof s.body.message === 'string', JSON.stringify(s.body).slice(0, 200));
  }

  // ================= wrong keys =================
  heading('wrong keys');
  {
    const e = await linkEntry(listId, 'NIN', PERSON);
    fakes.reset();
    const { result: r, added } = await withUsage('datapro', () => api('POST', `/api/identity/verify/${e.token}`, { port: WRONG_PORT, body: { identityNumber: nin('42') } }));
    const doc = (await e.ref.get()).data();
    check('customer: a calm "try again later", the try not counted', r.status === 200 && /not been counted/i.test(r.body.error || '') && r.body.attemptsRemaining === 3, JSON.stringify(r.body));
    check('staff: the entry says "Provider rejected credentials"', /Provider rejected credentials/.test(doc.lastAttemptError || ''), doc.lastAttemptError);
    check('the fake answered 401 to the wrong SERVICEID, once (not retried)', lookups('datapro').length === 1 && lookups('datapro')[0].status === 401);
    check('usage row: ₦0, CREDENTIALS_REJECTED', added.length === 1 && added[0].cost === 0 && added[0].errorCode === 'CREDENTIALS_REJECTED', JSON.stringify(added));
    const auto = await api('POST', '/api/autofill/verify-cac', { port: WRONG_PORT, token: broker.token, body: { rc_number: rc('42') } });
    check('VerifyData wrong secret key: autofill 503 "service unavailable"', auto.status === 503 && /unavailable/i.test(auto.body.message || ''), `${auto.status} ${JSON.stringify(auto.body)}`);
    const docai = await api('POST', '/api/document-ai/process', { port: WRONG_PORT, body: { document: { content: pdf('FAKE_DOCAI:cac').toString('base64'), mimeType: 'application/pdf' }, documentType: 'cac' } });
    check('Document AI with a key Google never issued: 503 "temporarily unavailable" (gRPC 16)', docai.status === 503 && docai.body.code === '16' && /temporarily unavailable/i.test(docai.body.message || ''), `${docai.status} ${JSON.stringify(docai.body)}`);
    const health = await api('POST', '/api/health/check', { port: WRONG_PORT, token: admin.token });
    check('health check: "down", "rejected our credentials" for both providers', health.body.status === 'down' && /Datapro \(NIN\) rejected our credentials/.test(health.body.message || '') && /VerifyData \(CAC\) rejected our credentials/.test(health.body.message || ''), JSON.stringify(health.body));
    check('the backend is still serving after all of that (no crash)', (await fetch(`http://localhost:${WRONG_PORT}/health`)).ok && (await fetch(`http://localhost:${PORT}/health`)).ok);
  }

  // ================= browser: the customer pages =================
  heading('browser');
  let chromium = null;
  try { ({ chromium } = req('playwright')); } catch { console.log('    playwright not found: put NODE_PATH=$(npm root -g) in front of the command'); }
  check(`Vite is up at ${VITE}`, await waitFor(VITE, 2));
  if (chromium) {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    try {
      const a = await linkEntry(listId, 'NIN', PERSON);
      await page.goto(`${VITE}/verify/${a.token}`);
      await page.getByLabel(/Your NIN/).fill(nin('42'));
      await page.getByRole('button', { name: 'Confirm my NIN' }).click();
      await page.getByText('Thank you. Your details are confirmed.').waitFor({ timeout: 20000 });
      check('NIN link in the browser: confirmed', true);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'live-nin-confirmed.png'), fullPage: true });

      const b = await linkEntry(listId, 'NIN', PERSON);
      await page.goto(`${VITE}/verify/${b.token}`);
      await page.getByLabel(/Your NIN/).fill(nin('04'));
      await page.getByRole('button', { name: 'Confirm my NIN' }).click();
      const alert = page.getByRole('alert');
      await alert.waitFor({ timeout: 20000 });
      const text = await alert.innerText();
      check('NIN link in the browser, provider down: the not-counted message and 3 tries', /couldn't reach the official register/i.test(text) && /3/.test(text), text);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'live-nin-provider-down.png'), fullPage: true });

      const c = await linkEntry(corpList, 'CAC', COMPANY);
      await page.goto(`${VITE}/verify/${c.token}`);
      await page.getByLabel(/RC number/).fill(rc('42'));
      const files = page.locator('input[type="file"]');
      const count = await files.count();
      for (let i = 0; i < count; i++) {
        await files.nth(i).setInputFiles({ name: `document-${i + 1}.pdf`, mimeType: 'application/pdf', buffer: pdf(`FAKE_DOCAI:cac ${i}`) });
      }
      await page.getByRole('button', { name: 'Confirm company details' }).click();
      await page.getByText('Thank you. Your details are confirmed.').waitFor({ timeout: 30000 });
      const cDoc = (await c.ref.get()).data();
      check(`CAC link in the browser: ${count} documents uploaded encrypted, RC confirmed`, cDoc.status === 'verified' && Object.keys(cDoc.cacDocuments || {}).length === count && count === 3);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'live-cac-confirmed.png'), fullPage: true });
      check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
    } catch (err) {
      check('browser flow', false, err.message);
    } finally {
      await browser.close();
    }
  }

  // ================= summary =================
  console.log('\nPer path:');
  for (const [name, list] of Object.entries(sections)) {
    const failedHere = list.filter((x) => !x).length;
    console.log(`  ${failedHere ? 'FAIL' : 'PASS'}  ${name} (${list.length - failedHere}/${list.length})`);
  }
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed. Logs: ${LOGS}/live-path-*.log`);
  return failed;
})()
  .then(async (failed) => { await shutdown(); process.exit(failed ? 1 : 0); })
  .catch(async (e) => { console.error(e); await shutdown(); process.exit(2); });

async function shutdown() {
  for (const c of children) { try { c.kill('SIGTERM'); } catch { /* gone */ } }
  if (fakes) await fakes.close().catch(() => {});
}
