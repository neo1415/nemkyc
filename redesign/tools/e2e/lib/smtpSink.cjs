// A minimal SMTP sink for e2e scripts: accepts every message, relays nothing, keeps them in
// memory. The backend insists on STARTTLS, so the sink upgrades with a throwaway self-signed
// certificate that only the child backend trusts (NODE_EXTRA_CA_CERTS=cert.certPath).
// Same sink as email-delivery.cjs, shared so other suites can read what the backend really sent.
const fs = require('fs');
const os = require('os');
const net = require('net');
const tls = require('tls');
const path = require('path');
const { execFileSync } = require('child_process');

function makeCert() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smtp-sink-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')], { stdio: 'ignore' });
  return { dir, certPath: path.join(dir, 'cert.pem'), key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) };
}

/** Starts the sink on a free port. Resolves { server, inbox, port, cert }. */
async function startSink() {
  const cert = makeCert();
  const inbox = [];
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
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, inbox, port: server.address().port, cert };
}

/** Decodes a captured message just enough to read its subject, HTML and text parts. */
function parseMail(raw) {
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

module.exports = { startSink, parseMail };
