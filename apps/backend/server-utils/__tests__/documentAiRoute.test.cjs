'use strict';

// Document AI end to end with a stand-in Google client (no credentials exist here and nothing is
// sent to Google): request -> processDocument -> extracted data -> exactly one usage row per call.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const registerDocumentAi = require('../../src/routes/documentAi.cjs');
const { createGuestProtection } = require('../../src/middleware/guestProtection.cjs');
const { resolveGoogleCredentialsPath } = require('../googleCredentials.cjs');
const docAi = require('../documentAiUsage.cjs');
const attribution = require('../usageAttribution.cjs');
const { createFakeFirestore } = require('./helpers/fakeFirestore.cjs');

const pass = (req, res, next) => next();
const NIN_SLIP = [
  'FEDERAL REPUBLIC OF NIGERIA',
  'NATIONAL IDENTITY MANAGEMENT SYSTEM',
  'Surname: OBI',
  'First Name: ADA',
  'Date of Birth: 01 JAN 1990',
  'NIN: 12345678901',
].join('\n');

function fakeGoogleClient(answer) {
  const calls = [];
  return {
    calls,
    async processDocument(request) {
      calls.push(request);
      return answer(request);
    },
  };
}

async function startApp({ client, createDocumentAiClient } = {}) {
  const db = createFakeFirestore();
  const guestProtection = createGuestProtection({ rateLimit: () => pass, secret: 'test-secret' });
  guestProtection.documentReadLimiter = pass;
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  const optionalAuth = (req, res, next) => {
    if (req.headers['x-test-user']) req.user = JSON.parse(req.headers['x-test-user']);
    next();
  };
  let created = 0;
  registerDocumentAi(app, {
    db,
    guestProtection,
    optionalAuth,
    createDocumentAiClient: createDocumentAiClient || (() => { created++; return client; }),
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (body, headers = {}) => {
    const saved = { log: console.log, error: console.error };
    console.log = console.error = () => {};
    try {
      const response = await fetch(`${base}/api/document-ai/process`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    } finally { Object.assign(console, saved); }
  };
  return { db, guestProtection, post, created: () => created, close: () => new Promise((r) => server.close(r)) };
}

const pdf = { content: Buffer.from('%PDF-1.4 test').toString('base64'), mimeType: 'application/pdf' };

test('a guest uploads a NIN slip: text is extracted and one usage row records 2 pages and the guest session', async () => {
  process.env.DOCUMENT_AI_COST_PER_PAGE = '1.5';
  const client = fakeGoogleClient(() => [{ document: { text: NIN_SLIP, pages: [{}, {}], entities: [] } }]);
  const t = await startApp({ client });
  try {
    const { token } = t.guestProtection.issueGuestSession();
    const res = await t.post({ document: pdf, documentType: 'individual' }, { 'x-guest-session': token });
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(client.calls.length, 1);
    // The processor and the raw bytes reach the client as Google expects them.
    assert.match(client.calls[0].name, /^projects\/.+\/locations\/.+\/processors\/.+$/);
    assert.equal(client.calls[0].rawDocument.mimeType, 'application/pdf');
    assert.ok(Buffer.isBuffer(client.calls[0].rawDocument.content));

    const rows = t.db.rows('document-ai-usage');
    assert.equal(rows.length, 1);
    assert.deepEqual(
      [rows[0].pages, rows[0].success, rows[0].cost, rows[0].documentType, rows[0].actorType],
      [2, true, 3, 'individual', 'guest'],
    );
    assert.equal(rows[0].guestSessionId, t.guestProtection.guestSessionIdOf({ headers: { 'x-guest-session': token } }));
    assert.equal(docAi.summariseDocumentAi(rows).pages, 2);
  } finally {
    delete process.env.DOCUMENT_AI_COST_PER_PAGE;
    await t.close();
  }
});

test('signed in: the row is credited to the account; no price configured means cost is unknown, not invented', async () => {
  const client = fakeGoogleClient(() => [{ document: { text: 'CERTIFICATE OF INCORPORATION\nRC 123456\nOBI TRADERS LIMITED', pages: [{}] } }]);
  const t = await startApp({ client });
  try {
    const user = { uid: 'u-7', email: 'broker@example.com', name: 'Broker Seven' };
    const res = await t.post({ document: pdf, documentType: 'cac' }, { 'x-test-user': JSON.stringify(user) });
    assert.equal(res.status, 200);
    const [row] = t.db.rows('document-ai-usage');
    assert.deepEqual([row.userId, row.userEmail, row.cost], ['u-7', 'broker@example.com', null]);
    assert.equal(attribution.usageDisplayName(row), 'Broker Seven');
  } finally { await t.close(); }
});

test('Google rejects the file: one failed row with 0 pages and the error code, and a 400 for the customer', async () => {
  const client = fakeGoogleClient(() => { const e = new Error('3 INVALID_ARGUMENT: Unsupported input file format.'); e.code = 3; throw e; });
  const t = await startApp({ client });
  try {
    const res = await t.post({ document: pdf, documentType: 'individual' });
    assert.equal(res.status, 400);
    const rows = t.db.rows('document-ai-usage');
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].success, rows[0].pages, rows[0].errorCode], [false, 0, '3']);
  } finally { await t.close(); }
});

test('a request we reject ourselves never builds a client and writes no row', async () => {
  const client = fakeGoogleClient(() => { throw new Error('must not be called'); });
  const t = await startApp({ client });
  try {
    assert.equal((await t.post({ document: { content: 'abc' }, documentType: 'individual' })).status, 400);
    assert.equal((await t.post({ document: pdf, documentType: 'passport' })).status, 400);
    assert.equal(t.created(), 0);
    assert.equal(client.calls.length, 0);
    assert.equal(t.db.rows('document-ai-usage').length, 0);
  } finally { await t.close(); }
});

test('no Google credentials on the server: 503 with a plain message, nothing sent, no row', async () => {
  const t = await startApp({
    createDocumentAiClient: () => resolveGoogleCredentialsPath({ configuredPath: '/nonexistent/creds.json', inlineCredentials: '' }),
  });
  try {
    const res = await t.post({ document: pdf, documentType: 'individual' });
    assert.equal(res.status, 503);
    assert.match(res.body.message, /temporarily unavailable/);
    assert.equal(t.db.rows('document-ai-usage').length, 0);
  } finally { await t.close(); }
});

test('the processor name comes from the environment', () => {
  assert.equal(
    registerDocumentAi.processorName({ GOOGLE_CLOUD_PROJECT_ID: 'p', DOCUMENT_AI_LOCATION: 'eu', DOCUMENT_AI_PROCESSOR_ID: 'abc' }),
    'projects/p/locations/eu/processors/abc',
  );
});
