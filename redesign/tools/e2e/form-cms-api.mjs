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
log('claims edits KYC (expect 403)', await api(U.claims, 'PUT', '/api/form-cms/individual-kyc/draft', { schema: (await api(U.comp, 'GET', '/api/form-cms/individual-kyc'))[1].draft.schema }));
const s = motor.draft.schema; s.sections[0].fields[0].helpText = 'As it appears on your policy';
log('claims saves motor draft', await api(U.claims, 'PUT', '/api/form-cms/motor-claim/draft', { schema: s, changeNote: 'help text', baseRevision: 1 }));
log('stale save (expect 409)', await api(U.claims, 'PUT', '/api/form-cms/motor-claim/draft', { schema: s, baseRevision: 7 }));
log('claims publishes (expect 403)', await api(U.claims, 'POST', '/api/form-cms/motor-claim/publish'));
log('public before publish (expect 404)', await api(null, 'GET', '/api/form-cms/public/motor-claim'));
log('admin publishes motor', await api(U.admin, 'POST', '/api/form-cms/motor-claim/publish', { changeNote: 'Migrated' }));
const [ps, pub] = await api(null, 'GET', '/api/form-cms/public/motor-claim'); console.log('public after publish'.padEnd(48), ps, 'rev', pub.revision, 'sourceRef stripped:', !JSON.stringify(pub).includes('sourceRef'));
log('validate empty answers', await api(U.cust, 'POST', '/api/form-cms/motor-claim/validate', { answers: {} }), '');
const [, v] = await api(U.cust, 'POST', '/api/form-cms/motor-claim/validate', { answers: {} }); console.log('  errors:', v.errors.length, v.errors.slice(0, 3).map(e => e.message));
// Retype a published key
const s2 = JSON.parse(JSON.stringify(pub.schema)); s2.sections[0].fields[0].type = 'number';
const [, d2] = await api(U.admin, 'PUT', '/api/form-cms/motor-claim/draft', { schema: s2 }); console.log('retype key -> issues:', d2.issues.filter(i => i.level === 'error').map(i => i.message.slice(0, 80)));
log('publish retyped (expect 422)', await api(U.admin, 'POST', '/api/form-cms/motor-claim/publish'));
// KYC two-person rule
const kyc = (await api(U.comp, 'GET', '/api/form-cms/individual-kyc'))[1].draft.schema;
log('compliance saves KYC', await api(U.comp, 'PUT', '/api/form-cms/individual-kyc/draft', { schema: kyc, baseRevision: 1 }));
log('admin publishes unapproved KYC (expect 422)', await api(U.admin, 'POST', '/api/form-cms/individual-kyc/publish'));
log('same person approves (expect 403)', await api(U.comp, 'POST', '/api/form-cms/individual-kyc/approve'));
log('admin approves', await api(U.admin, 'POST', '/api/form-cms/individual-kyc/approve'));
log('admin publishes approved KYC', await api(U.admin, 'POST', '/api/form-cms/individual-kyc/publish'));
log('bad id (expect 400)', await api(null, 'GET', '/api/form-cms/public/..%2Fx'));
