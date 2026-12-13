'use strict';

/**
 * The production provider clients against the local fakes (redesign/tools/fake-providers), which
 * speak each provider's real wire format. Nothing is mocked inside the clients: real HTTPS / gRPC,
 * real headers and bodies, real parsing, retries and error mapping. No internet.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const tls = require('tls');

const FAKES = path.resolve(__dirname, '../../../../redesign/tools/fake-providers/server.cjs');
const CLIENTS = {
  datapro: path.resolve(__dirname, '../dataproClient.cjs'),
  verifydata: path.resolve(__dirname, '../verifydataClient.cjs'),
};

let fakes;

/** A fresh copy of a client module that reads the given env (the clients read env at load). */
function freshClient(which, env) {
  const saved = {};
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  delete require.cache[CLIENTS[which]];
  const mod = require(CLIENTS[which]);
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  return mod;
}

const nin = (ending) => `700000000${ending}`; // 11 digits; the last two pick the fake's scenario
const rc = (ending) => `RC90000${ending}`;
const calls = (provider) => fakes.calls(provider).length;

test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wire-format-'));
  fakes = await require(FAKES).start({ dir, ports: { control: 0, datapro: 0, verifydata: 0, documentai: 0, gemini: 0 } });
  // NODE_EXTRA_CA_CERTS is only read at process start, so trust the fake's certificate here.
  https.globalAgent.options.ca = [...tls.rootCertificates, fs.readFileSync(fakes.env.NODE_EXTRA_CA_CERTS, 'utf8')];
});

test.after(async () => { if (fakes) await fakes.close(); });

const timing = { IDENTITY_PROVIDER_TIMEOUT_MS: '400', IDENTITY_PROVIDER_RETRY_DELAY_MS: '20' };
const datapro = () => freshClient('datapro', { ...timing, DATAPRO_API_URL: fakes.env.DATAPRO_API_URL, DATAPRO_SERVICE_ID: fakes.env.DATAPRO_SERVICE_ID });
const verifydata = () => freshClient('verifydata', { ...timing, VERIFYDATA_API_URL: fakes.env.VERIFYDATA_API_URL, VERIFYDATA_SECRET_KEY: fakes.env.VERIFYDATA_SECRET_KEY });

test('Datapro: a found NIN comes back mapped from the real response shape, billed once', async () => {
  fakes.reset();
  const r = await datapro().verifyNIN(nin('42'));
  assert.equal(r.success, true);
  assert.equal(r.cost, 100);
  assert.deepEqual(
    { firstName: r.data.firstName, middleName: r.data.middleName, lastName: r.data.lastName, gender: r.data.gender, dateOfBirth: r.data.dateOfBirth },
    { firstName: 'TEST', middleName: null, lastName: 'CUSTOMER', gender: 'Male', dateOfBirth: '01-Jan-1990' },
  );
  assert.equal(r.responseInfo.responseCode, '00');
  assert.equal(r.data.photo, undefined, 'photo is never carried forward');
  assert.equal(calls('datapro'), 1);
});

test('Datapro: wrong or missing SERVICEID is "provider rejected credentials", not a crash or "not found"', async () => {
  fakes.reset();
  const wrong = freshClient('datapro', { ...timing, DATAPRO_API_URL: fakes.env.DATAPRO_API_URL, DATAPRO_SERVICE_ID: 'WRONG-ID' });
  const r = await wrong.verifyNIN(nin('42'));
  assert.equal(r.errorCode, 'CREDENTIALS_REJECTED');
  assert.match(wrong.getTechnicalError(r.errorCode, r.details), /Provider rejected credentials/);
  assert.equal(wrong.getUserFriendlyError(r.errorCode), 'Verification service unavailable. Please contact support.');
  assert.equal(calls('datapro'), 1, 'a rejected key is not retried');
  const unset = freshClient('datapro', { ...timing, DATAPRO_API_URL: fakes.env.DATAPRO_API_URL, DATAPRO_SERVICE_ID: undefined });
  assert.equal((await unset.verifyNIN(nin('42'))).errorCode, 'NOT_CONFIGURED');
});

test('Datapro: every failure mode maps to the right code', async () => {
  const client = datapro();
  const cases = [
    ['01', 'NIN_NOT_FOUND', 1], // ResponseData null: used to be "invalid response" (a service error)
    ['02', 'BAD_REQUEST', 1],
    ['03', 'INSUFFICIENT_BALANCE', 1],
    ['04', 'SERVER_ERROR', 3],
    ['05', 'NETWORK_ERROR', 3],
    ['06', 'CREDENTIALS_REJECTED', 1], // ResponseCode 87 in a 200: used to tell customers "NIN not found"
    ['07', 'NETWORK_ERROR', 3], // ResponseCode 88 is retried
    ['08', 'INSUFFICIENT_BALANCE', 1], // "No active service" wording
    ['09', 'NIN_NOT_FOUND', 1],
    ['10', 'PARSE_ERROR', 1],
  ];
  for (const [ending, code, tries] of cases) {
    fakes.reset();
    const r = await client.verifyNIN(nin(ending));
    assert.equal(r.success, false, ending);
    assert.equal(r.errorCode, code, `NIN ending ${ending}`);
    assert.equal(r.cost, 0, `NIN ending ${ending} costs nothing`);
    assert.equal(calls('datapro'), tries, `NIN ending ${ending} tries`);
  }
  fakes.reset();
  const flaky = await client.verifyNIN(nin('11'));
  assert.equal(flaky.success, true, 'a 502 then 200 succeeds on the retry');
  assert.equal(calls('datapro'), 2);
});

test('VerifyData: a found company comes back mapped from the real response shape', async () => {
  fakes.reset();
  const r = await verifydata().verifyCAC(rc('42'));
  assert.equal(r.success, true);
  assert.deepEqual(r.data, { name: 'TEST COMPANY LTD', registrationNumber: 'RC9000042', companyStatus: 'Verified', registrationDate: '2010-01-01', typeOfEntity: 'PRIVATE_COMPANY_LIMITED_BY_SHARES' });
  assert.equal(calls('verifydata'), 1);
});

test('VerifyData: a wrong secret key (400 FF) is "provider rejected credentials"', async () => {
  fakes.reset();
  const wrong = freshClient('verifydata', { ...timing, VERIFYDATA_API_URL: fakes.env.VERIFYDATA_API_URL, VERIFYDATA_SECRET_KEY: 'sk_wrong' });
  const r = await wrong.verifyCAC(rc('42'));
  assert.equal(r.errorCode, 'CREDENTIALS_REJECTED');
  assert.match(wrong.getTechnicalError(r.errorCode, r.details), /Provider rejected credentials/);
  assert.equal(calls('verifydata'), 1);
});

test('VerifyData: every failure mode maps to the right code', async () => {
  const client = verifydata();
  const cases = [
    ['01', 'CAC_NOT_FOUND', 1],
    ['02', 'BAD_REQUEST', 1],
    ['03', 'INSUFFICIENT_BALANCE', 1],
    ['04', 'SERVER_ERROR', 3],
    ['05', 'NETWORK_ERROR', 3],
    ['06', 'CREDENTIALS_REJECTED', 1],
    ['07', 'CONTACT_ADMINISTRATOR', 1],
    ['08', 'NO_ACTIVE_SERVICE', 1],
    ['09', 'CAC_NOT_FOUND', 1],
    ['10', 'PARSE_ERROR', 1],
  ];
  for (const [ending, code, tries] of cases) {
    fakes.reset();
    const r = await client.verifyCAC(rc(ending));
    assert.equal(r.errorCode, code, `RC ending ${ending}`);
    assert.equal(calls('verifydata'), tries, `RC ending ${ending} tries`);
  }
  fakes.reset();
  assert.equal((await client.verifyCAC(rc('11'))).success, true);
  assert.equal(calls('verifydata'), 2);
});

test('autofill answers account problems with 503 ("try later"), not 422 ("check your number")', () => {
  const { getVerificationFailureStatus } = require('../../src/routes/verification.cjs');
  for (const code of ['CREDENTIALS_REJECTED', 'INSUFFICIENT_BALANCE', 'NO_ACTIVE_SERVICE', 'SERVER_ERROR', 'PARSE_ERROR']) {
    assert.equal(getVerificationFailureStatus(code), 503, code);
  }
  assert.equal(getVerificationFailureStatus('NIN_NOT_FOUND'), 422);
  assert.equal(getVerificationFailureStatus('PROVIDER_RATE_LIMITED'), 429);
});

test('the audit log keeps no registry personal data from a provider answer', () => {
  const { maskResponseData } = require('../../server-utils/auditLogger.cjs');
  const masked = maskResponseData({ success: true, data: { firstName: 'TEST', lastName: 'CUSTOMER', dateOfBirth: '01-Jan-1990', phoneNumber: '080', birthstate: 'LAGOS' } });
  assert.deepEqual(Object.values(masked.data), ['[REDACTED]', '[REDACTED]', '[REDACTED]', '[REDACTED]', '[REDACTED]']);
  // Datapro echoes the NIN back in ResponseInfo.Parameter; VerifyData echoes the RC number.
  const echoed = JSON.stringify(maskResponseData({
    responseInfo: { responseCode: '00', parameter: '76800032711', source: 'NIMC' },
    ResponseInfo: { Parameter: '76800032711' },
    data: { searchTerm: 'RC123456', name: 'TEST COMPANY LTD' },
  }));
  assert.doesNotMatch(echoed, /76800032711|RC123456/);
  assert.match(echoed, /NIMC/);
});

test('health: a rejected key on the last real lookup reads "rejected our credentials"', () => {
  const { decideProviderStatus, summariseHealth } = require('../../server-utils/healthMonitor.cjs');
  const up = decideProviderStatus('Datapro (NIN)', { reachable: true }, [{ errorCode: null }]);
  assert.equal(up.status, 'up');
  const rejected = decideProviderStatus('Datapro (NIN)', { reachable: true }, [{ errorCode: 'CREDENTIALS_REJECTED' }, { errorCode: null }]);
  assert.equal(rejected.status, 'down');
  assert.match(rejected.message, /rejected our credentials/);
  assert.equal(decideProviderStatus('X', { reachable: false, error: 'ECONNREFUSED' }, []).status, 'down');
  const outage = decideProviderStatus('X', { reachable: true }, [{ errorCode: 'SERVER_ERROR' }, { errorCode: 'NETWORK_ERROR' }, { errorCode: 'SERVER_ERROR' }]);
  assert.equal(outage.status, 'down');
  const summary = summariseHealth({ datapro: { service: 'datapro', ...rejected }, verifydata: { service: 'verifydata', ...up } });
  assert.equal(summary.status, 'down');
  assert.match(summary.message, /rejected our credentials/);
});

test('Document AI client: regional host for a non-US processor, override for tests', () => {
  const { documentAiClientOptions } = require('../../src/routes/documentAi.cjs');
  assert.deepEqual(documentAiClientOptions('k.json', 'us', {}), { keyFilename: 'k.json' });
  assert.deepEqual(documentAiClientOptions('k.json', 'eu', {}), { keyFilename: 'k.json', apiEndpoint: 'eu-documentai.googleapis.com' });
  assert.deepEqual(documentAiClientOptions('k.json', 'eu', { DOCUMENT_AI_API_ENDPOINT: '127.0.0.1:4613' }), { keyFilename: 'k.json', apiEndpoint: '127.0.0.1', port: 4613 });
});

test('Document AI: OCR text from a NIN slip with an empty middle name does not read the next label', () => {
  const { extractIndividualData } = require('../../src/routes/documentAi.cjs');
  const data = extractIndividualData({ text: 'Surname: CUSTOMER\nFirst Name: TEST\nMiddle Name:\nDate of Birth: 01/01/1990\nGender: Male' });
  assert.equal(data.middleName, '');
  assert.equal(data.firstName, 'TEST');
  assert.equal(data.lastName, 'CUSTOMER');
  assert.equal(data.dateOfBirth, '01/01/1990');
});

test('Document AI: the real client over gRPC, with its own signed credentials, against the fake', async () => {
  const { execFile } = require('child_process');
  const run = (env, content) => new Promise((resolve) => {
    const script = `
      const { DocumentProcessorServiceClient } = require('@google-cloud/documentai').v1;
      const { documentAiClientOptions, documentAiCallOptions } = require(${JSON.stringify(path.resolve(__dirname, '../../src/routes/documentAi.cjs'))});
      const c = new DocumentProcessorServiceClient(documentAiClientOptions(process.env.GOOGLE_APPLICATION_CREDENTIALS, process.env.DOCUMENT_AI_LOCATION));
      const name = 'projects/' + process.env.GOOGLE_CLOUD_PROJECT_ID + '/locations/' + process.env.DOCUMENT_AI_LOCATION + '/processors/' + process.env.DOCUMENT_AI_PROCESSOR_ID;
      c.processDocument({ name, rawDocument: { content: Buffer.from(process.argv[1], 'base64'), mimeType: 'application/pdf' } }, documentAiCallOptions())
        .then(([r]) => { console.log(JSON.stringify({ text: r.document.text, pages: r.document.pages.length })); process.exit(0); })
        .catch((e) => { console.log(JSON.stringify({ code: e.code })); process.exit(0); });`;
    execFile(process.execPath, ['-e', script, Buffer.from(content).toString('base64')], { cwd: path.resolve(__dirname, '../..'), env: { ...process.env, ...env }, timeout: 30000 },
      (err, stdout) => resolve(JSON.parse(String(stdout).trim().split('\n').pop() || '{}')));
  });
  const ok = await run(fakes.env, '%PDF-1.4 /Type /Page /Type /Page FAKE_DOCAI:individual');
  assert.equal(ok.pages, 2);
  assert.match(ok.text, /First Name: TEST/);
  // A key Google never issued: the fake checks the JWT signature, as Google does.
  const other = path.join(fakes.dir, 'other-sa.json');
  const sa = JSON.parse(fs.readFileSync(fakes.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
  const { privateKey } = require('crypto').generateKeyPairSync('rsa', { modulusLength: 2048 });
  fs.writeFileSync(other, JSON.stringify({ ...sa, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
  const rejected = await run({ ...fakes.env, GOOGLE_APPLICATION_CREDENTIALS: other }, '%PDF-1.4 /Type /Page');
  assert.equal(rejected.code, 16, 'UNAUTHENTICATED');
});

test('Document AI: a quota error fails at once (the library alone retried it for 10 minutes); an outage gets one more try', async () => {
  const { documentAiCallOptions } = require('../../src/routes/documentAi.cjs');
  const options = documentAiCallOptions({});
  assert.equal(options.timeout, 60000);
  assert.deepEqual(options.retry.retryCodes, [14]);
  assert.equal(options.retry.backoffSettings.maxRetries, 2);
  assert.equal(documentAiCallOptions({ DOCUMENT_AI_TIMEOUT_MS: '5000' }).timeout, 5000);

  const { execFile } = require('child_process');
  const run = (content) => new Promise((resolve) => {
    const script = `
      const { DocumentProcessorServiceClient } = require('@google-cloud/documentai').v1;
      const { documentAiClientOptions, documentAiCallOptions } = require(${JSON.stringify(path.resolve(__dirname, '../../src/routes/documentAi.cjs'))});
      const c = new DocumentProcessorServiceClient(documentAiClientOptions(process.env.GOOGLE_APPLICATION_CREDENTIALS, process.env.DOCUMENT_AI_LOCATION));
      const name = 'projects/' + process.env.GOOGLE_CLOUD_PROJECT_ID + '/locations/' + process.env.DOCUMENT_AI_LOCATION + '/processors/' + process.env.DOCUMENT_AI_PROCESSOR_ID;
      const t = Date.now();
      c.processDocument({ name, rawDocument: { content: Buffer.from(process.argv[1]), mimeType: 'application/pdf' } }, documentAiCallOptions())
        .then(() => console.log(JSON.stringify({ code: 0 })))
        .catch((e) => console.log(JSON.stringify({ code: e.code, ms: Date.now() - t })))
        .finally(() => process.exit(0));`;
    execFile(process.execPath, ['-e', script, content], { cwd: path.resolve(__dirname, '../..'), env: { ...process.env, ...fakes.env }, timeout: 30000 },
      (err, stdout) => resolve(JSON.parse(String(stdout).trim().split('\n').pop() || '{}')));
  });
  const docaiCalls = () => fakes.calls('documentai').length;
  let before = docaiCalls();
  const quota = await run('%PDF-1.4 /Type /Page FAKE_DOCAI:quota');
  assert.equal(quota.code, 8, 'RESOURCE_EXHAUSTED reaches the route, which answers 429');
  assert.equal(docaiCalls() - before, 1, 'not retried');
  assert.ok(quota.ms < 5000, `answered in ${quota.ms}ms`);
  before = docaiCalls();
  const down = await run('%PDF-1.4 /Type /Page FAKE_DOCAI:unavailable');
  assert.equal(down.code, 4, 'gax reports DEADLINE_EXCEEDED once the retries run out');
  assert.equal(docaiCalls() - before, 2, 'first try and one retry');
});

test('Document AI: each Google error gets the right status and customer message', () => {
  const { classifyDocumentAiError: classify } = require('../../src/routes/documentAi.cjs');
  assert.equal(classify({ code: 8, message: 'Quota exceeded' }).statusCode, 429);
  assert.equal(classify({ code: 3, message: 'file is corrupt' }).statusCode, 400);
  for (const code of [4, 14]) {
    const r = classify({ code, message: 'Exceeded maximum number of retries' });
    assert.equal(r.statusCode, 503, `code ${code}`);
    assert.match(r.customerMessage, /temporarily unavailable/);
  }
  assert.equal(classify({ code: 16, message: 'UNAUTHENTICATED' }).statusCode, 503);
  assert.equal(classify({ code: 7, message: 'Permission denied' }).statusCode, 503);
  assert.equal(classify(new Error('something else')).statusCode, 500);
});

test('Gemini fake: generateContent with a JSON schema returns JSON in the real envelope; a wrong key is API_KEY_INVALID', async () => {
  const post = (key, body) => new Promise((resolve, reject) => {
    const url = new URL(`${fakes.env.GEMINI_API_BASE_URL}/v1beta/models/gemini-2.5-flash:generateContent`);
    const req = https.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
  const body = {
    contents: [{ role: 'user', parts: [{ text: 'Build a form' }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { title: { type: 'STRING' }, fields: { type: 'ARRAY', items: { type: 'OBJECT', properties: { key: { type: 'STRING' }, required: { type: 'BOOLEAN' } } } } } } },
  };
  const ok = await post(fakes.env.GEMINI_API_KEY, body);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.candidates[0].finishReason, 'STOP');
  assert.deepEqual(JSON.parse(ok.body.candidates[0].content.parts[0].text), { title: 'example', fields: [{ key: 'example', required: true }] });
  assert.ok(ok.body.usageMetadata.totalTokenCount > 0);
  const bad = await post('wrong', body);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.details[0].reason, 'API_KEY_INVALID');
});
