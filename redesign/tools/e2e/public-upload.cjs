// S-22: the anonymous upload checks a file's first bytes, not the type the browser declares.
// Emulators only: run with the backend env (see README).
const API = `http://localhost:${process.env.PORT || 3002}`;
const ORIGIN = process.env.FRONTEND_URL || 'http://localhost:5173';
if (!process.env.FIREBASE_STORAGE_EMULATOR_HOST) { console.error('Refusing: no storage emulator configured.'); process.exit(1); }

const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

async function upload(bytes, type, name, path = 'individual-kyc/id') {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type }), name);
  form.append('path', path);
  const r = await fetch(`${API}/api/public/upload`, { method: 'POST', headers: { Origin: ORIGIN }, body: form });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

(async () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const html = Buffer.from('<html><script>alert(document.cookie)</script></html>');

  let r = await upload(pdf, 'application/pdf', 'statement.pdf');
  check('a real PDF uploads', r.status === 201 && /^gs:\/\//.test(r.body.url || ''), `${r.status} ${JSON.stringify(r.body)}`);
  r = await upload(png, 'image/png', 'photo.png');
  check('a real PNG uploads', r.status === 201, String(r.status));
  r = await upload(html, 'image/png', 'photo.png');
  check('S-22 HTML declared as a PNG is refused', r.status === 400 && /does not look like/.test(r.body.error || ''), `${r.status} ${r.body.error}`);
  r = await upload(png, 'application/pdf', 'statement.pdf');
  check('S-22 a PNG declared as a PDF is refused', r.status === 400, String(r.status));
  r = await upload(html, 'text/html', 'page.html');
  check('a type outside the list is refused with a clear message', r.status === 400 && /PDF, Word document or image/.test(r.body.message || ''), `${r.status} ${r.body.message}`);
  r = await upload(Buffer.concat([pdf, Buffer.alloc(11 * 1024 * 1024)]), 'application/pdf', 'big.pdf');
  check('a file over 10 MB is refused with a clear message', r.status === 413 && /larger than 10 MB/.test(r.body.message || ''), `${r.status} ${r.body.message}`);
  r = await upload(pdf, 'application/pdf', 'statement.pdf', 'not-a-form/x');
  check('an unknown form folder is refused', r.status === 400, String(r.status));

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
