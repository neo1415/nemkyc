// End-to-end checks for audit S-08 (the server decides "verified") and S-10 (no plain-text identity
// numbers at rest, minimal registry cache with an expiry) against the local emulators.
// Needs MOCK_IDENTITY_PROVIDERS=true: every NIN returns "Test Customer, born 01-01-1990".
// Run from the repo root: node --env-file=<backend.env> redesign/tools/e2e/identity-trust.cjs
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp } = req('firebase-admin/app');
const { getFirestore, Timestamp } = req('firebase-admin/firestore');
const { getAuth } = req('firebase-admin/auth');
const { encryptData, decryptData } = require(path.join(ROOT, 'apps/backend/server-utils/encryption.cjs'));

if (!process.env.FIRESTORE_EMULATOR_HOST || !String(process.env.PROJECT_ID).startsWith('demo-')) {
  console.error('Emulator only: run with the fake env file from redesign/tools/make-emulator-env.sh.');
  process.exit(2);
}
// Ports come from the env file (defaults: backend 3002, Vite 5173, emulator defaults).
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
const PW = 'Identity-Trust-Pass-1!';
initializeApp({ projectId: process.env.PROJECT_ID });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

async function signedIn(email, role) {
  const user = await getAuth().createUser({ email, password: PW });
  await db.collection('userroles').doc(user.uid).set({ email, role, name: email });
  const r = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }),
  });
  const { idToken } = await r.json();
  return async (method, url, body) => {
    const res = await fetch(API + url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}`, Origin: ORIGIN },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = null; }
    return { status: res.status, json, text };
  };
}

(async () => {
  const tag = Date.now();
  // An 11-digit NIN unique to this run (not ending 98/99, which the mock treats as errors).
  const nin = (n) => `${String(tag).slice(-8)}${n}01`.padStart(11, '7');
  const customer = await signedIn(`trust.customer.${tag}@example.com`, 'default');
  const kyc = (number, extra = {}) => ({
    NIN: number, firstName: 'Test', lastName: 'Customer', gender: 'Male', occupation: 'Trader',
    dateOfBirth: 'Mon Jan 01 1990 00:00:00 GMT+0100 (West Africa Standard Time)', // how the KYC form saves a date
    ...extra,
  });
  const submit = async (formData) => {
    const r = await customer('POST', '/api/submit-form', { formType: 'Individual KYC', formData, idempotencyKey: `trust-${tag}-${Math.random()}` });
    if (r.status !== 201) return { r, saved: null };
    return { r, saved: (await db.collection(r.json.collectionName).doc(r.json.documentId).get()).data() };
  };

  // ---------- S-08: the browser cannot mark a form verified ----------
  {
    const { r, saved } = await submit(kyc(nin(1), { verified: true, verificationData: { firstName: 'Test', phoneNumber: '08030000000' }, identityCheck: { status: 'verified' } }));
    check('S-08 a form claiming "verified" with no registry check is accepted', r.status === 201, `status ${r.status}`);
    check('S-08 ...but saved as NOT verified', saved?.verified === false && saved?.identityCheck?.status === 'not_checked', JSON.stringify(saved?.identityCheck));
    check('S-08 ...and flagged for manual review', saved?.reviewRequired === true, (saved?.reviewReasons || []).join(' | '));
    check('S-08 the browser\'s copy of the registry record is not saved', saved && !('verificationData' in saved));
    check('S-08 the customer\'s answers are all kept', saved?.occupation === 'Trader' && saved?.NIN === nin(1) && saved?.firstName === 'Test');
  }
  {
    const match = { firstName: 'Test', lastName: 'Customer', dateOfBirth: '1990-01-01', gender: 'Male' };
    const lookup = await customer('POST', '/api/autofill/verify-nin', { nin: nin(2), match });
    check('the NIN check passes for matching details', lookup.json?.match?.matches === true && lookup.json?.data === undefined, JSON.stringify(lookup.json?.match));
    const noDob = await customer('POST', '/api/autofill/verify-nin', { nin: nin(2), match: { firstName: 'Test', lastName: 'Customer' } });
    check('S-08 the NIN check does not pass without a date of birth', noDob.json?.match?.matches === false, JSON.stringify(noDob.json?.match));

    const { saved } = await submit(kyc(nin(2)));
    check('S-08 after a real check, matching details are saved as verified by the server', saved?.verified === true && saved?.identityCheck?.status === 'verified', JSON.stringify(saved?.identityCheck));
    check('S-08 a verified form is not flagged for review', saved && saved.reviewRequired === undefined);

    const wrong = await submit(kyc(nin(2), { firstName: 'Someone', lastName: 'Else', verified: true }));
    check('S-08 different details for the same NIN are not verified, whatever the browser says', wrong.saved?.verified === false && wrong.saved?.identityCheck?.status === 'mismatch', JSON.stringify(wrong.saved?.identityCheck));
    const garbled = await submit(kyc(nin(2), { dateOfBirth: 'not a date', verified: true }));
    check('S-08 an unreadable date of birth is not verified', garbled.saved?.verified === false && garbled.saved?.identityCheck?.status === 'inconclusive', JSON.stringify(garbled.saved?.identityCheck));

    // ---------- S-10: the cached registry record ----------
    const cached = await db.collection('verified-identities').orderBy('createdAt', 'desc').limit(20).get();
    const mine = cached.docs.map((d) => d.data()).find((d) => { try { return decryptData(d.encryptedIdentityNumber, d.encryptedIV) === nin(2); } catch { return false; } });
    const allowed = ['firstName', 'middleName', 'lastName', 'gender', 'dateOfBirth', 'birthdate'];
    check('S-10 the cached registry record holds only the fields the app uses', mine && Object.keys(mine.verificationData).every((k) => allowed.includes(k)), Object.keys(mine?.verificationData || {}).join(','));
    const days = mine?.expiresAt ? (mine.expiresAt.toDate() - Date.now()) / 86400000 : 0;
    check('S-10 the cached record has an expiry date', days > 1 && days < 366, `${days.toFixed(1)} days`);
    check('S-10 the cached record holds no plain-text number, name or email of the requester', mine && !JSON.stringify(mine).includes(nin(2)) && mine.userName === undefined && mine.userEmail === undefined);
  }

  // ---------- S-10: uploaded identity lists ----------
  const listNin = nin(3);
  const listBvn = nin(4);
  const broker = await signedIn(`trust.broker.${tag}@example.com`, 'broker');
  {
    const created = await broker('POST', '/api/identity/lists', {
      name: `Trust check ${tag} (TEST)`, columns: ['First Name', 'Last Name', 'Email', 'Date of Birth', 'NIN', 'BVN', 'Policy Number'], emailColumn: 'Email',
      nameColumns: { firstName: 'First Name', lastName: 'Last Name' }, policyColumn: 'Policy Number', listType: 'individual', uploadMode: 'flexible', fileType: 'xlsx', originalFileName: 'trust.xlsx',
      entries: [{ 'First Name': 'Test', 'Last Name': 'Customer', Email: `trust.entry.${tag}@example.com`, 'Date of Birth': '01/01/1990', NIN: listNin, BVN: listBvn, 'Policy Number': 'MTR/TEST/1' }],
    });
    check('a list with NIN and BVN columns uploads', created.status === 201, `status ${created.status} ${created.text.slice(0, 120)}`);
    const listId = created.json?.listId;
    const snap = await db.collection('identity-entries').where('listId', '==', listId).get();
    const entry = snap.docs[0]?.data();
    const raw = JSON.stringify(entry || {});
    check('S-10 the stored entry contains no plain-text NIN or BVN', entry && !raw.includes(listNin) && !raw.includes(listBvn));
    check('S-10 the row keeps a mask with the last four digits', entry?.data?.NIN === `*******${listNin.slice(-4)}` && entry?.data?.BVN === `*******${listBvn.slice(-4)}`, `${entry?.data?.NIN} ${entry?.data?.BVN}`);
    check('S-10 the numbers are held encrypted', entry && decryptData(entry.nin.encrypted, entry.nin.iv) === listNin && decryptData(entry.bvn.encrypted, entry.bvn.iv) === listBvn);
    check('S-10 every other column is stored unchanged', entry?.data?.['First Name'] === 'Test' && entry?.data?.['Date of Birth'] === '01/01/1990' && entry?.data?.['Policy Number'] === 'MTR/TEST/1');

    await snap.docs[0].ref.update({ token: `tok-${tag}`, tokenExpiresAt: Timestamp.fromDate(new Date(Date.now() + 86400000)), status: 'link_sent', verificationType: 'NIN' });
    const listed = await broker('GET', `/api/identity/lists/${listId}/entries`);
    const row = listed.json?.entries?.[0];
    check('S-10 the staff list shows masked numbers only', row?.nin === `*******${listNin.slice(-4)}` && !listed.text.includes(listNin) && !listed.text.includes(listBvn), `nin ${row?.nin}`);
    check('S-10 the staff list never returns the customer\'s link token', row && !('token' in row) && !listed.text.includes(`tok-${tag}`));

    const exported = await broker('GET', `/api/identity/lists/${listId}/export`);
    check('the export for authorised staff still has the full numbers', exported.status === 200 && exported.text.includes(listNin) && exported.text.includes(listBvn));

    const bulk = await broker('POST', `/api/identity/lists/${listId}/analyze-bulk-verify`, {});
    check('bulk verification still finds the number (from the encrypted copy)', bulk.status === 200 && JSON.stringify(bulk.json).includes('"nin":1'), `status ${bulk.status} ${bulk.text.slice(0, 200)}`);
  }

  // ---------- S-10: clean-up script on documents written by the old code ----------
  {
    const oldNin = nin(5);
    const oldBvn = nin(6);
    const legacy = await db.collection('identity-entries').add({
      listId: `legacy-${tag}`, status: 'verified', email: `legacy.${tag}@example.com`,
      data: { 'First Name': 'Old', NIN: oldNin, BVN: oldBvn }, nin: encryptData(oldNin),
      verificationDetails: { validationSuccess: true, matchDetails: { firstName: { api: 'OLD', excel: 'Old', matched: true }, phoneNumber: { api: '08030000000', excel: '', matched: false } } },
    });
    const legacyCache = await db.collection('verified-identities').add({
      identityType: 'NIN', identityHash: `legacy-${tag}`, source: 'auto-fill', userName: 'Old Name', userEmail: 'old@example.com', createdAt: Timestamp.now(),
      verificationData: { firstName: 'OLD', lastName: 'NAME', birthdate: '01-01-1980', phoneNumber: '08030000000', birthstate: 'Lagos', trackingId: 'T-1' },
    });
    const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'apps/backend/scripts/strip-plaintext-identity.cjs'), ...args], { env: process.env, encoding: 'utf8' });

    const dry = run();
    const untouched = (await legacy.get()).data();
    check('clean-up: the default is a dry run that changes nothing', dry.status === 0 && /dry run/i.test(dry.stdout) && untouched.data.NIN === oldNin, dry.stderr.slice(0, 200));
    check('clean-up: the dry run lists the document without printing any number', dry.stdout.includes(legacy.id) && !dry.stdout.includes(oldNin) && !dry.stdout.includes(oldBvn));

    const applied = run('--apply');
    const cleaned = (await legacy.get()).data();
    const rawCleaned = JSON.stringify(cleaned);
    check('clean-up --apply: plain-text numbers are gone from the old entry', applied.status === 0 && !rawCleaned.includes(oldNin) && !rawCleaned.includes(oldBvn), applied.stderr.slice(0, 200));
    check('clean-up --apply: nothing is lost (numbers still readable from the encrypted copies)', decryptData(cleaned.nin.encrypted, cleaned.nin.iv) === oldNin && decryptData(cleaned.bvn.encrypted, cleaned.bvn.iv) === oldBvn && cleaned.data['First Name'] === 'Old');
    check('clean-up --apply: registry values removed from the match record', !rawCleaned.includes('08030000000') && cleaned.verificationDetails.matchDetails.firstName.matched === true);
    const cleanedCache = (await legacyCache.get()).data();
    check('clean-up --apply: old cached registry record cut down and given an expiry', cleanedCache.expiresAt && !('phoneNumber' in cleanedCache.verificationData) && cleanedCache.userEmail === undefined && cleanedCache.verificationData.firstName === 'OLD');

    const again = run('--apply');
    check('clean-up: a second run finds nothing left to do for these documents', again.status === 0 && !again.stdout.includes(legacy.id) && !again.stdout.includes(legacyCache.id));
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
