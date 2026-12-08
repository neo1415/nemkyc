// L-14: a signed form keeps the date it was signed; a date the form sent is not replaced.
// Emulators only: run with the backend env (see README).
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
const COLLECTION = 'all-risk-claims';
adminInit({ projectId: 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

async function submit(tag, extra) {
  const email = `effects.${tag}@example.com`;
  const r = await fetch(`${API}/api/submit-form`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({
      formType: 'All Risk Claim',
      formData: { policyNumber: `POL-${tag}`, nameOfInsured: 'Effects Test (TEST)', email, ...extra },
      guest: { name: 'Effects Test (TEST)', email },
    }),
  });
  const body = await r.json().catch(() => ({}));
  const doc = body.documentId ? (await db.collection(COLLECTION).doc(body.documentId).get()).data() : null;
  return { status: r.status, body, doc };
}

(async () => {
  const tag = Date.now();
  const signed = await submit(`${tag}a`, { signature: 'Effects Test', agreeToDataPrivacy: true, status: 'processing' });
  const day = (ts) => (ts?.toDate ? ts.toDate().toISOString().slice(0, 10) : null);
  check('the submission is saved', signed.status === 201 && Boolean(signed.doc), `${signed.status} ${signed.body.error || ''}`);
  check('L-14 a signed form gets the signature date', day(signed.doc?.signatureDate) === day(signed.doc?.submittedAt), `${day(signed.doc?.signatureDate)}`);

  const dated = await submit(`${tag}b`, { signature: 'Effects Test', signatureDate: '2026-12-01' });
  check('a date the form sent is kept', dated.doc?.signatureDate === '2026-12-01', String(dated.doc?.signatureDate));

  const unsigned = await submit(`${tag}c`, {});
  check('an unsigned form gets no signature date', unsigned.status === 201 && unsigned.doc && unsigned.doc.signatureDate === undefined);
  check('the status is pending whatever the browser sent', signed.doc?.status === 'pending');

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
