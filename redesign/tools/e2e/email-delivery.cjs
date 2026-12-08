// The redesigned emails, sent for real by a backend talking SMTP to a local sink.
//
// Starts its own backend on PORT_UNDER_TEST (default 3008) whose mail goes to an SMTP sink on
// 127.0.0.1 inside this script: nothing can leave the machine, and the allow-list is set to this
// run's own @example.com addresses as a second guard. Checks that each email arrives with the
// shared layout, a plain-text part, an escaped name and no identity numbers.
//
// Run from the repo root: NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/email-delivery.cjs
const path = require('path');
const net = require('net');
const fs = require('fs');
const { spawn } = require('child_process');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore } = req('firebase-admin/firestore');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}

const PORT = Number(process.env.PORT_UNDER_TEST || 3008);
const API = `http://localhost:${PORT}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
const LOGS = process.env.E2E_LOG_DIR || require('os').tmpdir();
const PW = 'Email-Delivery-Pass-1!';
adminInit({ projectId: 'demo-nemforms' });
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

async function waitFor(predicate, ms = 8000) {
  for (let waited = 0; waited < ms; waited += 200) {
    const hit = inbox.find(predicate);
    if (hit) return hit;
    await sleep(200);
  }
  return null;
}

async function tokenFor(email, role, extra = {}) {
  const user = await getAuth().createUser({ email, password: PW });
  await db.collection('userroles').doc(user.uid).set({ email, role, name: email, ...extra });
  const r = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }),
  });
  return (await r.json()).idToken;
}
async function post(route, body, token) {
  const r = await fetch(`${API}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

function looksRight(name, mail, { to, subjectIncludes, mustInclude = [] }) {
  if (!mail) { check(`${name}: arrives`, false, `nothing sent to ${to}`); return; }
  const m = parse(mail.raw);
  check(`${name}: arrives with the expected subject`, m.subject.includes(subjectIncludes), m.subject);
  check(`${name}: uses the shared layout`, m.html.includes('NEM Insurance Plc · 199 Ikorodu Road') && m.html.includes('#9e3234'));
  check(`${name}: has a plain-text part`, m.text.length > 40 && !/<[a-z]+[\s>]/i.test(m.text.replace(/<img src=x onerror=alert\(1\)>/g, '')));
  check(`${name}: no raw markup from the data`, !m.html.includes('<img src=x'));
  check(`${name}: no NIN or BVN digits`, !/\b\d{11}\b/.test(m.html + m.text));
  for (const text of mustInclude) check(`${name}: says "${text}"`, m.text.includes(text), m.text.slice(0, 200));
}

(async () => {
  const tag = String(Date.now()).slice(-8);
  const address = (who) => `mail.${who}.${tag}@example.com`;
  const customer = address('customer');
  const compliance = address('compliance');
  const claimsStaff = address('claims');
  const resetUser = address('reset');
  const evil = 'Ada <img src=x onerror=alert(1)>';

  const cert = makeCert();
  const sink = await startSink(cert);
  const log = fs.openSync(path.join(LOGS, `email-delivery-${PORT}.log`), 'a');
  const child = spawn(process.execPath, ['apps/backend/server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      EMAIL_HOST: '127.0.0.1',
      EMAIL_PORT: String(sink.address().port),
      EMAIL_SECURE: 'false',
      EMAIL_SUPPRESS_PATTERN: '',
      EMAIL_ALLOWLIST: [customer, compliance, claimsStaff, resetUser].join(','),
      SKIP_EMAIL_VERIFY: 'true',
      NODE_EXTRA_CA_CERTS: cert.certPath,
    },
    stdio: ['ignore', log, log],
  });
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      try { up = (await fetch(`${API}/health`)).ok; } catch { await sleep(500); }
    }
    if (!up) throw new Error(`backend on ${PORT} did not start; see ${LOGS}/email-delivery-${PORT}.log`);

    const complianceToken = await tokenFor(compliance, 'compliance');
    await tokenFor(claimsStaff, 'claims', { claimAccessAll: true });
    await getAuth().createUser({ email: resetUser, password: PW });

    // 1. A guest sends a claim: confirmation to them, an alert to claims staff.
    const sent = await post('/api/submit-form', {
      formType: 'All Risk Claim',
      formData: { policyNumber: `POL-${tag}`, nameOfInsured: evil, email: customer, nin: '12345678901' },
      guest: { name: evil, email: customer },
    });
    check('a guest claim is accepted', sent.status === 201, `${sent.status} ${sent.body.error || ''}`);
    const ticket = sent.body.ticketId || '';
    looksRight('submission confirmation', await waitFor((m) => m.to.includes(customer) && /Confirmation/.test(parse(m.raw).subject)), {
      to: customer, subjectIncludes: 'Submission Confirmation', mustInclude: [ticket, 'Track my submission'],
    });
    looksRight('staff alert', await waitFor((m) => m.to.includes(claimsStaff) && /Review Required/.test(parse(m.raw).subject)), {
      to: claimsStaff, subjectIncludes: 'Review Required', mustInclude: [ticket, 'Review the submission', 'Sensitive details stay on the platform'],
    });

    // 2. Forgot password.
    const reset = await post('/api/public/forgot-password', { email: resetUser });
    check('forgot password answers', reset.status === 200, String(reset.status));
    looksRight('password reset link', await waitFor((m) => m.to.includes(resetUser)), {
      to: resetUser, subjectIncludes: 'Reset your NEM Forms password', mustInclude: ['Choose a new password', 'expires in 1 hour'],
    });

    // 2b. Audit S-14: one address gets at most 3 reset emails an hour, and the answer never changes.
    const answers = [];
    for (let i = 0; i < 4; i++) answers.push(await post('/api/public/forgot-password', { email: resetUser }));
    await sleep(1500);
    const resets = inbox.filter((m) => m.to.includes(resetUser)).length;
    check('S-14 at most 3 reset emails an hour to one address', resets === 3, `${resets} sent`);
    check('S-14 the answer is the same when nothing is sent', answers.every((a) => a.status === 200 && a.body.message === reset.body.message),
      answers.map((a) => a.status).join(','));
    const nobody = await post('/api/public/forgot-password', { email: `mail.nobody.${tag}@example.com` });
    check('S-14 an address with no account gets the same answer', nobody.status === 200 && nobody.body.message === reset.body.message);

    // 3. Compliance approves a KYC form and emails the customer.
    const kycId = (await db.collection('Individual-kyc-form').add({ status: 'approved', submittedBy: customer, firstName: evil })).id;
    const decision = await post('/send-claim-approval-email', { collection: 'Individual-kyc-form', id: kycId, status: 'approved' }, complianceToken);
    check('the decision email is sent', decision.status === 200, `${decision.status} ${JSON.stringify(decision.body)}`);
    looksRight('decision', await waitFor((m) => m.to.includes(customer) && /approved/.test(parse(m.raw).subject)), {
      to: customer, subjectIncludes: 'has been approved', mustInclude: ['Sign in to NEM Forms'],
    });

    check('nothing went to an address outside this run', inbox.every((m) => m.to.every((to) => to.endsWith(`${tag}@example.com`))),
      inbox.flatMap((m) => m.to).join(', '));
  } finally {
    await new Promise((resolve) => { child.once('exit', resolve); child.kill('SIGTERM'); });
    sink.close();
    fs.rmSync(cert.dir, { recursive: true, force: true });
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
