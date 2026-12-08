// U-08 F14: a customer link for an entry with no verificationType takes the type from its list,
// then from the stored number, instead of assuming CAC (or matching neither type on submit).
// Emulators only: run with the backend env (see README).
const path = require('path');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp: adminInit } = req('firebase-admin/app');
const { getFirestore, Timestamp } = req('firebase-admin/firestore');

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
adminInit({ projectId: 'demo-nemforms' });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

async function linkFor(tag, listType, extra = {}) {
  const list = await db.collection('identity-lists').add({ name: `Link type ${tag} (TEST)`, listType, createdBy: 'e2e', createdAt: Timestamp.now() });
  const token = `type-${listType}-${tag}-${Math.random().toString(36).slice(2)}`;
  await db.collection('identity-entries').add({
    listId: list.id, email: `link.${listType}.${tag}@example.com`, displayName: 'Link Type (TEST)', status: 'link_sent',
    data: { 'Company Name': 'Link Type Ltd (TEST)', Name: 'Ada Link (TEST)' },
    token, tokenExpiresAt: Timestamp.fromDate(new Date(Date.now() + 86400000)), ...extra,
  });
  const r = await fetch(`${API}/api/identity/verify/${encodeURIComponent(token)}`, { headers: { Origin: ORIGIN } });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

(async () => {
  const tag = Date.now();
  let r = await linkFor(tag, 'individual');
  check('F14 an individual list entry without a type asks for a NIN', r.status === 200 && r.body.entryInfo?.verificationType === 'NIN', `${r.status} ${r.body.entryInfo?.verificationType}`);
  r = await linkFor(tag, 'corporate');
  check('F14 a corporate list entry without a type asks for a CAC number', r.status === 200 && r.body.entryInfo?.verificationType === 'CAC', `${r.status} ${r.body.entryInfo?.verificationType}`);
  r = await linkFor(tag, 'flexible', { verificationType: 'NIN' });
  check('a stored verificationType still wins', r.status === 200 && r.body.entryInfo?.verificationType === 'NIN');
  r = await linkFor(tag, 'flexible');
  check('F14 an entry nothing describes gets a plain refusal, not a CAC page', r.status === 400 && r.body.valid === false, `${r.status} ${r.body.error || ''}`);

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
