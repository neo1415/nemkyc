// Two-step sign-in for staff by emailed code, end to end, in a real browser.
//
// Starts its own backend on PORT_UNDER_TEST (default 3030) with STAFF_EMAIL_2FA=on and its mail
// going to an SMTP sink inside this script (nothing can leave the machine; the allow-list is this
// run's own @example.com addresses). Needs Vite at VITE_URL (default http://localhost:5190) built
// with VITE_API_BASE_URL pointing at that backend, and the emulators from the env file.
//
// Checks: a staff sign-in lands on the code screen and the code email arrives (shared layout,
// plain-text part, subject); staff APIs answer 403 SECOND_STEP_REQUIRED meanwhile; a wrong code
// is refused with a plain message; the right code opens the app; "Remember this device" skips
// the code at the next sign-in on the same browser; a customer never sees it; the staff member
// can switch it off and on in Settings (recorded in the audit log); with STAFF_EMAIL_2FA=off staff
// sign in with their password only. Screenshots (code screen desktop and phone, the email, the
// settings section) go to <shots-dir>.
//
// Run from the repo root:
//   NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/staff-email-2fa.cjs <shots-dir>
const path = require('path');
const net = require('net');
const fs = require('fs');
const { spawn } = require('child_process');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore } = req('firebase-admin/firestore');
const { chromium, devices } = require('playwright');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}

const PORT = Number(process.env.PORT_UNDER_TEST || 3030);
const API = `http://localhost:${PORT}`;
const VITE = process.env.VITE_URL || 'http://localhost:5190';
const SHOTS = path.resolve(process.argv[2] || path.join(require('os').tmpdir(), 'staff-email-2fa'));
const LOGS = process.env.E2E_LOG_DIR || require('os').tmpdir();
const PW = 'Staff-Code-Pass-1!';
fs.mkdirSync(SHOTS, { recursive: true });
adminInit({ projectId: process.env.GCLOUD_PROJECT || 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- a minimal SMTP sink: accepts everything, relays nothing -------------------------------
// The backend requires STARTTLS, so the sink upgrades with a throwaway self-signed certificate
// that only the child backend trusts (NODE_EXTRA_CA_CERTS).
const inbox = [];
const tls = require('tls');
const { execFileSync } = require('child_process');
function makeCert() {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'smtp-sink-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')], { stdio: 'ignore' });
  return { dir, certPath: path.join(dir, 'cert.pem'), key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) };
}
function startSink(cert) {
  function session(stream, greet) {
    let data = null;
    let envelope = { to: [] };
    let buffer = '';
    if (greet) stream.write('220 sink ESMTP\r\n');
    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        if (data !== null) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end === -1) return;
          data += buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inbox.push({ ...envelope, raw: data });
          data = null;
          envelope = { to: [] };
          stream.write('250 queued\r\n');
          continue;
        }
        const nl = buffer.indexOf('\r\n');
        if (nl === -1) return;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        const verb = line.split(' ')[0].toUpperCase();
        if (verb === 'EHLO') stream.write(`250-sink\r\n${greet ? '250-STARTTLS\r\n' : ''}250-AUTH PLAIN\r\n250 8BITMIME\r\n`);
        else if (verb === 'STARTTLS') {
          stream.removeListener('data', onData);
          stream.write('220 ready\r\n', () => {
            const secure = new tls.TLSSocket(stream, { isServer: true, key: cert.key, cert: cert.cert });
            secure.on('error', () => {});
            session(secure, false);
          });
          return;
        } else if (verb === 'HELO') stream.write('250 sink\r\n');
        else if (verb === 'AUTH') stream.write('235 ok\r\n');
        else if (verb === 'MAIL') stream.write('250 ok\r\n');
        else if (verb === 'RCPT') { envelope.to.push(line.replace(/^RCPT TO:\s*/i, '').replace(/[<>]/g, '').split(' ')[0]); stream.write('250 ok\r\n'); }
        else if (verb === 'DATA') { data = ''; stream.write('354 go\r\n'); }
        else if (verb === 'QUIT') { stream.end('221 bye\r\n'); return; }
        else stream.write('250 ok\r\n');
      }
    };
    stream.on('data', onData);
    stream.on('error', () => {});
  }
  const server = net.createServer((socket) => session(socket, true));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** Decodes a captured message just enough to compare its parts. */
function parse(raw) {
  const unfold = raw.replace(/\r\n[ \t]+/g, ' ');
  const header = (name) => {
    const m = unfold.match(new RegExp(`^${name}:\\s*(.*)$`, 'im'));
    return m ? m[1].trim() : '';
  };
  const decodeWord = (s) => s.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, enc, text) => (enc.toLowerCase() === 'b'
    ? Buffer.from(text, 'base64').toString('utf8')
    : text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (__, h) => String.fromCharCode(parseInt(h, 16)))));
  const parts = {};
  for (const type of ['text/plain', 'text/html']) {
    const at = raw.search(new RegExp(`Content-Type: ${type}`, 'i'));
    if (at === -1) continue;
    const rest = raw.slice(at);
    const bodyAt = rest.indexOf('\r\n\r\n');
    const encoding = (rest.slice(0, bodyAt).match(/Content-Transfer-Encoding:\s*(\S+)/i) || [])[1] || '7bit';
    const boundary = (raw.match(/boundary="?([^";\r\n]+)"?/i) || [])[1];
    let body = rest.slice(bodyAt + 4);
    if (boundary) body = body.split(`\r\n--${boundary}`)[0];
    if (/quoted-printable/i.test(encoding)) {
      body = Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
    } else if (/base64/i.test(encoding)) body = Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
    parts[type] = body;
  }
  return { subject: decodeWord(header('Subject')), html: parts['text/html'] || '', text: parts['text/plain'] || '' };
}


async function waitFor(predicate, ms = 10000) {
  for (let waited = 0; waited < ms; waited += 200) {
    const hit = inbox.find(predicate);
    if (hit) return hit;
    await sleep(200);
  }
  return null;
}

const codeIn = (mail) => (parse(mail.raw).text.match(/Sign-in code: (\d{6})/) || [])[1];

async function makeUser(email, role, name) {
  const user = await getAuth().createUser({ email, password: PW, displayName: name });
  await db.collection('userroles').doc(user.uid).set({ email, role, name, dateCreated: new Date(), ...(role === 'claims' ? { claimAccessAll: true } : {}) });
  await db.collection('users').doc(user.uid).set({ email, name, role, mustChangePassword: false });
  return user.uid;
}

function startBackend(extraEnv, logName) {
  const log = fs.openSync(path.join(LOGS, logName), 'a');
  const child = spawn(process.execPath, ['apps/backend/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), ...extraEnv },
    stdio: ['ignore', log, log],
  });
  return child;
}
async function waitUp() {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${API}/health`)).ok) return true; } catch { /* not yet */ }
    await sleep(500);
  }
  return false;
}
const stop = (child) => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill('SIGTERM'); });

async function signIn(page, email) {
  await page.goto(`${VITE}/auth/signin`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PW);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
/** Waits until the page shows the code screen or leaves the sign-in page. */
async function settle(page) {
  const heading = page.getByRole('heading', { name: 'Check your email' });
  for (let i = 0; i < 60; i++) {
    if (await heading.isVisible().catch(() => false)) return 'code';
    const url = new URL(page.url());
    if (!url.pathname.startsWith('/auth')) return url.pathname;
    await sleep(250);
  }
  return 'stuck';
}
/** A staff API call from the page itself (its cookies and its current Firebase token). */
const pageApi = (page, route) => page.evaluate(async ([api, r]) => {
  const res = await fetch(api + r, { credentials: 'include' });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}, [API, route]);

(async () => {
  const tag = String(Date.now()).slice(-8);
  const address = (who) => `staff2fa.${who}.${tag}@example.com`;
  const staff = address('claims');
  const phoneStaff = address('phone');
  const killStaff = address('kill');
  const customer = address('customer');

  const cert = makeCert();
  const sink = await startSink(cert);
  const mailEnv = {
    EMAIL_HOST: '127.0.0.1',
    EMAIL_PORT: String(sink.address().port),
    EMAIL_SECURE: 'false',
    EMAIL_SUPPRESS_PATTERN: '',
    EMAIL_ALLOWLIST: [staff, phoneStaff, killStaff, customer].join(','),
    SKIP_EMAIL_VERIFY: 'true',
    NODE_EXTRA_CA_CERTS: cert.certPath,
    RESEND_API_KEY: '',
  };
  let child = startBackend({ ...mailEnv, STAFF_EMAIL_2FA: 'on' }, `staff-email-2fa-${PORT}.log`);
  const browser = await chromium.launch();
  try {
    if (!(await waitUp())) throw new Error(`backend on ${PORT} did not start; see ${LOGS}/staff-email-2fa-${PORT}.log`);
    const staffUid = await makeUser(staff, 'claims', 'Jane Okafor');
    await makeUser(phoneStaff, 'compliance', 'Tunde Bello');
    await makeUser(killStaff, 'admin', 'Kemi Ade');
    await makeUser(customer, 'default', 'Ada Customer');

    // 1. Staff sign-in lands on the code screen; the email arrives.
    const desktop = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page = await desktop.newPage();
    await signIn(page, staff);
    check('staff sign-in shows the code screen', (await settle(page)) === 'code');
    const hint = `s***@example.com`;
    check('the screen names the masked address', await page.getByText(hint).isVisible(), hint);
    check('"Remember this device" is ticked by default', await page.getByLabel('Remember this device for 30 days').isChecked());
    check('"Send a new code" waits with a countdown', await page.getByText(/send a new code in 0:\d\d/).isVisible());
    await page.screenshot({ path: path.join(SHOTS, 'code-screen-desktop.png'), fullPage: true });

    const mail = await waitFor((m) => m.to.includes(staff));
    check('the code email arrives', Boolean(mail));
    const parsed = mail ? parse(mail.raw) : { subject: '', html: '', text: '' };
    check('subject is "Your NEM Forms sign-in code"', parsed.subject === 'Your NEM Forms sign-in code', parsed.subject);
    check('the email uses the shared layout', parsed.html.includes('NEM Insurance Plc · 199 Ikorodu Road') && parsed.html.includes('#9e3234'));
    check('the email has a plain-text part with the code and the 10-minute limit', /Sign-in code: \d{6}/.test(parsed.text) && parsed.text.includes('10 minutes'));
    const code = mail && codeIn(mail);
    const stored = (await db.collection('staff-second-step-codes').doc(staffUid).get()).data() || {};
    check('only a hash of the code is stored', Boolean(code) && !JSON.stringify(stored).includes(code) && /^[a-f0-9]{64}$/.test(stored.codeHash || ''));
    if (mail) {
      const mailPage = await desktop.newPage();
      await mailPage.setViewportSize({ width: 700, height: 760 });
      await mailPage.setContent(parsed.html);
      await mailPage.screenshot({ path: path.join(SHOTS, 'code-email.png'), fullPage: true });
      fs.writeFileSync(path.join(SHOTS, 'code-email.html'), parsed.html);
      await mailPage.close();
    }

    // 2. Until the code is entered, staff APIs refuse the session.
    const pending = await pageApi(page, '/api/staff/settings');
    check('staff APIs answer 403 SECOND_STEP_REQUIRED before the code', pending.status === 403 && pending.body.code === 'SECOND_STEP_REQUIRED', `${pending.status} ${pending.body.code}`);

    // 3. A wrong code is refused plainly.
    const wrong = code === '000000' ? '111111' : '000000';
    await page.getByLabel('Code').fill(wrong);
    await page.getByRole('button', { name: 'Continue' }).click();
    const alert = page.getByRole('alert');
    await alert.waitFor({ timeout: 8000 }).catch(() => {});
    const alertText = (await alert.textContent().catch(() => '')) || '';
    check('a wrong code says so, with tries left', /That code is not right/.test(alertText) && /4 tries left/.test(alertText), alertText);
    await page.screenshot({ path: path.join(SHOTS, 'code-screen-wrong-code.png'), fullPage: true });

    // 4. The right code opens the app at the staff home.
    await page.getByLabel('Code').fill(code || '');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('heading', { name: 'Check your email' }).waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
    const landed = await settle(page);
    check('the right code continues to the staff pages', landed.startsWith('/admin'), landed);
    const after = await pageApi(page, '/api/staff/settings');
    check('staff APIs work after the code', after.status === 200, String(after.status));
    check('two-step shows as on with one remembered device', after.body?.twoStep?.on === true && after.body?.twoStep?.rememberedDevices === 1, JSON.stringify(after.body?.twoStep));
    const cookies = await desktop.cookies(`${API}/api/exchange-token`);
    const device = cookies.find((c) => c.name === 'nem_trusted_device');
    check('the remembered-device cookie is httpOnly, path /api, 30 days', Boolean(device) && device.httpOnly && device.path === '/api' && device.expires * 1000 - Date.now() > 29 * 24 * 3600 * 1000);
    const audit = await db.collection('verification-audit-logs').where('userId', '==', staffUid).get();
    const kinds = new Set(audit.docs.map((d) => d.data().securityEventType));
    check('send, wrong code, success and the remembered device are audit-logged',
      ['STAFF_2FA_CODE_SENT', 'STAFF_2FA_CODE_FAILED', 'STAFF_2FA_CODE_VERIFIED', 'STAFF_2FA_DEVICE_REMEMBERED'].every((k) => kinds.has(k)), [...kinds].join(', '));

    // 4b. Remembered device: a new password sign-in on this browser (same cookies, new Firebase
    //     sign-in) skips the code and sends no email.
    const mailsBefore = inbox.filter((m) => m.to.includes(staff)).length;
    const again = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await again.addCookies(cookies.filter((c) => c.name === 'nem_trusted_device'));
    const p2 = await again.newPage();
    await signIn(p2, staff);
    const second = await settle(p2);
    check('a remembered device skips the code next time', second.startsWith('/admin'), second);
    const secondApi = await pageApi(p2, '/api/staff/settings');
    check('…and staff APIs work for that sign-in', secondApi.status === 200, String(secondApi.status));
    await sleep(1000);
    check('no email is sent for the remembered sign-in', inbox.filter((m) => m.to.includes(staff)).length === mailsBefore);
    await again.close();

    // 5. The settings section; switching it off and on for yourself is recorded.
    await page.goto(`${VITE}/admin/settings`, { waitUntil: 'domcontentloaded' });
    const section = page.getByTestId('two-step-settings');
    await section.waitFor({ timeout: 15000 });
    check('Settings shows two-step sign-in as on', await page.getByRole('switch', { name: 'Email me a code when I sign in' }).isChecked());
    await section.locator('xpath=ancestor::section[1]').first().screenshot({ path: path.join(SHOTS, 'settings-two-step.png') }).catch(async () => {
      await section.screenshot({ path: path.join(SHOTS, 'settings-two-step.png') });
    });
    await page.screenshot({ path: path.join(SHOTS, 'settings-page.png'), fullPage: true });
    await page.getByRole('switch', { name: 'Email me a code when I sign in' }).click();
    await page.getByRole('button', { name: 'Turn off' }).click();
    await page.getByText(/You will sign in with your password only/).waitFor({ timeout: 8000 });
    const offDoc = (await db.collection('staff-settings').doc(staffUid).get()).data() || {};
    check('turning it off for yourself is stored server-side', offDoc.twoStep?.emailOff === true && offDoc.twoStep?.changedBySelf === true);
    await page.screenshot({ path: path.join(SHOTS, 'settings-two-step-off.png'), fullPage: true });
    await page.getByRole('switch', { name: 'Email me a code when I sign in' }).click();
    await page.getByText(/Turned on. We will email you a code/).waitFor({ timeout: 8000 });
    await sleep(500);
    const audit2 = await db.collection('verification-audit-logs').where('userId', '==', staffUid).get();
    const kinds2 = new Set(audit2.docs.map((d) => d.data().securityEventType));
    check('switching off and on is in the audit log', kinds2.has('STAFF_2FA_TURNED_OFF_BY_USER') && kinds2.has('STAFF_2FA_TURNED_ON_BY_USER'));
    const events = await db.collection('eventLogs').where('targetId', '==', staffUid).get().catch(() => ({ docs: [] }));
    const actions = events.docs.map((d) => d.data().action);
    check('switching off and on is in the events log', actions.includes('staff-two-step-off') && actions.includes('staff-two-step-on'), actions.join(', '));

    await desktop.close();

    // 7. Phone layout of the code screen (another staff member).
    const phone = await browser.newContext({ ...devices['iPhone 13'] });
    const pp = await phone.newPage();
    await signIn(pp, phoneStaff);
    check('phone: the code screen shows', (await settle(pp)) === 'code');
    const sideways = await pp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check('phone: no sideways scroll', !sideways);
    await pp.screenshot({ path: path.join(SHOTS, 'code-screen-phone.png'), fullPage: true });
    await phone.close();

    // 8. A customer is unaffected.
    const custCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const cp = await custCtx.newPage();
    await signIn(cp, customer);
    const custLanded = await settle(cp);
    check('a customer signs in without a code', custLanded.startsWith('/dashboard'), custLanded);
    await sleep(1000);
    check('no code email to the customer', !inbox.some((m) => m.to.includes(customer)));
    await custCtx.close();

    // 9. Kill switch: STAFF_EMAIL_2FA=off, staff sign in with their password only.
    await stop(child);
    child = startBackend({ ...mailEnv, STAFF_EMAIL_2FA: 'off' }, `staff-email-2fa-${PORT}-off.log`);
    if (!(await waitUp())) throw new Error('backend with STAFF_EMAIL_2FA=off did not start');
    const killCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const kp = await killCtx.newPage();
    await signIn(kp, killStaff);
    const killLanded = await settle(kp);
    check('with STAFF_EMAIL_2FA=off staff go straight in', killLanded.startsWith('/admin'), killLanded);
    const killApi = await pageApi(kp, '/api/staff/settings');
    check('with STAFF_EMAIL_2FA=off staff APIs work and say it is switched off', killApi.status === 200 && killApi.body?.twoStep?.offReason === 'switched-off', JSON.stringify(killApi.body?.twoStep));
    await sleep(1000);
    check('with STAFF_EMAIL_2FA=off no code is emailed', !inbox.some((m) => m.to.includes(killStaff)));
    await killCtx.close();

    check('nothing went to an address outside this run', inbox.every((m) => m.to.every((to) => to.endsWith(`${tag}@example.com`))),
      inbox.flatMap((m) => m.to).join(', '));
  } finally {
    await browser.close();
    await stop(child);
    sink.close();
    fs.rmSync(cert.dir, { recursive: true, force: true });
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed; screenshots in ${SHOTS}`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
