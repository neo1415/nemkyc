'use strict';

/**
 * Local stand-ins for every paid provider the backend calls, speaking each provider's real wire
 * format so the PRODUCTION client code (request building, auth, parsing, error mapping, retries,
 * usage logging) runs unchanged. Nothing here talks to the internet.
 *
 *   Datapro (NIN)          HTTPS  127.0.0.1:4611   GET  /verifynin/?regNo=      header SERVICEID
 *   VerifyData (CAC)       HTTPS  127.0.0.1:4612   POST /api/ValidateRcNumber/Initiate  body secretKey
 *   Google Document AI     gRPC+TLS 127.0.0.1:4613 DocumentProcessorService/ProcessDocument
 *   Gemini                 HTTPS  127.0.0.1:4614   POST /v1beta/models/{model}:generateContent
 *   control                HTTP   127.0.0.1:4610   GET /calls  POST /reset  POST /gemini/next  GET /health
 *
 * The servers use a throwaway self-signed certificate; the backend trusts it through
 * NODE_EXTRA_CA_CERTS, exactly as it trusts a public CA in production (no TLS checks are turned off).
 *
 * Run alone:   node redesign/tools/fake-providers/server.cjs [--dir <state dir>]
 *   writes <dir>/fake-providers.env (the backend env overrides) and keeps running.
 * Or from a script:  const fakes = await require('./server.cjs').start({ dir });  ...  await fakes.close();
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { createDataproHandler } = require('./datapro.cjs');
const { createVerifydataHandler } = require('./verifydata.cjs');
const { createGeminiHandler } = require('./gemini.cjs');
const { startDocumentAi } = require('./documentai.cjs');

/** Dummy credentials in the real formats. They only work against these fakes. */
const DEFAULT_CREDENTIALS = Object.freeze({
  dataproServiceId: 'FAKE-DATAPRO-SERVICEID-0001',
  verifydataSecretKey: 'sk_fake_verifydata_0123456789abcdef',
  geminiApiKey: 'AIzaFAKE-gemini-key-000000000000000000',
  googleProjectId: 'fake-docai-project',
  documentAiLocation: 'eu',
  documentAiProcessorId: 'fakeprocessor0001',
});

function makeCertificate(dir) {
  const keyPath = path.join(dir, 'tls-key.pem');
  const certPath = path.join(dir, 'tls-cert.pem');
  if (!fs.existsSync(certPath)) {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' });
  }
  return { keyPath, certPath, key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
}

/** A service-account JSON shaped like the one Google issues, with a fresh local key. */
function makeServiceAccount(dir, projectId) {
  const file = path.join(dir, 'fake-google-service-account.json');
  if (!fs.existsSync(file)) {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const json = {
      type: 'service_account',
      project_id: projectId,
      private_key_id: crypto.randomBytes(20).toString('hex'),
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      client_email: `document-ai@${projectId}.iam.gserviceaccount.com`,
      client_id: '100000000000000000000',
      auth_uri: 'https://accounts.google.com/o/oauth2/auth',
      // Unused by the client (it signs its own JWT), but set so that nothing could reach Google.
      token_uri: 'https://127.0.0.1:9/token',
      auth_provider_x509_cert_url: 'https://www.googleapis.com/oauth2/v1/certs',
      client_x509_cert_url: `https://www.googleapis.com/robot/v1/metadata/x509/document-ai%40${projectId}.iam.gserviceaccount.com`,
      universe_domain: 'googleapis.com',
    };
    fs.writeFileSync(file, JSON.stringify(json, null, 2), { mode: 0o600 });
  }
  return { file, json: JSON.parse(fs.readFileSync(file, 'utf8')) };
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
  });
}

/**
 * @param {object} [options]
 * @param {string} [options.dir]   where the certificate, service account and env file go
 * @param {object} [options.ports] { control, datapro, verifydata, documentai, gemini }
 * @param {object} [options.credentials] overrides of DEFAULT_CREDENTIALS
 */
async function start(options = {}) {
  const dir = options.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'fake-providers-'));
  fs.mkdirSync(dir, { recursive: true });
  const ports = { control: 4610, datapro: 4611, verifydata: 4612, documentai: 4613, gemini: 4614, ...(options.ports || {}) };
  const creds = { ...DEFAULT_CREDENTIALS, ...(options.credentials || {}) };
  const tls = makeCertificate(dir);
  const serviceAccount = makeServiceAccount(dir, creds.googleProjectId);

  const calls = [];
  const record = (entry) => {
    calls.push({ at: new Date().toISOString(), ...entry });
    if (options.verbose) console.log(`[fake ${entry.provider}] ${entry.method} ${entry.path} -> ${entry.status} ${entry.note || ''}`);
  };

  const handlers = {
    datapro: createDataproHandler({ serviceId: creds.dataproServiceId, record }),
    verifydata: createVerifydataHandler({ secretKey: creds.verifydataSecretKey, record }),
    gemini: createGeminiHandler({ apiKey: creds.geminiApiKey, record }),
  };

  const servers = [];
  const httpsFor = (handler) => https.createServer({ key: tls.key, cert: tls.cert }, async (req, res) => {
    const body = await readBody(req);
    const url = new URL(req.url, 'https://127.0.0.1');
    try { handler(req, res, body, url); } catch (e) { res.writeHead(500).end(String(e && e.message)); }
  });

  for (const name of ['datapro', 'verifydata', 'gemini']) {
    const server = httpsFor(handlers[name]);
    ports[name] = await listen(server, ports[name]);
    servers.push(server);
  }

  const docai = await startDocumentAi({
    port: ports.documentai, key: tls.key, cert: tls.cert, serviceAccount: serviceAccount.json,
    projectId: creds.googleProjectId, location: creds.documentAiLocation, processorId: creds.documentAiProcessorId, record,
  });
  ports.documentai = docai.port;

  const control = http.createServer(async (req, res) => {
    const body = await readBody(req);
    const url = new URL(req.url, 'http://127.0.0.1');
    const json = (status, payload) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload));
    if (req.method === 'GET' && url.pathname === '/health') return json(200, { ok: true, ports });
    if (req.method === 'GET' && url.pathname === '/calls') {
      const provider = url.searchParams.get('provider');
      return json(200, provider ? calls.filter((c) => c.provider === provider) : calls);
    }
    if (req.method === 'POST' && url.pathname === '/reset') { calls.length = 0; return json(200, { ok: true }); }
    if (req.method === 'POST' && url.pathname === '/gemini/next') {
      try { handlers.gemini.queue(JSON.parse(body)); return json(200, { ok: true }); } catch { return json(400, { error: 'body must be JSON' }); }
    }
    return json(404, { error: 'not found' });
  });
  ports.control = await listen(control, ports.control);
  servers.push(control);

  const env = {
    // Datapro (NIN) and VerifyData (CAC)
    DATAPRO_API_URL: `https://127.0.0.1:${ports.datapro}`,
    DATAPRO_SERVICE_ID: creds.dataproServiceId,
    VERIFYDATA_API_URL: `https://127.0.0.1:${ports.verifydata}`,
    VERIFYDATA_SECRET_KEY: creds.verifydataSecretKey,
    // Google Document AI
    GOOGLE_APPLICATION_CREDENTIALS: serviceAccount.file,
    GOOGLE_CLOUD_PROJECT_ID: creds.googleProjectId,
    DOCUMENT_AI_LOCATION: creds.documentAiLocation,
    DOCUMENT_AI_PROCESSOR_ID: creds.documentAiProcessorId,
    DOCUMENT_AI_API_ENDPOINT: `127.0.0.1:${ports.documentai}`,
    // Gemini (for the form-builder adapter; see README)
    GEMINI_API_KEY: creds.geminiApiKey,
    GEMINI_API_BASE_URL: `https://127.0.0.1:${ports.gemini}`,
    // Trust the throwaway certificate, as production trusts the public CAs.
    NODE_EXTRA_CA_CERTS: tls.certPath,
    // gRPC (Document AI) reads its trusted roots from this file instead of Node's store.
    GRPC_DEFAULT_SSL_ROOTS_FILE_PATH: tls.certPath,
  };
  const envFile = path.join(dir, 'fake-providers.env');
  fs.writeFileSync(envFile, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');

  return {
    dir, ports, env, envFile, credentials: creds, serviceAccount: serviceAccount.json,
    controlUrl: `http://127.0.0.1:${ports.control}`,
    calls: (provider) => (provider ? calls.filter((c) => c.provider === provider) : calls.slice()),
    reset: () => { calls.length = 0; },
    queueGemini: (answer) => handlers.gemini.queue(answer),
    close: async () => {
      await Promise.all(servers.map((s) => new Promise((r) => { s.closeAllConnections?.(); s.close(() => r()); })));
      await docai.close();
    },
  };
}

module.exports = { start, DEFAULT_CREDENTIALS };

if (require.main === module) {
  const i = process.argv.indexOf('--dir');
  const dir = i > -1 ? path.resolve(process.argv[i + 1]) : path.join(os.tmpdir(), 'nem-fake-providers');
  start({ dir, verbose: true }).then((fakes) => {
    console.log(`Fake providers running. Backend overrides written to ${fakes.envFile}:`);
    console.log(fs.readFileSync(fakes.envFile, 'utf8'));
    console.log(`Control: ${fakes.controlUrl}/calls`);
  }).catch((e) => { console.error(e); process.exit(1); });
}
