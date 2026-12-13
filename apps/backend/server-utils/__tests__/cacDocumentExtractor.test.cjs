const test = require('node:test');
const assert = require('node:assert/strict');
const {
  extractCACCompanyName,
  extractCACRegistrationNumber,
  extractCACRegistrationDate,
} = require('../cacDocumentExtractor.cjs');

const certificateText = `UNITY AND FAITH PEACE AND PROGRESS
FEDERAL REPUBLIC OF NIGERIA
CERTIFICATE OF INCORPORATION
OF A
PUBLIC COMPANY LIMITED BY SHARES
COMPANY REGISTRATION NO. 6971
The Registrar - General of Corporate Affairs Commission
hereby certifies that
NEM INSURANCE PLC
is this day incorporated under the
COMPANIES AND ALLIED MATTERS ACT 2020
as a public company limited by shares
Given under my hand at Abuja this 1st day of April, 1970`;

test('extracts CAC certificate fields without treating the document header as company name', () => {
  assert.equal(extractCACCompanyName(certificateText), 'NEM INSURANCE PLC');
  assert.equal(extractCACRegistrationNumber(certificateText), 'RC6971');
  assert.equal(extractCACRegistrationDate(certificateText), '01/04/1970');
});


test('older "I hereby certify that" certificates give the company, not the "limited by shares" heading', () => {
  const older = `CERTIFICATE OF INCORPORATION
OF A PRIVATE COMPANY LIMITED BY SHARES
RC 1234567
I hereby certify that
TEST COMPANY LTD
is this day incorporated under the Companies and Allied Matters Act 2020`;
  assert.equal(extractCACCompanyName(older), 'TEST COMPANY LTD');
  assert.equal(extractCACCompanyName('PRIVATE COMPANY LIMITED BY SHARES\nACME LIMITED'), 'ACME LIMITED');
});
