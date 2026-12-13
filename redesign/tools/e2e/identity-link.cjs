// End-to-end checks for the customer identity link (/api/identity/verify/:token) against the local
// emulators and the backend with MOCK_IDENTITY_PROVIDERS=true (fake data only).
// Covers audit S-18 (public response shows no personal details), L-05 (a failed try does not lock
// the customer out) and S-09 (the typed number must equal a pre-loaded one; only it is stored).
// Run from the repo root: node --env-file=<backend.env> redesign/tools/e2e/identity-link.cjs
const path = require('path');
const crypto = require('crypto');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp } = req('firebase-admin/app');
const { getFirestore, Timestamp } = req('firebase-admin/firestore');
const { encryptData, decryptData } = require(path.join(ROOT, 'apps/backend/server-utils/encryption.cjs'));

// Ports come from the env file (defaults: backend 3002, Vite 5173, emulator defaults).
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
initializeApp({ projectId: 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

const tag = String(Date.now()).slice(-8);
const nin = (n) => `3${tag}${n}`.slice(0, 11).padEnd(11, '0'); // unique per run; never ends in 98/99
const headers = { 'Content-Type': 'application/json', Origin: ORIGIN };
const get = async (t) => (await fetch(`${API}/api/identity/verify/${t}`, { headers })).json();
const post = async (t, identityNumber) => (await fetch(`${API}/api/identity/verify/${t}`, { method: 'POST', headers, body: JSON.stringify({ identityNumber }) })).json();

async function entry(listId, fields) {
  const token = crypto.randomBytes(24).toString('base64url');
  const ref = await db.collection('identity-entries').add({
    listId, token, status: 'link_sent', verificationType: 'NIN', email: `link.${tag}@example.com`,
    displayName: 'Test Customer', policyNumber: `POL/TEST/${tag}`,
    tokenExpiresAt: Timestamp.fromDate(new Date(Date.now() + 86400000)), verificationAttempts: 0,
    data: { firstName: 'Test', lastName: 'Customer', dateOfBirth: '1990-01-01', gender: 'Male' },
    createdAt: Timestamp.now(), ...fields,
  });
  return { token, ref };
}

(async () => {
  const listId = (await db.collection('identity-lists').add({ name: `Link e2e ${tag} (TEST)`, createdBy: 'e2e', listType: 'individual', totalEntries: 4 })).id;

  // S-18: what a link holder sees.
  const a = await entry(listId, {});
  const g = await get(a.token);
  const info = g.entryInfo || {};
  check('S-18 link opens and greets by first name only', g.valid === true && info.name === 'Test', JSON.stringify(info));
  check('S-18 no surname, email, date of birth or full policy number in the response',
    !JSON.stringify(g).includes('Customer') && !JSON.stringify(g).includes('example.com') && !JSON.stringify(g).includes('1990') && !JSON.stringify(g).includes('POL/TEST'));
  check('S-18 policy shown by its last four characters', info.policyEnding === tag.slice(-4));
  check('link reports 3 tries left', info.attemptsRemaining === 3);
  const okA = await post(a.token, nin(1));
  check('a matching NIN is confirmed', okA.success === true, JSON.stringify(okA).slice(0, 120));

  // S-09: pre-loaded NIN.
  const pre = nin(2);
  const b = await entry(listId, { nin: encryptData(pre) });
  const wrong = await post(b.token, nin(3));
  check('S-09 a different number from the pre-loaded one is refused', wrong.success === false && /not the one/i.test(wrong.error || ''), wrong.error);
  check('S-09 the refusal counts as a try', wrong.attemptsRemaining === 2);
  const right = await post(b.token, pre);
  const bDoc = (await b.ref.get()).data();
  check('S-09 the pre-loaded number itself is confirmed', right.success === true, JSON.stringify(right).slice(0, 120));
  const stored = bDoc.nin && bDoc.nin.encrypted ? decryptData(bDoc.nin.encrypted, bDoc.nin.iv) : String(bDoc.nin);
  check('S-09 the stored number is the verified one', stored === pre && bDoc.status === 'verified', `status ${bDoc.status}`);

  // L-05: failed tries.
  const c = await entry(listId, { data: { firstName: 'Someone', lastName: 'Else', dateOfBirth: '1980-05-05', gender: 'Female' } });
  const f1 = await post(c.token, nin(4));
  const c1 = (await c.ref.get()).data();
  check('L-05 first failed try leaves 2 tries', f1.success === false && f1.attemptsRemaining === 2, JSON.stringify(f1).slice(0, 140));
  check('L-05 the link stays open after a failed try', c1.status === 'link_sent', `status ${c1.status}`);
  const g1 = await get(c.token);
  check('L-05 reopening the link still works and shows 2 tries', g1.valid === true && g1.entryInfo.attemptsRemaining === 2);
  const f2 = await post(c.token, nin(5));
  check('L-05 second failed try is processed (not refused as locked)', f2.attemptsRemaining === 1 && !/maximum/i.test(f2.error || ''), f2.error);
  const f3 = await post(c.token, nin(6));
  const c3 = (await c.ref.get()).data();
  check('L-05 third failed try closes the link', f3.attemptsRemaining === 0 && c3.status === 'verification_failed', `status ${c3.status}`);
  const g3 = await get(c.token);
  check('L-05 a closed link says so', g3.valid === false && /attempts/i.test(g3.message || ''), g3.message);

  // Entries the old code locked after one failure are reopened.
  const d = await entry(listId, { status: 'verification_failed', verificationAttempts: 1 });
  const gd = await get(d.token);
  check('L-05 an entry wrongly locked by the old code can be retried', gd.valid === true && gd.entryInfo.attemptsRemaining === 2);

  // A provider outage (the mock fails numbers ending in 99) does not use up a try.
  const e = await entry(listId, {});
  const out = await post(e.token, `${nin(7).slice(0, 9)}99`);
  const eDoc = (await e.ref.get()).data();
  check('an outage does not use up a try', out.success === false && out.attemptsRemaining === 3 && (eDoc.verificationAttempts || 0) === 0, out.error);
  check('the public failure message does not name the mismatched details', !/first name|date of birth|last name|gender/i.test(f1.error || ''), f1.error);

  const failed = results.filter(x => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
