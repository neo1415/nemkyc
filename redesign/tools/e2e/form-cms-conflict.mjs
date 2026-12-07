const seed = JSON.parse(await (await import('node:fs')).promises.readFile(new URL('../.seed-output.json', import.meta.url), 'utf8'));
const B = 'http://localhost:3002';
const tokens = {};
async function token(email) {
  if (tokens[email]) return tokens[email];
  const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: seed.password, returnSecureToken: true }) });
  return (tokens[email] = (await r.json()).idToken);
}
async function api(who, method, url, body) {
  const headers = { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' };
  if (who) headers.Authorization = `Bearer ${await token(who)}`;
  const r = await fetch(B + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let j; try { j = await r.json(); } catch { j = null; }
  return [r.status, j];
}
const U = { claims: 'ngozi.adeyemi.claims@example.com', comp: 'fatima.bello.compliance@example.com', admin: 'ifeoma.chukwu.admin@example.com', cust: 'adaeze.okafor@example.com' };
const log = (name, [s, j], extra = '') => console.log(name.padEnd(48), s, extra || JSON.stringify(j).slice(0, 140));

log('list as customer (expect 403)', await api(U.cust, 'GET', '/api/form-cms'));
const [, list] = await api(U.claims, 'GET', '/api/form-cms'); console.log('claims sees', list.forms.length, 'forms; categories', [...new Set(list.forms.map(f => f.category))]);
const [, motor] = await api(U.claims, 'GET', '/api/form-cms/motor-claim'); console.log('motor draft rev', motor.draft.revision, 'issues', motor.issues.length);
const [, d] = await api(U.admin, 'GET', '/api/form-cms/fire-special-perils-claim');
const base = { baseRevision: d.def.draftRevision ?? undefined, baseSeq: d.def.draftSeq ?? 0 };
const sch = d.draft?.schema ?? d.published.schema;
const a = await api(U.admin, 'PUT', '/api/form-cms/fire-special-perils-claim/draft', { schema: { ...sch, title: sch.title + ' A' }, ...base });
log('editor A saves from base', a);
log('editor B saves from same base (expect 409)', await api(U.claims, 'PUT', '/api/form-cms/fire-special-perils-claim/draft', { schema: { ...sch, title: sch.title + ' B' }, ...base }));
log('editor A saves again with new seq', await api(U.admin, 'PUT', '/api/form-cms/fire-special-perils-claim/draft', { schema: sch, baseRevision: a[1].revision, baseSeq: a[1].seq }));
