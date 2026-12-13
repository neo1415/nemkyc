'use strict';

/**
 * Fake VerifyData (villextra) CAC lookup: POST {base}/api/ValidateRcNumber/Initiate with JSON body
 * { rcNumber, secretKey }.
 *
 * What it checks, as the real service does (vendor sample in
 * .kiro/specs/identity-remediation/CAC_VERIFICATION_IMPLEMENTATION_PLAN.md):
 *   - method POST, path /api/ValidateRcNumber/Initiate, a JSON content type and a JSON body
 *   - secretKey in the BODY (not a header): missing or wrong -> HTTP 400 statusCode "FF"
 *   - rcNumber present
 * Success: HTTP 200 { success: true, statusCode: 200, message: "success", data: {...}, links: [] }.
 * Documented errors: HTTP 400 with statusCode FF (secret key), IB (balance), BR (contact
 * administrator), EE (no active service); HTTP 500 server error. "Not found" (HTTP 200,
 * success false) is inferred from the client code.
 */

const { scenarioFor, verifydataRecord } = require('./fixtures.cjs');

const PATH = '/api/ValidateRcNumber/Initiate';

function createVerifydataHandler({ secretKey, record }) {
  const attempts = new Map();

  return function handle(req, res, body, url) {
    const send = (status, payload, note) => {
      record({ provider: 'verifydata', method: req.method, path: url.pathname, status, note });
      const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(text);
    };
    const fail = (status, statusCode, message, note) => send(status, { success: false, statusCode, message, data: null }, note);

    if (req.method !== 'POST') return send(405, { message: 'Method Not Allowed' }, 'wrong method');
    if (url.pathname !== PATH) return send(404, { message: 'Not Found' }, 'wrong path');
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return send(415, { message: 'Unsupported Media Type' }, 'not JSON');

    let parsed;
    try { parsed = JSON.parse(body || ''); } catch { return fail(400, 400, 'Invalid request body', 'body not JSON'); }
    if (!parsed || typeof parsed !== 'object') return fail(400, 400, 'Invalid request body', 'body not an object');

    if (!parsed.secretKey) return fail(400, 'FF', 'Invalid secret key or not authorized', 'no secretKey');
    if (parsed.secretKey !== secretKey) return fail(400, 'FF', 'Invalid secret key or not authorized', 'wrong secretKey');

    const rcNumber = String(parsed.rcNumber || '').trim();
    if (!rcNumber) return fail(400, 400, 'rcNumber is required', 'no rcNumber');

    const scenario = scenarioFor(rcNumber);
    switch (scenario) {
      case 'not_found':
        return send(200, { success: false, statusCode: 404, message: 'No record found for the RC number supplied', data: null }, scenario);
      case 'invalid_input':
        return fail(400, 400, 'Invalid RC number supplied', scenario);
      case 'insufficient_balance':
        return fail(400, 'IB', 'Insufficient wallet balance', scenario);
      case 'server_error':
        return send(500, { success: false, statusCode: 500, message: 'An error occurred while processing your request' }, scenario);
      case 'timeout':
        record({ provider: 'verifydata', method: req.method, path: url.pathname, status: 0, note: scenario });
        return undefined;
      case 'credentials_code':
        return fail(400, 'FF', 'Invalid secret key or not authorized', scenario);
      case 'network_code':
        return fail(400, 'BR', 'Please contact the administrator', scenario);
      case 'no_active_service':
        return fail(400, 'EE', 'No active service', scenario);
      case 'empty_body':
        return send(200, '', scenario);
      case 'malformed_body':
        return send(200, '<html>success</html>', scenario);
      case 'flaky': {
        const n = (attempts.get(rcNumber) || 0) + 1;
        attempts.set(rcNumber, n);
        if (n === 1) return send(500, { success: false, statusCode: 500, message: 'An error occurred while processing your request' }, 'flaky: first try');
        break;
      }
      default:
        break;
    }
    return send(200, { success: true, statusCode: 200, message: 'success', data: verifydataRecord(rcNumber), links: [] }, 'found');
  };
}

module.exports = { createVerifydataHandler, PATH };
