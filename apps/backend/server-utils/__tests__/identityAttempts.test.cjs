// Customer identity link rules: audit L-05 (no lock-out after one failure), S-09 (typed number must
// equal a pre-loaded one) and L-08 (date and gender matching).
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../identityAttempts.cjs');
const { parseDate, matchFields } = require('../../server-services/dataproClient.cjs');

test('L-05: a failed try with tries left does not lock the link', () => {
  assert.equal(rules.statusAfterFailedAttempt(1), 'link_sent');
  assert.equal(rules.statusAfterFailedAttempt(2), 'link_sent');
  assert.equal(rules.statusAfterFailedAttempt(3), 'verification_failed');
  assert.equal(rules.isLockedOut({ status: 'link_sent', verificationAttempts: 2 }), false);
  assert.equal(rules.isLockedOut({ status: 'link_sent', verificationAttempts: 3 }), true);
  assert.equal(rules.isLockedOut({ status: 'failed', verificationAttempts: 0 }), true);
});

test('L-05: entries the old code locked after one failure can be retried', () => {
  assert.equal(rules.isLockedOut({ status: 'verification_failed', verificationAttempts: 1 }), false);
  assert.equal(rules.attemptsRemaining({ status: 'verification_failed', verificationAttempts: 1 }), 2);
});

test('S-09: typed and pre-loaded numbers are compared after tidying', () => {
  assert.equal(rules.sameIdentityNumber('NIN', '123 4567 8901', '12345678901'), true);
  assert.equal(rules.sameIdentityNumber('NIN', '12345678902', '12345678901'), false);
  assert.equal(rules.sameIdentityNumber('NIN', '', ''), false);
  assert.equal(rules.sameIdentityNumber('CAC', 'rc 1234567', '1234567'), true);
  assert.equal(rules.sameIdentityNumber('CAC', 'RC1234568', 'RC1234567'), false);
});

test('S-09: reads a pre-loaded number whether encrypted or plain', () => {
  const decrypt = (enc, iv) => `${enc}:${iv}`;
  assert.equal(rules.preloadedNumber({ encrypted: 'a', iv: 'b' }, decrypt), 'a:b');
  assert.equal(rules.preloadedNumber(' 12345678901 ', decrypt), '12345678901');
  assert.equal(rules.preloadedNumber(null, decrypt), null);
  assert.equal(rules.preloadedNumber({}, decrypt), null);
});

test('L-08: dates from spreadsheets and the registry compare equal', () => {
  assert.equal(parseDate('01-01-1990'), '1990-01-01');
  assert.equal(parseDate('1990-01-01'), '1990-01-01');
  assert.equal(parseDate('1990-01-01T00:00:00.000Z'), '1990-01-01');
  assert.equal(parseDate(32874), '1990-01-01');
  assert.equal(parseDate('32874'), '1990-01-01');
  assert.equal(parseDate('1990'), null);
});

test('L-08: a list without gender does not fail the customer; a wrong gender still does', () => {
  const registry = { firstName: 'Test', lastName: 'Customer', gender: 'Male', dateOfBirth: '01-01-1990' };
  assert.equal(matchFields(registry, { firstName: 'Test', lastName: 'Customer', dateOfBirth: '1990-01-01' }).matched, true);
  assert.equal(matchFields(registry, { firstName: 'Test', lastName: 'Customer', dateOfBirth: 32874, gender: 'M' }).matched, true);
  assert.deepEqual(matchFields(registry, { firstName: 'Test', lastName: 'Customer', dateOfBirth: '1990-01-01', gender: 'F' }).failedFields, ['Gender']);
});

test('a provider outage does not use up a try; a wrong number does', () => {
  assert.equal(rules.isServiceFailure({ success: false, errorCode: 'NETWORK_ERROR', failedFields: [] }), true);
  assert.equal(rules.isServiceFailure({ success: false, errorCode: 'INSUFFICIENT_BALANCE' }), true);
  assert.equal(rules.isServiceFailure({ success: false, errorCode: 'NIN_NOT_FOUND' }), false);
  assert.equal(rules.isServiceFailure({ success: false, failedFields: ['First Name'] }), false);
  assert.equal(rules.isServiceFailure({ success: true }), false);
  assert.equal(rules.isServiceFailure({ success: false, message: 'no code' }), false);
});

test('the public failure message never names the mismatched details', () => {
  const msg = rules.customerFailureMessage('NIN', { success: false, failedFields: ['First Name', 'Date of Birth'] });
  assert.doesNotMatch(msg, /first name|date of birth/i);
  assert.match(rules.customerFailureMessage('NIN', { success: false, errorCode: 'NETWORK_ERROR' }), /not been counted/);
  assert.match(rules.customerFailureMessage('CAC', { success: false, errorCode: 'CAC_NOT_FOUND' }), /RC number/);
});
