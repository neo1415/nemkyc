'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { validateRequestContentType } = require('../contentTypePolicy.cjs');

test('accepts browser-generated multipart bodies on the shared public upload route', () => {
  assert.equal(validateRequestContentType({
    method: 'POST',
    path: '/api/public/upload',
    contentType: 'multipart/form-data; boundary=----WebKitFormBoundary123'
  }), null);
});

test('accepts multipart bodies on the identity verification upload route', () => {
  assert.equal(validateRequestContentType({
    method: 'POST',
    path: '/api/identity/verify/secure-token/upload-document',
    contentType: 'multipart/form-data; boundary=test-boundary'
  }), null);
});

test('requires multipart content on upload routes', () => {
  assert.match(validateRequestContentType({
    method: 'POST', path: '/api/public/upload', contentType: 'application/json'
  }).message, /multipart\/form-data/);
});

test('continues to reject multipart bodies on JSON submission routes', () => {
  assert.match(validateRequestContentType({
    method: 'POST',
    path: '/api/submit-form',
    contentType: 'multipart/form-data; boundary=not-allowed'
  }).message, /application\/json/);
});

test('accepts JSON requests and bodyless methods', () => {
  assert.equal(validateRequestContentType({
    method: 'POST', path: '/api/submit-form', contentType: 'application/json; charset=utf-8'
  }), null);
  assert.equal(validateRequestContentType({ method: 'GET', path: '/health' }), null);
});

test('accepts multipart bodies on the "request more information" uploads, and only there', () => {
  const token = 'A'.repeat(43);
  for (const p of [`/api/public/info-requests/${token}/files`, '/api/my-info-requests/req123/files']) {
    assert.equal(validateRequestContentType({ method: 'POST', path: p, contentType: 'multipart/form-data; boundary=b' }), null);
  }
  assert.match(validateRequestContentType({
    method: 'POST', path: `/api/public/info-requests/${token}`, contentType: 'multipart/form-data; boundary=b',
  }).message, /application\/json/);
  assert.match(validateRequestContentType({
    method: 'POST', path: '/api/public/info-requests/short/files', contentType: 'multipart/form-data; boundary=b',
  }).message, /application\/json/);
});

test('support routes take JSON, or multipart when files come with the message, and nothing else', () => {
  const multipart = 'multipart/form-data; boundary=----x';
  for (const path of ['/api/public/support-tickets', '/api/support-tickets/NEM-T-1042/messages', '/api/support-tickets/mine/NEM-T-1042/messages']) {
    assert.equal(validateRequestContentType({ method: 'POST', path, contentType: multipart }), null, path);
    assert.equal(validateRequestContentType({ method: 'POST', path, contentType: 'application/json' }), null, path);
    assert.ok(validateRequestContentType({ method: 'POST', path, contentType: 'text/plain' }), path);
  }
  for (const path of ['/api/support-tickets/NEM-T-1042/status', '/api/support-tickets/NEM-T-1042/assign', '/api/support-tickets/x/messages']) {
    assert.match(validateRequestContentType({ method: 'POST', path, contentType: multipart }).message, /application\/json/, path);
  }
});
