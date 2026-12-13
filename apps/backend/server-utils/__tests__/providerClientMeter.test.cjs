'use strict';

// The Datapro and VerifyData clients report how many HTTP requests they really sent
// (`httpCalls`) and whether the lookup reached the provider (`reachedProvider`), which is what
// usage tracking counts. https.request is replaced, so nothing leaves this process.
const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');

const realRequest = https.request;

/** Replace https.request with scripted answers: a status/body pair, or an Error to fail with. */
function scriptHttps(answers) {
  const sent = [];
  https.request = (options, onResponse) => {
    const req = new EventEmitter();
    req.write = () => {};
    req.destroy = () => {};
    req.end = () => {
      sent.push(options);
      const answer = answers[Math.min(sent.length - 1, answers.length - 1)];
      setImmediate(() => {
        if (answer instanceof Error) return req.emit('error', answer);
        const res = new EventEmitter();
        res.statusCode = answer.status;
        onResponse(res);
        res.emit('data', JSON.stringify(answer.body));
        res.emit('end');
      });
    };
    return req;
  };
  return sent;
}

/** Load a client fresh with the given environment (its settings are read at load time). */
function loadClient(file, env) {
  Object.assign(process.env, env);
  const path = require.resolve(`../../server-services/${file}`);
  delete require.cache[path];
  return require(path);
}

const quiet = async (fn) => {
  const saved = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = () => {};
  try { return await fn(); } finally { Object.assign(console, saved); }
};

test.afterEach(() => { https.request = realRequest; });

const DATAPRO_OK = { ResponseInfo: { ResponseCode: '00' }, ResponseData: { FirstName: 'Ada', LastName: 'Obi' } };

test('Datapro: a bad number is refused before any request is sent', async () => {
  const { verifyNIN } = loadClient('dataproClient.cjs', { DATAPRO_SERVICE_ID: 'test-service' });
  const sent = scriptHttps([{ status: 200, body: DATAPRO_OK }]);
  const result = await quiet(() => verifyNIN('123'));
  assert.deepEqual([result.success, result.errorCode, result.httpCalls, result.reachedProvider], [false, 'INVALID_FORMAT', 0, false]);
  assert.equal(sent.length, 0);
});

test('Datapro: one answered request is one HTTP call; the price comes from the tariff', async () => {
  process.env.NIN_VERIFICATION_COST = '80';
  const { verifyNIN } = loadClient('dataproClient.cjs', { DATAPRO_SERVICE_ID: 'test-service' });
  const sent = scriptHttps([{ status: 200, body: DATAPRO_OK }]);
  const result = await quiet(() => verifyNIN('12345678901'));
  delete process.env.NIN_VERIFICATION_COST;
  assert.deepEqual([result.success, result.httpCalls, result.reachedProvider, result.cost], [true, 1, true, 80]);
  assert.equal(sent.length, 1);
});

test('Datapro: a network error then an answer is two HTTP calls in one lookup', async () => {
  const { verifyNIN } = loadClient('dataproClient.cjs', { DATAPRO_SERVICE_ID: 'test-service' });
  const sent = scriptHttps([new Error('socket hang up'), { status: 200, body: DATAPRO_OK }]);
  const result = await quiet(() => verifyNIN('12345678902'));
  assert.deepEqual([result.success, result.httpCalls, result.reachedProvider], [true, 2, true]);
  assert.equal(sent.length, 2);
});

test('Datapro: not configured is refused locally', async () => {
  delete process.env.DATAPRO_SERVICE_ID;
  const { verifyNIN } = loadClient('dataproClient.cjs', {});
  const sent = scriptHttps([{ status: 200, body: DATAPRO_OK }]);
  const result = await quiet(() => verifyNIN('12345678903'));
  assert.deepEqual([result.errorCode, result.httpCalls, result.reachedProvider], ['NOT_CONFIGURED', 0, false]);
  assert.equal(sent.length, 0);
});

test('VerifyData: no secret key is refused locally; with one, one answer is one HTTP call', async () => {
  delete process.env.VERIFYDATA_SECRET_KEY;
  let { verifyCAC } = loadClient('verifydataClient.cjs', {});
  let sent = scriptHttps([{ status: 200, body: {} }]);
  let result = await quiet(() => verifyCAC('RC123456'));
  assert.deepEqual([result.errorCode, result.httpCalls, result.reachedProvider], ['NOT_CONFIGURED', 0, false]);
  assert.equal(sent.length, 0);

  ({ verifyCAC } = loadClient('verifydataClient.cjs', { VERIFYDATA_SECRET_KEY: 'test-key' }));
  sent = scriptHttps([{ status: 400, body: { statusCode: 400, message: 'bad request' } }]);
  result = await quiet(() => verifyCAC('RC123456'));
  assert.equal(result.success, false);
  assert.deepEqual([result.httpCalls, result.reachedProvider], [1, true]);
  assert.equal(sent.length, 1);
  delete process.env.VERIFYDATA_SECRET_KEY;
});
