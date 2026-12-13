// Reads the messages sweep-backend.cjs's SMTP sink wrote to MAIL_DIR (NNNN.eml), for the e2e
// scripts that check an email's recipient, subject and link. Nothing here sends mail.
const fs = require('fs');
const path = require('path');

const decodeWord = (s) => s.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, enc, text) => (enc.toLowerCase() === 'b'
  ? Buffer.from(text, 'base64').toString('utf8')
  : text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (__, h) => String.fromCharCode(parseInt(h, 16)))));

/** One .eml file as { file, to, subject, text, html }. */
function parseMessage(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const unfold = raw.replace(/\r\n[ \t]+/g, ' ');
  const header = (n) => (unfold.match(new RegExp(`^${n}:\\s*(.*)$`, 'im')) || [])[1] || '';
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
  return {
    file,
    to: header('X-Envelope-To').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    subject: decodeWord(header('Subject')).trim(),
    text: parts['text/plain'] || '',
    html: parts['text/html'] || '',
  };
}

/** Every message in the folder, oldest first. */
function readMail(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.eml')).sort().map((f) => parseMessage(path.join(dir, f)));
}

/** Waits up to `ms` for messages after the first `since` that match; returns them. */
async function waitForMail(dir, since, match, ms = 8000) {
  const until = Date.now() + ms;
  for (;;) {
    const found = readMail(dir).slice(since).filter(match);
    if (found.length || Date.now() > until) return found;
    await new Promise((r) => setTimeout(r, 250));
  }
}

module.exports = { parseMessage, readMail, waitForMail };
