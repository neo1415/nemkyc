'use strict';

/**
 * Fake Datapro Nigeria NIN lookup: GET {base}/verifynin/?regNo={11-digit NIN}, header SERVICEID.
 *
 * What it checks, as the real service does (vendor sample in
 * .kiro/specs/identity-remediation/design.md, "Datapro API Integration"):
 *   - method GET and path exactly /verifynin/ (trailing slash included)
 *   - the SERVICEID header: missing or wrong -> HTTP 401 "Authorization failed"
 *   - regNo present and 11 digits: otherwise HTTP 400
 * Success: HTTP 200 { ResponseInfo: {ResponseCode "00", Parameter, Source "NIMC", Message
 * "Results Found", Timestamp}, ResponseData: {...} }.
 *
 * Failure bodies that the vendor sample does not show (not found, balance, codes 87/88 inside a
 * 200) are best guesses, marked "inferred" in the README; the first live call settles them.
 */

const { scenarioFor, dataproRecord, dataproTimestamp } = require('./fixtures.cjs');

function info(code, nin, message) {
  return { ResponseCode: code, Parameter: nin, Source: 'NIMC', Message: message, Timestamp: dataproTimestamp() };
}

function createDataproHandler({ serviceId, record }) {
  const attempts = new Map(); // nin -> count, for the "flaky" scenario

  return function handle(req, res, body, url) {
    const send = (status, payload, note) => {
      record({ provider: 'datapro', method: req.method, path: url.pathname, status, note });
      if (payload === undefined) return res.writeHead(status).end();
      const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(text);
    };

    if (req.method !== 'GET') return send(405, { Message: 'The requested resource does not support http method ' + req.method + '.' }, 'wrong method');
    if (url.pathname !== '/verifynin/') return send(404, { Message: 'No HTTP resource was found that matches the request URI.' }, 'wrong path');

    // Node lower-cases header names; the client sends "SERVICEID".
    const presented = req.headers.serviceid;
    if (!presented) return send(401, { ResponseInfo: info('401', '', 'Authorization failed: SERVICEID header missing') }, 'no SERVICEID');
    if (presented !== serviceId) return send(401, { ResponseInfo: info('401', '', 'Authorization failed') }, 'wrong SERVICEID');

    const nin = url.searchParams.get('regNo') || '';
    if (!/^\d{11}$/.test(nin)) return send(400, { ResponseInfo: info('400', nin, 'Bad request: regNo must be an 11-digit NIN') }, 'bad regNo');

    const scenario = scenarioFor(nin);
    switch (scenario) {
      case 'not_found':
        return send(200, { ResponseInfo: info('01', nin, 'No Record Found'), ResponseData: null }, scenario);
      case 'invalid_input':
        return send(400, { ResponseInfo: info('400', nin, 'Bad request') }, scenario);
      case 'insufficient_balance':
        return send(402, { ResponseInfo: info('02', nin, 'Insufficient wallet balance') }, scenario);
      case 'server_error':
        return send(503, '<html><body><h1>503 Service Unavailable</h1></body></html>', scenario);
      case 'timeout':
        record({ provider: 'datapro', method: req.method, path: url.pathname, status: 0, note: scenario });
        return undefined; // never answer; the client's timeout must fire
      case 'credentials_code':
        return send(200, { ResponseInfo: info('87', nin, 'Invalid Service ID'), ResponseData: null }, scenario);
      case 'network_code':
        return send(200, { ResponseInfo: info('88', nin, 'Network Error: upstream unreachable'), ResponseData: null }, scenario);
      case 'no_active_service':
        return send(200, { ResponseInfo: info('03', nin, 'No active service on this account'), ResponseData: null }, scenario);
      case 'empty_body':
        return send(200, '', scenario);
      case 'malformed_body':
        return send(200, '<html>Results Found</html>', scenario);
      case 'flaky': {
        const n = (attempts.get(nin) || 0) + 1;
        attempts.set(nin, n);
        if (n === 1) return send(502, '<html><body>502 Bad Gateway</body></html>', 'flaky: first try');
        break;
      }
      default:
        break;
    }
    return send(200, { ResponseInfo: info('00', nin, 'Results Found'), ResponseData: dataproRecord(nin) }, 'found');
  };
}

module.exports = { createDataproHandler };
