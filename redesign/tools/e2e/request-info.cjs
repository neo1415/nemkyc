// End-to-end checks for "Request more information" against the local emulators and a backend
// started by sweep-backend.cjs, whose mail goes only to an in-process SMTP sink (MAIL_DIR).
//
//   PORT_UNDER_TEST=3011 MAIL_DIR=/tmp/mail node --env-file=<backend.env> redesign/tools/e2e/sweep-backend.cjs &
//   PORT=3011 MAIL_DIR=/tmp/mail node --env-file=<backend.env> redesign/tools/e2e/request-info.cjs
//
// Needs the seeded users (seed-emulator.cjs). Compliance asks a KYC customer to correct their date
// of birth and upload a document; the email is captured and its link opened; the customer answers;
// the record keeps the old value in the request's history. Claims staff ask on a claim and the
// customer answers from their account. Wrong roles, bad files, expired, used, replaced and
// cancelled links are refused. Everything it creates is deleted at the end.
const path = require('path');
const fs = require('fs');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');
const { getStorage } = req('firebase-admin/storage');
const { initializeApp } = req('firebase/app');
const { getAuth: clientAuth, connectAuthEmulator, signInWithEmailAndPassword } = req('firebase/auth');
const { waitForMail, readMail } = require('./mailbox.cjs');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const MAIL_DIR = process.env.MAIL_DIR;
if (!MAIL_DIR) {
  console.error('Set MAIL_DIR to the folder sweep-backend.cjs writes captured mail to.');
  process.exit(2);
}
const API = `http://localhost:${process.env.PORT || 3011}`;
const seed = JSON.parse(fs.readFileSync(process.env.SEED_OUTPUT || path.join(ROOT, 'redesign/tools/.seed-output.json'), 'utf8'));
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET || 'demo-nemforms.appspot.com';
adminInit({ projectId: 'demo-nemforms', storageBucket: BUCKET });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? '  — ' + detail : ''}`); };

let n = 0;
async function signIn(key) {
  const user = seed.users[key];
  const app = initializeApp({ apiKey: 'demo-key', projectId: 'demo-nemforms', authDomain: 'localhost' }, `ri${n++}`);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await signInWithEmailAndPassword(auth, user.email, seed.password);
  return { token: await auth.currentUser.getIdToken(), uid: user.uid, email: user.email };
}
async function call(method, route, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${API}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = {};
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: r.status, body: json, text };
}
async function upload(route, token, item, name, type, bytes) {
  const form = new FormData();
  form.append('item', item);
  form.append('file', new Blob([bytes], { type }), name);
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const r = await fetch(`${API}${route}`, { method: 'POST', headers, body: form });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const linkIn = (mail) => ((mail.text + mail.html).match(/https?:\/\/[^\s"'<>]+\/respond\/([A-Za-z0-9_-]{43})/) || []);

const created = { docs: [], requests: [] };

(async () => {
  const tag = Date.now();
  const compliance = await signIn('compliance');
  const claims = await signIn('claims');
  const motorOnly = await signIn('claims-motor');
  const customer = await signIn('customer');
  const admin = await signIn('admin');

  // A KYC record and a fire claim, sent by the seeded customer.
  const owner = { submittedBy: customer.email, submittedByUid: customer.uid, email: customer.email };
  const kycRef = await db.collection('Individual-kyc-form').add({
    ...owner, status: 'pending', firstName: 'Adaeze', lastName: `Okafor ${tag}`, dateOfBirth: '1990-01-01', occupation: 'Teacher', ticketId: `IKYC-RI-${tag}`,
  });
  created.docs.push(kycRef);
  const kyc = `/api/info-requests/Individual-kyc-form/${kycRef.id}`;

  // ---------- staff ask ----------
  let r = await call('GET', `${kyc}/fields`, compliance.token);
  const keys = (r.body.fields || []).map((f) => f.key);
  check('compliance sees the questions of the KYC form', r.status === 200 && keys.includes('dateOfBirth') && keys.includes('identification'), `${r.status} ${keys.length}`);
  check('the form questions do not include NIN, BVN or signatures', !keys.some((k) => /^(nin|bvn|signature)$/i.test(k)), keys.join(','));
  check('the recipient is the address stored on the submission', r.body.recipientEmail === customer.email, r.body.recipientEmail);

  r = await call('POST', kyc, claims.token, { fields: ['dateOfBirth'], message: 'Please check your date of birth.' });
  check('a claims officer cannot ask on a KYC form', r.status === 403, String(r.status));
  r = await call('GET', `${kyc}/fields`, claims.token);
  check('a claims officer cannot open the questions of a KYC form', r.status === 403, String(r.status));
  r = await call('POST', kyc, customer.token, { fields: ['dateOfBirth'], message: 'Please check your date of birth.' });
  check('a customer cannot ask', r.status === 403, String(r.status));
  r = await call('POST', kyc, compliance.token, { fields: ['dateOfBirth'], message: 'short' });
  check('a message under 10 characters is refused', r.status === 400, String(r.status));
  r = await call('POST', kyc, compliance.token, { fields: ['notAField'], message: 'Please check your date of birth.' });
  check('a question the form does not have is refused', r.status === 400, String(r.status));
  r = await call('POST', kyc, compliance.token, { fields: ['nin'], message: 'Please send your NIN again here.' });
  check('NIN cannot be asked for again this way', r.status === 400, String(r.status));

  const mailBefore = readMail(MAIL_DIR).length;
  r = await call('POST', kyc, compliance.token, {
    fields: ['dateOfBirth', 'identification'],
    custom: [{ label: 'Recent utility bill', type: 'file', required: true }],
    message: 'Your date of birth does not match your ID. Please correct it and upload your ID and a recent utility bill.',
  });
  const kycRequestId = r.body.request?.id;
  if (kycRequestId) created.requests.push(kycRequestId);
  check('compliance sends a request (corrected date of birth, ID upload, a bill)', r.status === 201 && r.body.emailSent === true, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);

  const [mail] = await waitForMail(MAIL_DIR, mailBefore, (m) => m.to.includes(customer.email) && /need more information/i.test(m.subject));
  check('the email reaches the customer', Boolean(mail), 'no message captured');
  const [, token] = mail ? linkIn(mail) : [];
  check('the email carries a secure link to the response page', /^[A-Za-z0-9_-]{43}$/.test(token || '') && (mail.text + mail.html).includes('http://localhost:5240/respond/'), mail && mail.text.slice(0, 300));
  check('the email lists what is needed and the message, but no current answers', mail && /Date of Birth/i.test(mail.text) && /Recent utility bill/.test(mail.text) && /does not match your ID/.test(mail.text) && !/1990/.test(mail.text + mail.html));
  check('the email says when the link expires', mail && /14 days|expires/i.test(mail.text));

  const stored = (await db.collection('info-requests').doc(kycRequestId).get()).data() || {};
  check('only a hash of the link is stored', stored.tokenHash && stored.tokenHash !== token && !JSON.stringify(stored).includes(token));
  check('the request expires 14 days after it was sent', Math.abs(stored.expiresAt - stored.createdAt - 14 * 86400000) < 1000);
  let kycDoc = (await kycRef.get()).data();
  check('the record shows it is waiting for the customer', kycDoc.infoRequest?.status === 'waiting' && kycDoc.infoRequest?.openCount === 1, JSON.stringify(kycDoc.infoRequest));

  // ---------- the customer opens the link ----------
  r = await call('GET', `/api/public/info-requests/${token}`);
  const items = r.body.items || [];
  check('the link opens without signing in', r.status === 200 && r.body.state === 'waiting', String(r.status));
  check('only the asked-for questions are shown', items.map((i) => i.key).join(',') === 'dateOfBirth,identification,custom_1', items.map((i) => i.key).join(','));
  check('the current date of birth is filled in', items[0]?.current === '1990-01-01', JSON.stringify(items[0]?.current));
  check('nothing else from the record is sent to the page', !r.text.includes('Teacher') && !r.text.includes(customer.uid), '');

  r = await upload(`/api/public/info-requests/${token}/files`, null, 'identification', 'id.pdf', 'application/pdf', Buffer.from('this is not a pdf at all'));
  check('a file that is not really a PDF is refused', r.status === 400, `${r.status} ${r.body.error}`);
  r = await upload(`/api/public/info-requests/${token}/files`, null, 'dateOfBirth', 'id.pdf', 'application/pdf', PDF);
  check('a file for a question that does not take one is refused', r.status === 400, String(r.status));
  const idFile = await upload(`/api/public/info-requests/${token}/files`, null, 'identification', 'passport.pdf', 'application/pdf', PDF);
  const billFile = await upload(`/api/public/info-requests/${token}/files`, null, 'custom_1', 'bill.pdf', 'application/pdf', PDF);
  check('real PDF uploads are accepted', idFile.status === 201 && billFile.status === 201, `${idFile.status} ${billFile.status}`);

  r = await call('POST', `/api/public/info-requests/${token}`, null, { answers: { dateOfBirth: 'not a date', identification: { files: [idFile.body.fileId] }, custom_1: { files: [billFile.body.fileId] } } });
  check('an answer that breaks the form rules is refused with the question named', r.status === 422 && (r.body.errors || []).some((e) => e.key === 'dateOfBirth'), `${r.status} ${JSON.stringify(r.body)}`);
  r = await call('POST', `/api/public/info-requests/${token}`, null, { answers: { dateOfBirth: '1991-02-03', identification: { files: [idFile.body.fileId] } } });
  check('a required upload left out is refused', r.status === 422 && (r.body.errors || []).some((e) => e.key === 'custom_1'), `${r.status}`);
  kycDoc = (await kycRef.get()).data();
  check('nothing was saved by the refused answers', kycDoc.dateOfBirth === '1990-01-01');

  const mailBeforeAnswer = readMail(MAIL_DIR).length;
  r = await call('POST', `/api/public/info-requests/${token}`, null, { answers: { dateOfBirth: '1991-02-03', identification: { files: [idFile.body.fileId] }, custom_1: { files: [billFile.body.fileId] } } });
  check('the customer answers', r.status === 200 && r.body.success, `${r.status} ${JSON.stringify(r.body)}`);
  kycDoc = (await kycRef.get()).data();
  check('the corrected date of birth is saved on the record', kycDoc.dateOfBirth === '1991-02-03', kycDoc.dateOfBirth);
  check('the uploaded ID is saved on the record', typeof kycDoc.identification === 'string' && kycDoc.identification.includes(`info-requests/${kycRequestId}/`), JSON.stringify(kycDoc.identification));
  check('the other answers are untouched', kycDoc.occupation === 'Teacher' && kycDoc.firstName === 'Adaeze');
  check('the table badge shows information received', kycDoc.infoRequest?.status === 'answered' && !kycDoc.infoRequest?.seenAt, JSON.stringify(kycDoc.infoRequest));

  const [staffMail] = await waitForMail(MAIL_DIR, mailBeforeAnswer, (m) => m.to.includes(compliance.email));
  check('the staff member who asked is emailed', Boolean(staffMail) && /Information received/i.test(staffMail.subject), staffMail && staffMail.subject);
  check('that email names the questions but not the answers', staffMail && /Date of Birth/i.test(staffMail.text) && !/1991|1990/.test(staffMail.text + staffMail.html));

  r = await call('GET', `${kyc}/fields`, compliance.token);
  const answered = (r.body.requests || []).find((x) => x.id === kycRequestId) || {};
  const dob = (answered.answers || []).find((a) => a.key === 'dateOfBirth') || {};
  check('the viewer history shows the request as answered, who asked and the message', answered.state === 'answered' && /Fatima/.test(answered.createdBy?.name || '') && /does not match/.test(answered.message), JSON.stringify(answered).slice(0, 200));
  check('the history keeps the old date of birth next to the new one', dob.before === '1990-01-01' && dob.after === '1991-02-03' && dob.changed === true, JSON.stringify(dob));
  const bill = (answered.answers || []).find((a) => a.key === 'custom_1') || {};
  check('the history lists the uploaded files', bill.files?.[0]?.name === 'bill.pdf', JSON.stringify(bill));
  check('the history gives no storage paths', !JSON.stringify(r.body).includes('gs://'));
  const dl = await fetch(`${API}/api/info-requests/item/${kycRequestId}/files/${bill.files?.[0]?.fileId}`, { headers: { Authorization: `Bearer ${compliance.token}` } });
  const dlBody = Buffer.from(await dl.arrayBuffer());
  check('staff can download the uploaded file', dl.status === 200 && dlBody.subarray(0, 5).toString() === '%PDF-', String(dl.status));
  const dlClaims = await fetch(`${API}/api/info-requests/item/${kycRequestId}/files/${bill.files?.[0]?.fileId}`, { headers: { Authorization: `Bearer ${claims.token}` } });
  check('a claims officer cannot download it', dlClaims.status === 403, String(dlClaims.status));

  r = await call('GET', `/api/public/info-requests/${token}`);
  check('the used link is refused', r.status === 410 && r.body.reason === 'used', `${r.status} ${r.body.reason}`);
  r = await call('POST', `/api/public/info-requests/${token}`, null, { answers: { dateOfBirth: '1980-01-01' } });
  check('answers cannot be sent twice', r.status === 410 && (await kycRef.get()).data().dateOfBirth === '1991-02-03', String(r.status));
  r = await call('POST', `${kyc}/seen`, compliance.token);
  check('opening the viewer clears the badge', r.status === 200 && Boolean((await kycRef.get()).data().infoRequest?.seenAt));
  const logs = (await db.collection('eventLogs').where('targetId', '==', kycRef.id).get()).docs.map((d) => d.data().action);
  check('sending and answering are in the event log', logs.includes('info-request-sent') && logs.includes('info-request-answered'), logs.join(','));

  // ---------- links that no longer work ----------
  r = await call('POST', kyc, compliance.token, { fields: ['occupation'], message: 'Please confirm your occupation for us.' });
  const second = r.body.request?.id;
  if (second) created.requests.push(second);
  const [secondMail] = await waitForMail(MAIL_DIR, 0, (m) => m.to.includes(customer.email) && /need more information/i.test(m.subject) && !linkIn(m)[1]?.startsWith(token.slice(0, 10)), 8000);
  const all = readMail(MAIL_DIR).filter((m) => m.to.includes(customer.email) && /need more information/i.test(m.subject));
  const secondToken = linkIn(all[all.length - 1] || secondMail || { text: '', html: '' })[1];
  await db.collection('info-requests').doc(second).update({ expiresAt: Date.now() - 1000 });
  r = await call('GET', `/api/public/info-requests/${secondToken}`);
  check('an expired link is refused', r.status === 410 && r.body.reason === 'expired', `${r.status} ${r.body.reason}`);
  r = await call('POST', `/api/public/info-requests/${secondToken}`, null, { answers: { occupation: 'Engineer' } });
  check('answers on an expired link are refused', r.status === 410 && (await kycRef.get()).data().occupation === 'Teacher', String(r.status));
  const beforeRemind = readMail(MAIL_DIR).length;
  r = await call('POST', `/api/info-requests/item/${second}/remind`, compliance.token);
  check('staff can send a reminder with a new link', r.status === 200 && r.body.emailSent === true, `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
  const [reminder] = await waitForMail(MAIL_DIR, beforeRemind, (m) => m.to.includes(customer.email) && /Reminder/i.test(m.subject));
  const thirdToken = reminder ? linkIn(reminder)[1] : null;
  r = await call('GET', `/api/public/info-requests/${thirdToken}`);
  check('the reminder link works', r.status === 200, String(r.status));
  r = await call('GET', `/api/public/info-requests/${secondToken}`);
  check('the link it replaced no longer works', r.status === 404, String(r.status));
  r = await call('POST', `/api/info-requests/item/${second}/remind`, compliance.token);
  check('a second reminder within a minute is refused', r.status === 429, String(r.status));
  r = await call('POST', `/api/info-requests/item/${second}/cancel`, claims.token, {});
  check('a claims officer cannot cancel a KYC request', r.status === 403, String(r.status));
  r = await call('POST', `/api/info-requests/item/${second}/cancel`, compliance.token, { reason: 'Found it in their file.' });
  check('compliance can cancel the request', r.status === 200, String(r.status));
  r = await call('GET', `/api/public/info-requests/${thirdToken}`);
  check('a cancelled link says it is no longer needed', r.status === 410 && r.body.reason === 'cancelled', `${r.status} ${r.body.reason}`);
  r = await call('POST', `/api/info-requests/item/${second}/cancel`, compliance.token, {});
  check('a cancelled request cannot be cancelled again', r.status === 409, String(r.status));
  r = await call('GET', `/api/public/info-requests/${'x'.repeat(43)}`);
  const r2 = await call('GET', '/api/public/info-requests/not-a-token');
  check('a made-up link is refused', r.status === 404 && r2.status === 404, `${r.status} ${r2.status}`);

  // ---------- claims ----------
  const claimRef = await db.collection('motor-claims').add({
    ...owner, status: 'processing', formType: 'Motor Claim', insuredName: 'Adaeze Okafor', incidentDate: '2026-11-01', incidentLocation: 'Lekki', ticketId: `MCL-RI-${tag}`,
  });
  created.docs.push(claimRef);
  const claimRoute = `/api/info-requests/motor-claims/${claimRef.id}`;
  r = await call('POST', claimRoute, compliance.token, { fields: ['incidentLocation'], message: 'Where exactly did it happen, please?' });
  check('compliance cannot ask on a claim', r.status === 403, String(r.status));
  r = await call('POST', claimRoute, claims.token, {
    fields: ['incidentLocation'],
    custom: [{ label: 'Repair estimate', type: 'longtext', required: true }],
    message: 'Please give the street where it happened and the repair estimate.',
  });
  const claimRequestId = r.body.request?.id;
  if (claimRequestId) created.requests.push(claimRequestId);
  check('claims staff send a request on a claim', r.status === 201, `${r.status} ${r.body.error || ''}`);
  let claimDoc = (await claimRef.get()).data();
  const lastEntry = (claimDoc.claim?.history || []).slice(-1)[0] || {};
  check('the claim history says information was requested and the claim waits on the customer', lastEntry.label === 'Information requested' && claimDoc.claim?.waitingOn === 'customer', JSON.stringify(lastEntry));

  r = await call('GET', '/api/my-info-requests', customer.token);
  check('the customer sees the request on their dashboard', r.status === 200 && (r.body.requests || []).some((x) => x.id === claimRequestId), `${r.status}`);
  r = await call('GET', `/api/my-info-requests/${claimRequestId}`, admin.token);
  check('another account cannot open it', r.status === 403 || r.status === 404, String(r.status));
  r = await call('POST', `/api/my-info-requests/${claimRequestId}`, customer.token, { answers: { incidentLocation: '12 Admiralty Way, Lekki', custom_1: 'Panel beater quote: 450,000 naira.' } });
  check('the customer answers from their account', r.status === 200, `${r.status} ${JSON.stringify(r.body)}`);
  claimDoc = (await claimRef.get()).data();
  const received = (claimDoc.claim?.history || []).slice(-1)[0] || {};
  check('the claim is updated and the history says information was received', claimDoc.incidentLocation === '12 Admiralty Way, Lekki' && received.label === 'Information received' && claimDoc.claim?.waitingOn === 'nem', JSON.stringify(received));
  r = await call('GET', `${claimRoute}/fields`, claims.token);
  const claimAnswers = ((r.body.requests || [])[0] || {}).answers || [];
  check('the claim viewer history keeps the old location', claimAnswers.some((a) => a.key === 'incidentLocation' && a.before === 'Lekki' && a.after === '12 Admiralty Way, Lekki'), JSON.stringify(claimAnswers).slice(0, 200));
  const fireRef = await db.collection('fire-special-perils-claims').add({ ...owner, status: 'processing' });
  created.docs.push(fireRef);
  r = await call('POST', `/api/info-requests/fire-special-perils-claims/${fireRef.id}`, motorOnly.token, { fields: [], custom: [{ label: 'Photo', type: 'file', required: true }], message: 'Please send a photo of the damage.' });
  check('a claims officer limited to motor claims cannot ask on a fire claim', r.status === 403, String(r.status));

  // ---------- clean up ----------
  const bucket = getStorage().bucket(BUCKET);
  for (const id of created.requests) {
    await bucket.deleteFiles({ prefix: `info-requests/${id}/` }).catch(() => {});
    await db.collection('info-requests').doc(id).delete();
  }
  for (const ref of created.docs) {
    for (const log of (await db.collection('eventLogs').where('targetId', '==', ref.id).get()).docs) await log.ref.delete();
    await ref.delete();
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
