// End-to-end checks for support tickets, against the local emulators and the backend (fake data
// only). A guest and a signed-in customer report a problem; every super admin (and nobody else) is
// emailed; a customer cannot see anyone else's ticket, through the API or straight from Firestore;
// staff reply and resolve; a customer's answer reopens the ticket; reports are rate limited.
// No mail leaves: the backend env suppresses every recipient, and the script checks that it did.
// Support desk additions: categories, screenshots (checked by their bytes, stored where only staff
// can read them, opened through signed links), the history and events log, assignment, the super
// admin email read from a local SMTP sink (a second backend on PORT+1 whose mail goes nowhere else),
// and, when Vite answers at FRONTEND_URL, the staff page in a browser: category filter, board move,
// history on the ticket page.
// Run from the repo root: NODE_PATH=$(npm root -g) node --env-file=<backend.env> redesign/tools/e2e/support-tickets.cjs
const path = require('path');
const fs = require('fs');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getAuth } = req('firebase-admin/auth');
const { getFirestore } = req('firebase-admin/firestore');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
const { getFirestore: clientFirestore, connectFirestoreEmulator, doc, getDoc, setDoc } = req('firebase/firestore');
const { getStorage: clientStorage, connectStorageEmulator, ref: storageRef, getMetadata, uploadBytes } = req('firebase/storage');
const { getStorage: adminStorage } = req('firebase-admin/storage');
const { spawn } = require('child_process');
const { startSink, parseMail } = require('./lib/smtpSink.cjs');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
if (!process.env.EMAIL_SUPPRESS_PATTERN) {
  console.error('Refusing to run: EMAIL_SUPPRESS_PATTERN must be set so no mail can leave.');
  process.exit(2);
}
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
const PW = 'Support-Tickets-Pass-1!';
const EMAIL_LIMIT = parseInt(process.env.SUPPORT_TICKETS_PER_EMAIL_PER_HOUR || '5', 10);
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET || 'demo-nemforms.appspot.com';
adminInit({ projectId: 'demo-nemforms', storageBucket: BUCKET });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, route, token, body, base = API) {
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${base}${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
/** A report or reply with files, as the browser sends it (multipart/form-data). */
async function multipart(route, token, fields, files, base = API) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  for (const [name, bytes, type] of files) form.append('files', new Blob([bytes], { type }), name);
  const headers = { Origin: ORIGIN };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${base}${route}`, { method: 'POST', headers, body: form });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
// A real 1x1 PNG and a real (tiny) PDF.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const stored = async (ref) => (await db.collection('support-tickets').doc(ref).get()).data();
/** Emails are sent after the response, so wait for the record of the attempt. */
async function notice(ref, field, kind) {
  for (let i = 0; i < 40; i++) {
    const found = (await stored(ref))?.[field];
    if (found && found.kind === kind) return found;
    await sleep(250);
  }
  return null;
}


/** Tickets this run made: every address in them carries the run's tag. */
async function createdRefs(tag) {
  const snap = await db.collection('support-tickets').get();
  return snap.docs.map((d) => d.data()).filter((t) => String(t.email).includes(String(tag)) || String(t.description).includes(`(TEST ${tag})`)).map((t) => t.ref);
}
async function removeTicket(ref) {
  const t = await stored(ref);
  for (const f of t?.attachments || []) await adminStorage().bucket().file(f.path).delete({ ignoreNotFound: true }).catch(() => {});
  await db.collection('support-tickets').doc(ref).delete();
  const logs = await db.collection('eventLogs').where('targetId', '==', ref).get();
  await Promise.all(logs.docs.map((d) => d.ref.delete()));
}

/**
 * Starts a second backend whose mail goes to an SMTP sink in this script, allow-listed to this
 * run's two super admins, then checks the new-ticket email carries the whole issue and a file link
 * that works without signing in.
 */
async function emailCheck({ superOne, superTwo, tag }) {
  const sink = await startSink();
  const port = Number(process.env.PORT || 3002) + 1;
  const base = `http://localhost:${port}`;
  const child = spawn(process.execPath, ['apps/backend/server.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(port), EMAIL_HOST: '127.0.0.1', EMAIL_PORT: String(sink.port), EMAIL_SECURE: 'false',
      EMAIL_SUPPRESS_PATTERN: '', EMAIL_ALLOWLIST: [superOne.email, superTwo.email].join(','), SKIP_EMAIL_VERIFY: 'true',
      NODE_EXTRA_CA_CERTS: sink.cert.certPath, RESEND_API_KEY: '',
    },
    stdio: 'ignore',
  });
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      try { up = (await fetch(`${base}/health`)).ok; } catch { await sleep(500); }
    }
    check('a second backend with a local mail sink starts', up);
    if (!up) return;
    const message = `I am trying to send my burglary claim. <b>Step 4</b> & the Submit button do nothing.\nI tried Chrome and Firefox.\nLast line of the full message (TEST ${tag}).`;
    const r = await multipart('/api/public/support-tickets', null,
      { category: 'submission', description: message, email: `support.mailed.${tag}@example.com`, name: 'Mailed Guest <i>(TEST)</i>', page: '/claims/burglary' },
      [['step-4.png', PNG, 'image/png']], base);
    check('a report sent to the mail-sink backend is accepted', r.status === 201, `${r.status} ${JSON.stringify(r.body)}`);
    let mail = null;
    for (let i = 0; i < 60 && !mail; i++) {
      mail = sink.inbox.find((m) => m.to.includes(superOne.email) && m.raw.includes(r.body.ref));
      if (!mail) await sleep(250);
    }
    check('the super admin gets an email about it', Boolean(mail));
    if (!mail) return;
    const m = parseMail(mail.raw);
    fs.writeFileSync(path.join(process.env.E2E_LOG_DIR || require('os').tmpdir(), `support-staff-email-${tag}.html`), m.html);
    // The sink's decoder leaves spaces where long encoded subjects are folded, so compare without spaces.
    check('the subject has the reference and the category', m.subject.replace(/\s+/g, '').startsWith(`[${r.body.ref}]Problemwithasubmission:`), m.subject);
    check('the email has the whole message, not a summary', m.text.includes(`Last line of the full message (TEST ${tag}).`) && m.text.includes('I tried Chrome and Firefox.'));
    check('the email says who sent it, that they were not signed in, and from which page',
      m.html.includes(`support.mailed.${tag}@example.com`) && m.html.includes('Guest (not signed in)') && m.html.includes('/claims/burglary') && m.html.includes('Problem with a submission'));
    check('what the customer typed is escaped in the HTML', m.html.includes('&lt;b&gt;Step 4&lt;/b&gt; &amp; the Submit') && !m.html.includes('<b>Step 4</b>') && !m.html.includes('<i>(TEST)</i>'));
    check('the email links to the ticket in the staff panel', m.html.includes(`/signin?redirect=%2Fadmin%2Fsupport%2F${r.body.ref}`) && m.html.includes('Open in staff panel'));
    const link = (m.html.match(/href="([^"]*\/support\/file\/[^"]+)"/) || [])[1] || '';
    check('the email links to the screenshot', /\/support\/file\/NEM-T-\d+\./.test(link), link);
    const token = link.split('/support/file/')[1];
    const file = await fetch(`${API}/api/public/support-attachments/${token}`);
    check('the link opens the screenshot without signing in', file.status === 200 && Buffer.compare(Buffer.from(await file.arrayBuffer()), PNG) === 0, String(file.status));
    const exp = Number(String(token).split('.')[2]) * 1000;
    check('the link stays valid for 7 days', Math.abs(exp - (Date.now() + 7 * 86400000)) < 10 * 60000, new Date(exp).toISOString());
    check('only the allow-listed super admins got mail from the sink backend', sink.inbox.every((x) => x.to.every((to) => [superOne.email, superTwo.email].includes(to))));
  } finally {
    child.kill();
    sink.server.close();
  }
}

/** The staff page in a real browser: category filter, a board move and the history. Skipped without Vite or Playwright. */
async function browserCheck({ adminUser, tag }) {
  const SITE = process.env.FRONTEND_URL || 'http://localhost:5173';
  let chromium;
  try { ({ chromium } = require('playwright')); } catch { console.log('SKIP  browser checks: playwright is not installed (set NODE_PATH=$(npm root -g))'); return; }
  try { await fetch(SITE); } catch { console.log(`SKIP  browser checks: nothing answers at ${SITE}`); return; }
  // One ticket per category this check relies on, so the filter has something to separate.
  const make = async (category, text) => (await api('POST', '/api/public/support-tickets', null,
    { category, description: `${text} (TEST ${tag})`, email: `support.browser.${category}.${tag}@example.com` })).body.ref;
  const inquiryRef = await make('inquiry', 'When will my motor claim be paid? Browser check');
  const accountRef = await make('account', 'I cannot sign in on my phone. Browser check');
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.goto(`${SITE}/signin`);
    await page.waitForSelector('#email', { timeout: 60000 });
    await page.fill('#email', adminUser.email);
    await page.fill('#password', PW);
    await page.click('button[type=submit]');
    await page.waitForURL((u) => !/signin/.test(u.pathname), { timeout: 60000 });
    await page.evaluate(() => window.localStorage.clear());
    await page.goto(`${SITE}/admin/support`);
    await page.waitForSelector('[data-testid=ticket-row]', { timeout: 30000 });
    await page.getByLabel('Search').fill(`TEST ${tag}`);
    await page.getByLabel('Category').selectOption('account');
    const rows = await page.locator('[data-testid=ticket-row]').evaluateAll((els) => els.map((e) => e.dataset.ref));
    check('the category filter shows only that category', rows.length === 1 && rows[0] === accountRef, rows.join(','));
    await page.getByLabel('Category').selectOption('all');
    await page.getByRole('button', { name: 'Board' }).click();
    const card = page.locator(`[data-testid=board-column-open] [data-testid=board-card][data-ref="${inquiryRef}"]`);
    await card.waitFor({ timeout: 10000 });
    // Start the drag on the card before the target is scrolled into view (Chromium fires dragstart
    // on the first move after the press, at whatever is under the pointer then).
    await card.hover();
    const box = await card.boundingBox();
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 8, box.y + box.height / 2 + 8, { steps: 4 });
    await page.locator('[data-testid=board-column-in_progress] h2').hover();
    await page.mouse.up();
    await page.locator(`[data-testid=board-column-in_progress] [data-ref="${inquiryRef}"]`).waitFor({ timeout: 10000 });
    let saved = null;
    for (let i = 0; i < 40 && saved !== 'in_progress'; i++) { saved = (await stored(inquiryRef))?.status; if (saved !== 'in_progress') await sleep(250); }
    check('dragging a card to another column changes the ticket', saved === 'in_progress', String(saved));
    await page.locator(`[data-ref="${inquiryRef}"]`).getByLabel(`Status of ${inquiryRef}`).selectOption('waiting');
    await page.locator(`[data-testid=board-column-waiting] [data-ref="${inquiryRef}"]`).waitFor({ timeout: 10000 });
    for (let i = 0; i < 40 && saved !== 'waiting'; i++) { saved = (await stored(inquiryRef))?.status; if (saved !== 'waiting') await sleep(250); }
    check("a card's status menu moves it too (keyboard friendly)", saved === 'waiting', String(saved));
    await page.reload();
    await page.waitForSelector('[data-testid=tickets-board]', { timeout: 30000 });
    check('the board is remembered after a reload', await page.locator('[data-testid=tickets-board]').isVisible());
    await page.goto(`${SITE}/admin/support/${inquiryRef}`);
    await page.waitForSelector('[data-testid=history-entry]', { timeout: 30000 });
    const lines = await page.locator('[data-testid=history-entry]').allTextContents();
    check('the ticket page shows the history with who moved it',
      lines.some((l) => l.includes('admin (TEST) moved it from New to In progress')) && lines.some((l) => l.includes('moved it from In progress to Waiting on customer'))
      && lines.some((l) => l.includes('reported the problem')), lines.join(' | '));
  } finally {
    await browser.close();
  }
}

(async () => {
  const tag = Date.now();
  const clients = {};
  async function account(key, role, extra = {}) {
    const email = `support.${key}.${tag}@example.com`;
    const user = await getAuth().createUser({ email, password: PW, displayName: `${key} (TEST)` });
    await db.collection('userroles').doc(user.uid).set({ email, name: `${key} (TEST)`, role, ...extra });
    const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-nemforms', authDomain: 'localhost' }, `${key}${tag}`);
    const auth = clientAuth(app);
    connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
    await signInWithEmailAndPassword(auth, email, PW);
    clients[key] = app;
    return { email, uid: user.uid, token: await auth.currentUser.getIdToken() };
  }
  const superOne = await account('super1', 'super admin');
  const superTwo = await account('super2', 'super-admin'); // an old spelling of the role
  const superGone = await account('supergone', 'super admin', { disabled: true });
  const adminUser = await account('admin', 'admin');
  const claims = await account('claims', 'claims');
  const ada = await account('ada', 'default');
  const ben = await account('ben', 'default');

  // ---------- a guest reports a problem ----------
  const guestEmail = `Support.Guest.${tag}@Example.com`;
  const problem = 'The motor claim form <b>would not send</b>.\nIt said "try again" & nothing else.';
  let r = await api('POST', '/api/public/support-tickets', null, { category: 'technical', description: problem, email: guestEmail, name: 'Guest Person (TEST)', page: '/claims/motor' });
  const guestRef = r.body.ref;
  check('a guest can report a problem and gets a readable reference', r.status === 201 && /^NEM-T-\d{4,}$/.test(guestRef || ''), `${r.status} ${JSON.stringify(r.body)}`);
  check('the reply holds the reference and nothing else', JSON.stringify(Object.keys(r.body)) === '["ref"]');
  let ticket = await stored(guestRef);
  check('the ticket is saved open, without an account, with what was typed kept as plain text',
    ticket?.status === 'open' && ticket.uid === null && ticket.email === guestEmail.toLowerCase() && ticket.description === problem && ticket.page === '/claims/motor');
  check('the ticket keeps its category and starts its history with the report',
    ticket?.category === 'technical' && ticket.history?.length === 1 && ticket.history[0].type === 'created' && ticket.history[0].byRole === 'guest');

  let sent = await notice(guestRef, 'staffNotice', 'new');
  const everySuperAdmin = (await db.collection('userroles').get()).docs.map((d) => d.data())
    .filter((u) => ['super admin', 'super-admin', 'superadmin'].includes(String(u.role).toLowerCase()) && u.disabled !== true)
    .map((u) => u.email.toLowerCase()).sort();
  const recipients = [...(sent?.recipients || [])].sort();
  check('every super admin is emailed about the new ticket', JSON.stringify(recipients) === JSON.stringify(everySuperAdmin), `${recipients.length} of ${everySuperAdmin.length}`);
  check('both spellings of the super admin role are included', recipients.includes(superOne.email) && recipients.includes(superTwo.email));
  check('a disabled super admin, an admin, a claims officer and customers are not emailed',
    ![superGone, adminUser, claims, ada, ben].some((u) => recipients.includes(u.email)));
  check('no mail left the machine (every recipient was suppressed)', sent?.suppressed === recipients.length && sent?.sent === 0 && sent?.failed === 0, JSON.stringify({ ...sent, recipients: undefined, at: undefined }));

  r = await api('POST', '/api/public/support-tickets', null, { description: 'short', email: 'not-an-email' });
  check('a report without a category, a real problem or an email is refused with a message per field',
    r.status === 400 && r.body.fields?.description && r.body.fields?.email && r.body.fields?.category, `${r.status}`);
  r = await api('POST', '/api/public/support-tickets', null, { category: 'other', description: 'x'.repeat(4001), email: guestEmail });
  check('an over-long report is refused', r.status === 400 && Boolean(r.body.fields?.description), `${r.status}`);


  // ---------- a guest reports a problem with a screenshot ----------
  const shotEmail = `support.shot.${tag}@example.com`;
  r = await multipart('/api/public/support-tickets', null,
    { category: 'technical', description: 'The submit button on step 4 does nothing. Screenshot attached (TEST).', email: shotEmail, page: '/claims/burglary' },
    [['step 4 screen.png', PNG, 'image/png'], ['receipt.pdf', PDF, 'application/pdf']]);
  const shotRef = r.body.ref;
  check('a guest can attach a screenshot and a PDF to a report', r.status === 201 && /^NEM-T-\d+$/.test(shotRef || ''), `${r.status} ${JSON.stringify(r.body)}`);
  ticket = await stored(shotRef);
  const files = ticket?.attachments || [];
  check('the files are recorded with the type their bytes show and a safe name',
    files.length === 2 && files[0].contentType === 'image/png' && files[0].name === 'step-4-screen.png' && files[1].contentType === 'application/pdf'
    && files.every((f) => f.path.startsWith('support-attachments/') && f.from === 'customer' && f.messageIndex === -1),
    JSON.stringify(files.map((f) => [f.name, f.contentType, f.path])));
  const [savedBytes] = files[0] ? await adminStorage().bucket().file(files[0].path).download() : [Buffer.alloc(0)];
  check('the screenshot is stored in Storage byte for byte', Buffer.compare(savedBytes, PNG) === 0);
  sent = await notice(shotRef, 'staffNotice', 'new');
  check('the super admins are told about the files', sent?.files === 2, JSON.stringify(sent && { files: sent.files }));

  const html = Buffer.from('<html><script>alert(1)</script></html>');
  r = await multipart('/api/public/support-tickets', null, { category: 'technical', description: 'A disguised file (TEST) here.', email: shotEmail }, [['shot.png', html, 'image/png']]);
  check('a file that is not really an image or PDF is refused, whatever its name and type say', r.status === 400 && /not a screenshot or PDF/.test(r.body.fields?.files || ''), `${r.status} ${JSON.stringify(r.body)}`);
  r = await multipart('/api/public/support-tickets', null, { category: 'technical', description: 'Too many files (TEST) here.', email: shotEmail },
    Array.from({ length: 6 }, (_, i) => [`s${i}.png`, PNG, 'image/png']));
  check('more than 5 files at a time is refused', r.status === 400 && r.body.code === 'INVALID_FILES', `${r.status} ${JSON.stringify(r.body)}`);
  r = await multipart('/api/public/support-tickets', null, { category: 'technical', description: 'A huge file (TEST) here.', email: `support.big.${tag}@example.com` },
    [['big.png', Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]), 'image/png']]);
  check('a file over 10 MB is refused', r.status === 413, String(r.status));

  // ---------- a signed-in customer reports a problem ----------
  r = await api('POST', '/api/public/support-tickets', ada.token, { category: 'submission', description: 'I cannot see my burglary claim on my dashboard.', email: 'someone.else@example.com', page: '/dashboard' });
  const adaRef = r.body.ref;
  ticket = await stored(adaRef);
  check('a signed-in report belongs to the account and uses its email, whatever the request says',
    r.status === 201 && ticket?.uid === ada.uid && ticket.email === ada.email, `${r.status} ${ticket?.email}`);
  check('references count up', Number(adaRef?.split('-')[2]) > Number(guestRef?.split('-')[2]), `${guestRef} then ${adaRef}`);

  r = await api('GET', '/api/support-tickets/mine', ada.token);
  check('a customer sees their own tickets', r.status === 200 && r.body.tickets.length === 1 && r.body.tickets[0].ref === adaRef);

  // ---------- nobody else can read it ----------
  r = await api('GET', '/api/support-tickets/mine', ben.token);
  check("another customer's list is empty", r.status === 200 && r.body.tickets.length === 0);
  r = await api('GET', `/api/support-tickets/mine/${adaRef}`, ben.token);
  check("another customer cannot open someone's ticket (404, same as a missing one)", r.status === 404, String(r.status));
  r = await api('GET', `/api/support-tickets/mine/${guestRef}`, ben.token);
  check("a customer cannot open a guest's ticket", r.status === 404, String(r.status));
  r = await api('POST', `/api/support-tickets/mine/${adaRef}/messages`, ben.token, { text: 'Let me in' });
  check("another customer cannot write on someone's ticket", r.status === 404 && (await stored(adaRef)).messages.length === 0, String(r.status));
  for (const [who, token] of [['a customer', ben.token], ['a claims officer', claims.token]]) {
    const list = await api('GET', '/api/support-tickets', token);
    const one = await api('GET', `/api/support-tickets/${adaRef}`, token);
    const reply = await api('POST', `/api/support-tickets/${adaRef}/messages`, token, { text: 'Hello' });
    const status = await api('POST', `/api/support-tickets/${adaRef}/status`, token, { status: 'resolved' });
    check(`${who} cannot use the staff ticket routes`, [list, one, reply, status].every((x) => x.status === 403), [list, one, reply, status].map((x) => x.status).join('/'));
  }
  r = await api('GET', '/api/support-tickets');
  const anonMine = await api('GET', '/api/support-tickets/mine');
  check('without signing in, no ticket can be read', r.status === 401 && anonMine.status === 401, `${r.status}/${anonMine.status}`);

  const direct = clientFirestore(clients.ada);
  const [fsHost, fsPort] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  connectFirestoreEmulator(direct, fsHost, Number(fsPort));
  const denied = (p) => p.then(() => false, (e) => e.code === 'permission-denied');
  check('the browser cannot read a ticket straight from Firestore, even its own', await denied(getDoc(doc(direct, 'support-tickets', adaRef))));
  check('the browser cannot write a ticket straight to Firestore', await denied(setDoc(doc(direct, 'support-tickets', 'NEM-T-9999'), { description: 'forged' })));


  // ---------- the files: only staff (and the server) can read them ----------
  const storageFor = (key) => {
    const st = clientStorage(clients[key], `gs://${BUCKET}`);
    connectStorageEmulator(st, '127.0.0.1', Number(String(process.env.FIREBASE_STORAGE_EMULATOR_HOST).split(':')[1]));
    return st;
  };
  const filePath = files[0]?.path || 'support-attachments/x/y.png';
  const deniedFile = (p) => p.then(() => false, (e) => /unauthorized|permission/i.test(String(e.code || e.message)));
  check('a customer cannot read an attached file straight from Storage', await deniedFile(getMetadata(storageRef(storageFor('ada'), filePath))));
  check('an admin can read it', await getMetadata(storageRef(storageFor('admin'), filePath)).then(() => true, () => false));
  check('nobody can upload into the support folder from the browser, not even a super admin',
    await deniedFile(uploadBytes(storageRef(storageFor('super1'), `support-attachments/forged-${tag}/x.png`), new Uint8Array(PNG), { contentType: 'image/png' })));

  r = await api('GET', `/api/support-tickets/${shotRef}`, adminUser.token);
  const shownFiles = r.body.ticket?.messages?.[0]?.attachments || [];
  check('staff see the files on the ticket, each with a signed link and no storage path',
    shownFiles.length === 2 && shownFiles.every((f) => typeof f.token === 'string') && !JSON.stringify(r.body).includes('support-attachments/'));
  const fileRes = await fetch(`${API}/api/public/support-attachments/${shownFiles[0]?.token}`);
  const fileBytes = Buffer.from(await fileRes.arrayBuffer());
  check('the signed link opens the screenshot without signing in, as an image that cannot be sniffed',
    fileRes.status === 200 && fileRes.headers.get('content-type') === 'image/png' && fileRes.headers.get('x-content-type-options') === 'nosniff'
    && Buffer.compare(fileBytes, PNG) === 0, `${fileRes.status} ${fileRes.headers.get('content-type')}`);
  const tampered = String(shownFiles[0]?.token || '').replace(shotRef, guestRef);
  const badRes = await fetch(`${API}/api/public/support-attachments/${tampered}`);
  check('a link changed to point at another ticket does not work', badRes.status === 404, String(badRes.status));
  r = await api('GET', `/api/support-tickets/mine/${adaRef}`, ada.token);
  check('a customer sees no file links on tickets that have no files', r.status === 200 && (r.body.ticket.messages[0].attachments || []).length === 0);

  // ---------- staff reply and resolve ----------
  r = await api('GET', '/api/support-tickets', adminUser.token);
  const refs = (r.body.tickets || []).map((t) => t.ref);
  check('an admin sees every ticket, newest first, without the conversations',
    r.status === 200 && refs.indexOf(adaRef) > -1 && refs.indexOf(adaRef) < refs.indexOf(guestRef) && !('messages' in r.body.tickets[0]) && r.body.counts.open >= 2);
  r = await api('GET', `/api/support-tickets/${guestRef}`, superOne.token);
  check('a super admin can open a ticket', r.status === 200 && r.body.ticket.email === guestEmail.toLowerCase() && r.body.ticket.hasAccount === false && r.body.ticket.messages.length === 1);

  r = await api('POST', `/api/support-tickets/${adaRef}/messages`, adminUser.token, { text: 'Thanks. Which phone are you using?' });
  check('staff can reply; the first reply marks the ticket in progress', r.status === 201 && r.body.ticket.status === 'in_progress' && r.body.ticket.waitingOn === 'customer', `${r.status} ${r.body.ticket?.status}`);
  sent = await notice(adaRef, 'customerNotice', 'reply');
  check('the customer is emailed the reply (suppressed here)', JSON.stringify(sent?.recipients) === JSON.stringify([ada.email]) && sent.suppressed === 1 && sent.sent === 0);
  r = await api('GET', `/api/support-tickets/mine/${adaRef}`, ada.token);
  const shown = JSON.stringify(r.body);
  check('the customer sees the reply, from "NEM Insurance support"', r.status === 200 && r.body.ticket.messages[1]?.text === 'Thanks. Which phone are you using?' && r.body.ticket.messages[1].author === 'NEM Insurance support');
  check('the customer is not shown staff names, staff emails or who was notified', !shown.includes(adminUser.email) && !shown.includes('admin (TEST)') && !shown.includes(superOne.email) && !shown.includes('staffNotice'));
  r = await api('GET', '/api/support-tickets?status=in_progress', adminUser.token);
  const filtered = r.body.tickets || [];
  check('the staff list filters by status', filtered.some((t) => t.ref === adaRef) && filtered.every((t) => t.status === 'in_progress'));

  r = await api('POST', `/api/support-tickets/${adaRef}/status`, superOne.token, { status: 'resolved' });
  check('staff can mark a ticket resolved', r.status === 200 && r.body.ticket.status === 'resolved', `${r.status}`);
  sent = await notice(adaRef, 'customerNotice', 'resolved');
  check('the customer is emailed that it is resolved (suppressed here)', sent?.recipients?.[0] === ada.email && sent.suppressed === 1);
  r = await api('POST', `/api/support-tickets/${adaRef}/status`, superOne.token, { status: 'resolved' });
  check('moving a ticket to the status it already has is refused', r.status === 409, String(r.status));
  r = await api('POST', `/api/support-tickets/${adaRef}/status`, superOne.token, { status: 'deleted' });
  check('an unknown status is refused', r.status === 400, String(r.status));
  r = await api('POST', `/api/support-tickets/${adaRef}/messages`, adminUser.token, { text: '   ' });
  check('an empty reply is refused', r.status === 400, String(r.status));
  r = await api('GET', '/api/support-tickets/NEM-T-999999', adminUser.token);
  check('a missing ticket is a 404', r.status === 404, String(r.status));

  r = await api('POST', `/api/support-tickets/mine/${adaRef}/messages`, ada.token, { text: 'It is still not showing.' });
  check('a customer can answer; answering a resolved ticket reopens it', r.status === 201 && r.body.ticket.status === 'open', `${r.status} ${r.body.ticket?.status}`);
  sent = await notice(adaRef, 'staffNotice', 'reply');
  check("the super admins are emailed the customer's answer", JSON.stringify([...(sent?.recipients || [])].sort()) === JSON.stringify(everySuperAdmin) && sent.sent === 0);
  r = await api('POST', `/api/support-tickets/${adaRef}/status`, adminUser.token, { status: 'in_progress' });
  const again = await api('POST', `/api/support-tickets/${adaRef}/status`, adminUser.token, { status: 'resolved' });
  const reopened = await api('POST', `/api/support-tickets/${adaRef}/status`, adminUser.token, { status: 'open' });
  check('staff can walk a ticket open, in progress, resolved and reopen it', r.status === 200 && again.status === 200 && reopened.status === 200 && reopened.body.ticket.status === 'open');


  // ---------- waiting on the customer, assignment, history and the events log ----------
  r = await api('POST', `/api/support-tickets/${shotRef}/status`, adminUser.token, { status: 'waiting' });
  check('staff can mark a ticket as waiting on the customer', r.status === 200 && r.body.ticket.status === 'waiting' && r.body.ticket.waitingOn === 'customer', `${r.status}`);
  r = await api('GET', '/api/support-tickets/staff-members', adminUser.token);
  const memberIds = (r.body.members || []).map((m) => m.uid);
  check('the people a ticket can be assigned to are the admins and super admins who are not disabled',
    memberIds.includes(adminUser.uid) && memberIds.includes(superOne.uid) && !memberIds.includes(superGone.uid) && !memberIds.includes(claims.uid) && !memberIds.includes(ada.uid));
  r = await api('POST', `/api/support-tickets/${shotRef}/assign`, superOne.token, { uid: adminUser.uid });
  check('a super admin can assign a ticket to an admin', r.status === 200 && r.body.ticket.assignee?.uid === adminUser.uid, `${r.status}`);
  r = await api('POST', `/api/support-tickets/${shotRef}/assign`, superOne.token, { uid: claims.uid });
  check('a ticket cannot be assigned to someone outside support', r.status === 400, String(r.status));
  r = await api('POST', `/api/support-tickets/${shotRef}/assign`, ben.token, { uid: ben.uid });
  check('a customer cannot assign tickets', r.status === 403, String(r.status));
  r = await multipart(`/api/support-tickets/${shotRef}/messages`, adminUser.token, { text: 'Here is how it should look (TEST).' }, [['how-it-should-look.png', PNG, 'image/png']]);
  check('staff can reply with a screenshot', r.status === 201 && r.body.ticket.messages.at(-1).attachments?.[0]?.from === 'staff', `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  r = await api('POST', `/api/support-tickets/${shotRef}/status`, adminUser.token, { status: 'resolved' });
  r = await api('GET', `/api/support-tickets/${shotRef}`, superOne.token);
  const history = r.body.ticket?.history || [];
  const steps = history.map((h) => `${h.type}${h.to ? `:${h.to}` : ''}`);
  check('the history records every step with who did it and when',
    JSON.stringify(steps) === JSON.stringify(['created', 'status:waiting', 'assigned', 'staff_reply', 'status:resolved'])
    && history.every((h) => h.at && h.by) && history[1].by === 'admin (TEST)' && history[2].assignee === 'admin (TEST)' && history[2].by === 'super1 (TEST)'
    && history[3].files === 1, JSON.stringify(steps));
  let events = [];
  for (let i = 0; i < 40 && events.length < 5; i++) {
    events = (await db.collection('eventLogs').where('targetId', '==', shotRef).get()).docs.map((d) => d.data());
    if (events.length < 5) await sleep(250);
  }
  const actions = events.map((e) => e.action).sort();
  check('each change is also written to the events log, with who did it',
    ['support_ticket_assigned', 'support_ticket_created', 'support_ticket_reply', 'support_ticket_resolved', 'support_ticket_status_changed'].every((a) => actions.includes(a))
    && events.find((e) => e.action === 'support_ticket_assigned')?.actorEmail === superOne.email
    && events.find((e) => e.action === 'support_ticket_created')?.actorRole === 'guest', actions.join(', '));
  r = await api('GET', '/api/support-tickets/summary', adminUser.token);
  check('the sidebar count is every ticket not yet resolved',
    r.status === 200 && r.body.unresolved === r.body.counts.open + r.body.counts.in_progress + r.body.counts.waiting, JSON.stringify(r.body));
  r = await api('GET', '/api/support-tickets', adminUser.token);
  const listed = (r.body.tickets || []).find((t) => t.ref === shotRef);
  check('the staff list shows the category, the assignee, the number of files and the text for searching',
    listed?.category === 'technical' && listed.assignee?.name === 'admin (TEST)' && listed.attachmentCount === 3 && listed.description.includes('step 4'));

  // ---------- rate limit ----------
  const floodEmail = `support.flood.${tag}@example.com`;
  const statuses = [];
  for (let i = 0; i <= EMAIL_LIMIT; i++) {
    statuses.push((await api('POST', '/api/public/support-tickets', null, { category: 'other', description: `Flood report number ${i} (TEST)`, email: floodEmail })).status);
  }
  check(`one email address can send ${EMAIL_LIMIT} reports an hour; the next is refused`,
    statuses.slice(0, EMAIL_LIMIT).every((s) => s === 201) && statuses[EMAIL_LIMIT] === 429, statuses.join('/'));
  r = await api('POST', '/api/public/support-tickets', null, { category: 'inquiry', description: 'A report from somebody else (TEST)', email: `support.other.${tag}@example.com` });
  check('another address is not affected', r.status === 201, String(r.status));


  // ---------- the super admin email, read from a local SMTP sink ----------
  await emailCheck({ superOne, superTwo, tag });

  // ---------- the staff page in a browser ----------
  await browserCheck({ adminUser, tag });

  for (const ref of await createdRefs(tag)) await removeTicket(ref);
  for (const key of Object.keys(clients)) {
    const user = await getAuth().getUserByEmail(`support.${key}.${tag}@example.com`).catch(() => null);
    if (user) { await getAuth().deleteUser(user.uid); await db.collection('userroles').doc(user.uid).delete(); }
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
