// Shared state across backend instances (audit P-08), against the local emulators. Starts two
// backends of its own (ports 3004 and 3005, shared counters on) and checks that:
//   - a request limit counts across both instances and survives a restart;
//   - the guest per-number lookup cap counts across both instances;
//   - a bulk verification job started on one instance can be watched and paused from the other,
//     and resumed there;
//   - a job whose server dies reads as paused (interrupted) and finishes when resumed elsewhere,
//     without verifying an entry twice.
// Fake data only (MOCK_IDENTITY_PROVIDERS=true). Run from the repo root:
//   node --env-file=<backend.env> redesign/tools/e2e/shared-state.cjs
const path = require('path');
const { spawn } = require('child_process');
const ROOT = process.cwd();
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { initializeApp } = req('firebase-admin/app');
const { getFirestore } = req('firebase-admin/firestore');
const { getAuth } = req('firebase-admin/auth');
const { encryptData } = require(path.join(ROOT, 'apps/backend/server-utils/encryption.cjs'));

if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
if (process.env.MOCK_IDENTITY_PROVIDERS !== 'true') {
  console.error('Refusing to run: MOCK_IDENTITY_PROVIDERS=true is required (no real identity lookups).');
  process.exit(2);
}

const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
const PW = 'Shared-State-Pass-1!';
const LOGS = process.env.SHARED_STATE_LOG_DIR || require('os').tmpdir();
initializeApp({ projectId: process.env.PROJECT_ID || process.env.GCLOUD_PROJECT });
const db = getFirestore();
const results = [];
const check = (name, ok, detail = '') => { results.push(Boolean(ok)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = String(Date.now()).slice(-7);

const servers = {};
async function start(port) {
  const fs = require('fs');
  const log = fs.openSync(path.join(LOGS, `shared-state-${port}.log`), 'a');
  const child = spawn(process.execPath, ['apps/backend/server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), SHARED_RATE_LIMITS: 'firestore', BULK_JOB_STALE_AFTER_MS: '3000' },
    stdio: ['ignore', log, log],
  });
  servers[port] = child;
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://localhost:${port}/health`)).ok) return; } catch { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`backend on ${port} did not start`);
}
function stop(port, signal = 'SIGTERM') {
  const child = servers[port];
  delete servers[port];
  return new Promise((resolve) => { child.once('exit', resolve); child.kill(signal); });
}

async function token(email, role) {
  const user = await getAuth().createUser({ email, password: PW });
  await db.collection('userroles').doc(user.uid).set({ email, role, name: email });
  const r = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW, returnSecureToken: true }),
  });
  return { uid: user.uid, idToken: (await r.json()).idToken };
}
async function call(port, method, url, { idToken, body } = {}) {
  const res = await fetch(`http://localhost:${port}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text, remaining: Number(res.headers.get('ratelimit-remaining')) };
}

const A = 3004, B = 3005;

async function makeList(owner, count) {
  const listId = (await db.collection('identity-lists').add({ name: `Shared state ${tag} (TEST)`, createdBy: owner.uid, listType: 'individual', totalEntries: count })).id;
  const batch = db.batch();
  for (let i = 0; i < count; i++) {
    const n = `4${tag}${String(i).padStart(3, '0')}`.slice(0, 11).padEnd(11, '1'); // never ends in 98/99
    batch.set(db.collection('identity-entries').doc(), {
      listId, status: 'pending', verificationType: 'NIN', email: `bulk.${tag}.${i}@example.com`,
      nin: encryptData(n), data: { firstName: 'Bulk', lastName: `Person${i}`, dateOfBirth: '1990-01-01' },
      createdAt: new Date(),
    });
  }
  await batch.commit();
  return listId;
}
const entryStatuses = async (listId) => (await db.collection('identity-entries').where('listId', '==', listId).get()).docs.map((d) => d.data());

async function waitFor(port, jobId, idToken, done, ms = 30000) {
  const until = Date.now() + ms;
  let last;
  while (Date.now() < until) {
    last = await call(port, 'GET', `/api/identity/bulk-verify/${jobId}/status`, { idToken });
    if (last.status === 200 && done(last.json)) return last.json;
    await sleep(300);
  }
  return last?.json;
}

(async () => {
  // Counts persist now: start from zero so repeated runs within the hour are not limited.
  const old = await db.collection('rate-limit-counters').get();
  await Promise.all(old.docs.map((d) => d.ref.delete()));
  await Promise.all([start(A), start(B)]);

  // ---- a request limit counts across instances and survives a restart ----
  {
    const r1 = await call(A, 'POST', '/api/public/guest-session', { body: {} });
    const r2 = await call(B, 'POST', '/api/public/guest-session', { body: {} });
    const r3 = await call(A, 'POST', '/api/public/guest-session', { body: {} });
    check('the guest-session limit counts on both instances', r2.remaining === r1.remaining - 1 && r3.remaining === r1.remaining - 2,
      `remaining ${r1.remaining}, ${r2.remaining}, ${r3.remaining}`);
    await stop(A);
    await start(A);
    const r4 = await call(A, 'POST', '/api/public/guest-session', { body: {} });
    check('the count survives a restart', r4.remaining === r1.remaining - 3, `remaining after restart ${r4.remaining}`);
  }

  // ---- the guest per-number cap counts across instances ----
  {
    const nin = `5${tag}000`.slice(0, 11).padEnd(11, '2');
    const statuses = [];
    for (let i = 0; i < 7; i++) {
      const r = await call(i % 2 ? B : A, 'POST', '/api/autofill/verify-nin', { body: { nin, match: { firstName: 'Ada', lastName: 'Obi' } } });
      statuses.push(r.status);
    }
    check('the 7th guest lookup of one number is refused, alternating instances', statuses.slice(0, 6).every((s) => s !== 429) && statuses[6] === 429,
      statuses.join(','));
  }

  const broker = await token(`shared.broker.${tag}@example.com`, 'broker');

  // ---- pause on the other instance, resume there ----
  {
    const listId = await makeList(broker, 24);
    const started = await call(A, 'POST', `/api/identity/lists/${listId}/bulk-verify`, { idToken: broker.idToken, body: { batchSize: 2 } });
    const jobId = started.json?.jobId;
    check('a bulk job starts on instance A', started.status === 202 && jobId, started.text.slice(0, 120));
    await sleep(800);
    const seen = await call(B, 'GET', `/api/identity/bulk-verify/${jobId}/status`, { idToken: broker.idToken });
    check('instance B reports the job A is running', seen.status === 200 && seen.json.status === 'running' && seen.json.processed > 0,
      `${seen.status} ${seen.json?.status} processed ${seen.json?.processed}`);
    const paused = await call(B, 'POST', `/api/identity/bulk-verify/${jobId}/pause`, { idToken: broker.idToken });
    check('instance B accepts the pause', paused.status === 200, paused.text.slice(0, 120));
    const afterPause = await waitFor(B, jobId, broker.idToken, (j) => j.status !== 'running', 15000);
    check('the runner on A stops and the job reads as paused (not as an error)', afterPause?.status === 'paused' && afterPause.processed < 24,
      `${afterPause?.status} processed ${afterPause?.processed} ${afterPause?.error || ''}`);
    const resumed = await call(B, 'POST', `/api/identity/bulk-verify/${jobId}/resume`, { idToken: broker.idToken });
    check('instance B resumes it', resumed.status === 200, resumed.text.slice(0, 120));
    const done = await waitFor(A, jobId, broker.idToken, (j) => j.status === 'completed' || j.status === 'error');
    check('the job completes and instance A reports it', done?.status === 'completed', `${done?.status} ${done?.error || ''}`);
    const left = (await entryStatuses(listId)).filter((e) => ['pending', 'link_sent'].includes(e.status)).length;
    check('no entry is left pending', left === 0, `${left} pending`);
  }

  // ---- the server dies mid-job: interrupted, then resumed elsewhere ----
  {
    const listId = await makeList(broker, 30);
    const started = await call(A, 'POST', `/api/identity/lists/${listId}/bulk-verify`, { idToken: broker.idToken, body: { batchSize: 2 } });
    const jobId = started.json?.jobId;
    await sleep(1200);
    await stop(A, 'SIGKILL');
    await sleep(3500); // BULK_JOB_STALE_AFTER_MS is 3000 for these servers
    const orphan = await call(B, 'GET', `/api/identity/bulk-verify/${jobId}/status`, { idToken: broker.idToken });
    check('a job whose server died reads as paused and interrupted', orphan.status === 200 && orphan.json.status === 'paused' && orphan.json.interrupted === true,
      `${orphan.status} ${orphan.json?.status} interrupted ${orphan.json?.interrupted}`);
    const stamp = (e) => String(e.updatedAt?.toMillis?.() ?? e.updatedAt);
    const before = await entryStatuses(listId);
    const doneBefore = new Map(before.filter((e) => !['pending', 'link_sent'].includes(e.status)).map((e) => [e.email, stamp(e)]));
    const resumed = await call(B, 'POST', `/api/identity/bulk-verify/${jobId}/resume`, { idToken: broker.idToken });
    check('it can be resumed on another instance', resumed.status === 200, resumed.text.slice(0, 120));
    const done = await waitFor(B, jobId, broker.idToken, (j) => j.status === 'completed' || j.status === 'error');
    check('the resumed job completes', done?.status === 'completed', `${done?.status} ${done?.error || ''}`);
    const after = await entryStatuses(listId);
    const reverified = after.filter((e) => doneBefore.has(e.email) && stamp(e) !== doneBefore.get(e.email));
    check('entries checked before the crash are not checked again', doneBefore.size > 0 && reverified.length === 0,
      `${doneBefore.size} checked before, ${reverified.length} checked again`);
    check('no entry is left pending', after.every((e) => !['pending', 'link_sent'].includes(e.status)));
    await start(A); // so the finally block has something to stop
  }
})().catch((e) => { console.error(e); results.push(false); })
  .finally(async () => {
    await Promise.all(Object.keys(servers).map((p) => stop(Number(p))));
    const passed = results.filter(Boolean).length;
    console.log(`${passed}/${results.length} passed`);
    process.exit(passed === results.length ? 0 : 1);
  });
