'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadApp } = require('./helpers/loadApp.cjs');

// Source-level assertions read every backend module so they keep working while server.js is split.
function backendSource() {
  const root = path.resolve(__dirname, '../..');
  const files = [path.join(root, 'server.js')];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(cjs|js)$/.test(entry.name)) files.push(full);
    }
  };
  walk(path.join(root, 'src'));
  return files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
}

const source = backendSource();
const { app, routes, find } = loadApp();

function assertPolicy(method, routePath, { roles = [] } = {}) {
  const route = find(method, routePath);
  assert.ok(route, `${method} ${routePath} is not registered`);
  assert.ok(route.names.includes('requireAuth'), `${method} ${routePath} lacks requireAuth (${route.names.join(', ')})`);
  for (const role of roles) {
    assert.ok(route.roles.includes(role), `${method} ${routePath} does not require role "${role}" (${route.roles.join(', ')})`);
  }
}

test('no route is registered twice (Express keeps the first, the second is dead code)', () => {
  const seen = new Set();
  for (const r of routes) {
    for (const m of r.methods) {
      const key = `${m} ${r.path}`;
      assert.ok(!seen.has(key), `${key} is registered more than once`);
      seen.add(key);
    }
  }
});

test('sensitive routes require server-side authorization', () => {
  assertPolicy('GET', '/api/users', { roles: ['super admin'] });
  assertPolicy('DELETE', '/api/users/:userId', { roles: ['super admin'] });
  assertPolicy('PUT', '/api/users/:userId/role', { roles: ['super admin'] });
  assertPolicy('PATCH', '/api/users/:userId/role', { roles: ['super admin'] });
  assertPolicy('POST', '/api/forms/multiple', { roles: ['claims'] });
  assertPolicy('PUT', '/api/forms/:collection/:id/status', { roles: ['claims'] });
  // Information requests: staff routes need a staff role; the handler checks the submission type.
  assertPolicy('GET', '/api/info-requests/:collection/:id/fields', { roles: ['claims'] });
  assertPolicy('POST', '/api/info-requests/:collection/:id', { roles: ['claims'] });
  assertPolicy('POST', '/api/info-requests/item/:requestId/cancel', { roles: ['claims'] });
  assertPolicy('POST', '/api/info-requests/item/:requestId/remind', { roles: ['claims'] });
  assertPolicy('GET', '/api/info-requests/item/:requestId/files/:fileId', { roles: ['claims'] });
  assertPolicy('GET', '/api/my-info-requests/:requestId');
  assertPolicy('POST', '/api/my-info-requests/:requestId');
  assertPolicy('DELETE', '/api/forms/:collectionName/:formId', { roles: ['admin', 'super admin'] });
  // Customers may log their own downloads; the handler checks ownership (pdfDownloadLog.test.cjs).
  assertPolicy('POST', '/api/pdf/download');
  assertPolicy('POST', '/api/check-birthdays', { roles: ['super admin'] });
  assertPolicy('POST', '/api/test-birthday-email', { roles: ['super admin'] });
  assertPolicy('GET', '/api/auth/mfa-status/:uid');
  assertPolicy('DELETE', '/api/users/:userId/mfa', { roles: ['super admin'] });
  assertPolicy('GET', '/api/forms/:collection/:id');
  assertPolicy('GET', '/api/forms/:collection/:id/documents/:field');
  assertPolicy('POST', '/api/claims/:collection/:id/transition', { roles: ['claims'] });
  assertPolicy('POST', '/api/claims/:collection/:id/offer/:version/accept');
  assertPolicy('POST', '/api/claims/:collection/:id/offer/:version/query');
  assertPolicy('POST', '/api/claims/:collection/:id/documents/:key');
});

test('the old custom-token login and MFA routes are gone (audit S-04)', () => {
  assert.equal(find('POST', '/api/login'), null);
  assert.ok(!app._router.stack.some((l) => l.regexp && l.regexp.source.includes('verify-mfa')));
});

test('guest submissions never create an account, never answer 409, and never downgrade a credentialed request', () => {
  const route = find('POST', '/api/submit-form');
  assert.ok(route, 'POST /api/submit-form is registered');
  assert.ok(route.names.includes('requireAuthOrGuest'), route.names.join(', '));
  assert.ok(source.includes("if (!hasCredentials && guest && typeof guest === 'object')"));
  // Audit L-01: no account at submit, no registration wall, no "does this email have an account" oracle.
  assert.ok(!source.includes('ACCOUNT_EXISTS'));
  assert.ok(!source.includes('provisionGuestAccount'));
  assert.ok(!find('POST', '/api/public/account-status'));
  // The only createUser for a guest sits behind the emailed link (src/lib/guestSubmissions.cjs).
  assert.ok(find('POST', '/api/public/guest-account'));
  assert.ok(find('POST', '/api/public/guest-account/confirm'));
});

test('sessions are opaque ids, never the Firebase uid', () => {
  assert.ok(!source.includes("res.cookie('__session', uid"));
  assert.ok(!source.includes('sessionToken: uid'));
  assert.ok(source.includes("db.collection('sessions').doc(hashSessionId(sessionId))"));
  assert.ok(source.includes('const session = await resolveSession(sessionToken);'));
  assert.ok(!source.includes("db.collection('userroles').doc(sessionToken)"));
  const logout = find('POST', '/api/logout');
  assert.ok(logout, 'POST /api/logout is registered');
});

test('rate limiters are registered before the routes they protect', () => {
  const stack = app._router.stack;
  const firstRoute = stack.findIndex((l) => l.route);
  const wanted = ['api\\/exchange-token', 'api\\/register', '^\\/api\\/?(?=\\/|$)'];
  const limiterLayers = stack
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => !l.route && l.regexp && wanted.some((w) => l.regexp.source.includes(w)));
  assert.ok(limiterLayers.length >= wanted.length, `expected path-scoped limiters for ${wanted.join(', ')}`);
  for (const { i } of limiterLayers) {
    assert.ok(i < firstRoute, `limiter layer at index ${i} is registered after the first route (index ${firstRoute}) and never runs`);
  }
});

test('document downloads proxy only files referenced by an authorized submission', () => {
  // The file comes from the authorized record only (Form CMS records keep answers under `answers`).
  assert.ok(source.includes('let stored = submissionData[field] !== undefined ? submissionData[field] : (isCmsSubmissionCollection(collection) && submissionData.answers ? submissionData.answers[field] : undefined);'));
  assert.ok(source.includes('return streamSubmissionObject(res, stored, staffAccess);'));
  assert.ok(source.includes('resolveManagedStorageObject(storedValue, bucket.name)'));
  assert.ok(source.includes('if (!staffAccess && !ALLOWED_PUBLIC_UPLOAD_ROOTS.has(objectRoot))'));
  assert.ok(source.includes('const staffAccess = staffCanAccessCollection(req.user, collection);'));
  assert.ok(source.includes('if (!staffAccess) {'));
  assert.ok(source.includes("'Content-Disposition': `attachment; filename=\"${safeName}\"`"));
  assert.ok(source.includes("'Cache-Control': 'private, no-store, max-age=0'"));
});

test('customer submissions are account-bound by server-derived identity', () => {
  assert.ok(!source.includes('allowPublicKycCddSubmission'));
  assert.ok(!source.includes('isGuestPublicSubmission'));
  assert.ok(source.includes('const userUid = req.user?.uid || null'));
  assert.ok(source.includes('submittedByUid: userUid'));
  assert.ok(source.includes('const rawEmail = req.user?.email || userDetails.email'));
});

test('costly and upload endpoints are rate limited', () => {
  assert.match(source, /app\.post\('\/api\/document-ai\/process',\s*optionalAuth,\s*guestProtection\.requireHumanCheck,\s*guestProtection\.documentReadLimiter/);
  assert.ok(source.includes("app.post('/api/verify/cac', requireAuth, requireAdmin, verificationRateLimiter"));
  for (const [route, field] of [['verify-nin', 'nin'], ['verify-cac', 'rc_number']]) {
    const pattern = new RegExp(`app\\.post\\('/api/autofill/${route}',\\s*optionalAuth,\\s*guestProtection\\.requireHumanCheck,\\s*guestProtection\\.identityMatchResponse\\('(NIN|CAC)'\\),\\s*guestProtection\\.identityLookupLimiter,\\s*guestProtection\\.perIdentityLimiter\\('${field}'\\),\\s*guestProtection\\.guestDailyCap`);
    assert.match(source, pattern, route);
  }
  assert.ok(source.includes("app.post('/api/public/upload', publicUploadLimiter"));
  assert.ok(source.includes("app.post('/api/submit-form', publicFormSubmissionLimiter, guestProvisionLimiter, requireAuthOrGuest"));
  assert.ok(source.includes("upload.single('file')"));
});

test('new customer uploads do not mint permanent Firebase bearer URLs', () => {
  const start = source.indexOf("app.post('/api/public/upload'");
  const end = source.indexOf("app.post('/api/submit-form'", start);
  const uploadRoute = source.slice(start, end);
  assert.ok(uploadRoute.includes('gs://${bucket.name}/${objectName}'));
  assert.ok(!uploadRoute.includes('firebaseStorageDownloadTokens'));
});

test('deprecated submission endpoints cannot write data', () => {
  const legacy = [
    'submit-kyc-individual', 'submit-kyc-corporate', 'submit-cdd-individual',
    'submit-cdd-corporate', 'submit-cdd-agents', 'submit-cdd-brokers',
    'submit-cdd-partners', 'submit-claim-motor', 'submit-claim-fire',
    'submit-claim-burglary', 'submit-claim-all-risk',
  ];
  const start = source.indexOf('for (const retiredPath of [');
  const end = source.indexOf('app.post(retiredPath, rejectDeprecatedSubmissionRoute);', start);
  assert.ok(start > -1 && end > start, 'retired routes are registered with the 410 handler only');
  const retired = source.slice(start, end);
  for (const route of legacy) {
    assert.ok(retired.includes(`'/${route}'`), route);
  }
  // The old handler that wrote submissions is gone, so nothing can be reattached to these paths.
  assert.ok(!source.includes('handleFormSubmission'));
});

test('production CSRF configuration fails closed', () => {
  assert.ok(source.includes("process.env.NODE_ENV === 'production' && !process.env.CSRF_SECRET"));
  assert.ok(!source.includes("'your-csrf-secret-key-change-in-production'"));
});

test('no route lets a request skip the provider with a demoMode flag (only MOCK_IDENTITY_PROVIDERS, set by the operator, can)', () => {
  assert.ok(!/req\.body\.demoMode|\{[^}]*\bdemoMode\b[^}]*\}\s*=\s*req\.body|demoMode\s*\?/.test(source), 'a request-body demoMode switch is back');
});

test('production CORS does not trust localhost origins (the session cookie is SameSite=None)', () => {
  const { execFileSync } = require('node:child_process');
  const corsPath = path.resolve(__dirname, '../../src/config/cors.cjs');
  const list = (env) => JSON.parse(execFileSync(process.execPath, ['-e',
    `process.stdout.write(JSON.stringify(require(${JSON.stringify(corsPath)}).allowedOrigins))`,
  ], { env: { ...process.env, NODE_ENV: env, ADDITIONAL_ALLOWED_ORIGINS: '' } }).toString());
  const production = list('production');
  assert.ok(production.includes('https://nemforms.com'));
  assert.equal(production.filter((o) => o.startsWith('http://localhost')).length, 0, production.join(', '));
  assert.ok(list('development').includes('http://localhost:8080'));
});

test('the identity-link CAC upload checks file bytes and keeps the browser file name out of the storage path', () => {
  const start = source.indexOf("app.post('/api/identity/verify/:token/upload-document'");
  assert.ok(start >= 0);
  const handler = source.slice(start, start + 6000);
  assert.match(handler, /verifiedFileType\(file\.buffer, file\.mimetype\)/);
  assert.match(handler, /\$\{documentId\}_\$\{safeName\}/);
  assert.doesNotMatch(handler, /\$\{documentId\}_\$\{file\.originalname\}/);
});
