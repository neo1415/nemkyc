// S-21: failed sign-in exchanges are capped per network even when every attempt names a new email.
// Emulators only. Trips the limiter for 15 minutes: restart the backend before other auth e2e runs.
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('Refusing: no auth emulator configured.'); process.exit(1); }

const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

(async () => {
  const statuses = [];
  for (let i = 0; i < 55; i++) {
    const r = await fetch(`${API}/api/exchange-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ idToken: `not-a-token-${i}`, email: `rotating.${i}.${Date.now()}@example.com` }),
    });
    statuses.push(r.status);
  }
  const first429 = statuses.indexOf(429);
  check('bad tokens are refused, not accepted', statuses.slice(0, 10).every((s) => s >= 400 && s < 500 && s !== 429), statuses.slice(0, 10).join(','));
  check('S-21 changing the email does not get past the per-network ceiling', first429 > 0 && first429 <= 50, `first 429 at attempt ${first429 + 1}`);

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
