// Local SMTP sink plus a backend whose mail goes only to it. Used by full-sweep.cjs.
//
//   NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/sweep-backend.cjs
//
// Starts a backend on PORT_UNDER_TEST (default 3011) with EMAIL_HOST/EMAIL_PORT pointing at an SMTP
// sink inside this process. Nothing is relayed: every message the backend sends is written to
// MAIL_DIR (default ./sweep-mail) as NNNN.eml. The allow-list holds only the QA addresses and the
// seeded @example.com staff as a second guard. Stop it with Ctrl-C or SIGTERM.
const path = require('path');
const net = require('net');
const fs = require('fs');
const { spawn } = require('child_process');
const ROOT = process.cwd();
if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const PORT = Number(process.env.PORT_UNDER_TEST || 3011);
const MAIL_DIR = path.resolve(process.env.MAIL_DIR || 'sweep-mail');
fs.mkdirSync(MAIL_DIR, { recursive: true });
let seq = fs.readdirSync(MAIL_DIR).filter((f) => f.endsWith('.eml')).length;
const inbox = { push(m) { seq += 1; fs.writeFileSync(path.join(MAIL_DIR, `${String(seq).padStart(4, '0')}.eml`), `X-Envelope-To: ${m.to.join(', ')}\r\n${m.raw}`); } };
const tls = require('tls');
const { execFileSync } = require('child_process');
// ---- a minimal SMTP sink: accepts everything, relays nothing -------------------------------
// The backend requires STARTTLS, so the sink upgrades with a throwaway self-signed certificate
// that only the child backend trusts (NODE_EXTRA_CA_CERTS).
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


(async () => {
  const cert = makeCert();
  const sink = await startSink(cert);
  // The seeded staff and customers (the seed may not have run yet when this starts).
  const seedFile = process.env.SEED_OUTPUT || path.join(ROOT, 'redesign/tools/.seed-output.json');
  const staff = fs.existsSync(seedFile)
    ? Object.values(JSON.parse(fs.readFileSync(seedFile, 'utf8')).users).map((u) => u.email)
    : [];
  const qa = ['qa.tester502@gmail.com', 'qa.broker502@gmail.com', 'qa.tester503@gmail.com'];
  const child = spawn(process.execPath, ['apps/backend/server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      FRONTEND_URL: process.env.SWEEP_FRONTEND_URL || 'http://localhost:5181',
      APP_URL: process.env.SWEEP_FRONTEND_URL || 'http://localhost:5181',
      EMAIL_HOST: '127.0.0.1',
      EMAIL_PORT: String(sink.address().port),
      EMAIL_SECURE: 'false',
      // SINK_SUPPRESS / SINK_ALLOWLIST override the defaults (staff-invites.cjs mails new
      // @example.com staff, who are on no list). The sink relays nothing either way.
      EMAIL_SUPPRESS_PATTERN: process.env.SINK_SUPPRESS ?? '',
      EMAIL_ALLOWLIST: process.env.SINK_ALLOWLIST ?? (staff.length ? [...qa, ...staff].join(',') : ''),
      SKIP_EMAIL_VERIFY: 'true',
      NODE_EXTRA_CA_CERTS: cert.certPath,
    },
    stdio: 'inherit',
  });
  const stop = () => { child.kill(); sink.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  console.log(`sweep backend on ${PORT}, mail sink on ${sink.address().port}, writing to ${MAIL_DIR}`);
})();
