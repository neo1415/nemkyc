// L-11: every form type gets its own ticket prefix (none fall back to GEN), in the ABC-12345678 format.
// Emulators only: run with the backend env (see README).
if (!String(process.env.GCLOUD_PROJECT || process.env.PROJECT_ID).startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('Refusing to run: emulator hosts and a demo- project id are required.');
  process.exit(2);
}
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

const CASES = [
  ['Motor Claim', 'MOT'],
  ['Smart Artisan Protection Claim', 'SAP'],
  ['NEM Home Protection Claim', 'NHP'],
  ['Livestock Insurance Claim', 'LIV'],
  ['Contractors Plant & Machinery Claim', 'CPM'],
];

(async () => {
  const tag = Date.now();
  for (const [formType, prefix] of CASES) {
    const email = `ticket.${prefix.toLowerCase()}.${tag}@example.com`;
    const r = await fetch(`${API}/api/submit-form`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ formType, formData: { policyNumber: `POL-${tag}`, insuredName: 'Ticket Test', email }, guest: { name: 'Ticket Test', email } }),
    });
    const body = await r.json().catch(() => ({}));
    const ok = r.status === 201 && new RegExp(`^${prefix}-\\d{8}$`).test(body.ticketId || '');
    check(`L-11 ${formType} gets ${prefix}-########`, ok, `${r.status} ${body.ticketId || body.error || ''}`);
  }
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
