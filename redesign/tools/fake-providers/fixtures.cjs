'use strict';

/**
 * Records and failure scenarios shared by the fake providers.
 *
 * The scenario is picked by the LAST TWO DIGITS of the number sent (NIN or RC number), so a tester
 * or a script chooses the outcome by the number it types. Every other ending is a normal success.
 *
 *   ..01  not found                 ..07  provider "network error" code (Datapro 88 / VerifyData BR)
 *   ..02  invalid input             ..08  no active service (VerifyData EE / Datapro code 03)
 *   ..03  insufficient balance      ..09  200 with an empty body
 *   ..04  5xx on every try          ..10  200 with a body that is not JSON
 *   ..05  no answer (timeout)       ..11  5xx on the first try, then success (retry path)
 *   ..06  provider "bad credentials" code inside a 200 body (Datapro ResponseCode 87)
 *
 * Wrong or missing credentials are not a scenario: they are checked on every request first.
 */

const SCENARIOS = Object.freeze({
  '01': 'not_found',
  '02': 'invalid_input',
  '03': 'insufficient_balance',
  '04': 'server_error',
  '05': 'timeout',
  '06': 'credentials_code',
  '07': 'network_code',
  '08': 'no_active_service',
  '09': 'empty_body',
  '10': 'malformed_body',
  '11': 'flaky',
});

function scenarioFor(number) {
  const digits = String(number || '').replace(/\D/g, '');
  return SCENARIOS[digits.slice(-2)] || 'success';
}

/** A tiny valid JPEG-looking base64 string, standing in for the photo and signature fields. */
const FAKE_IMAGE_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]).toString('base64');

/**
 * Datapro /verifynin/ ResponseData for a found NIN. Field names, casing and value formats follow
 * the vendor sample quoted in .kiro/specs/identity-remediation/design.md ("Datapro API Integration"):
 * PascalCase core fields, upper-case names, Gender "Male"/"Female", DateOfBirth "DD-Mon-YYYY",
 * lower-case birthdate/birthlga/birthstate/photo/signature/trackingId.
 *
 * Every found NIN is the same fictional person (matches MOCK_IDENTITY_PROVIDERS' record), so the
 * existing demo data keeps matching: Test Customer, born 1 January 1990, male.
 */
function dataproRecord(nin) {
  return {
    FirstName: 'TEST',
    MiddleName: null,
    LastName: 'CUSTOMER',
    Gender: 'Male',
    DateOfBirth: '01-Jan-1990',
    PhoneNumber: '08012345678',
    birthdate: '01/01/1990',
    birthlga: 'Ikeja',
    birthstate: 'LAGOS',
    photo: FAKE_IMAGE_BASE64,
    signature: FAKE_IMAGE_BASE64,
    trackingId: `1000${String(nin).slice(-8)}`,
  };
}

/** Datapro's "21/10/2018 8:36:12PM" timestamp style. */
function dataproTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  let h = date.getHours();
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${h}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${ampm}`;
}

/**
 * VerifyData ValidateRcNumber "data" for a found company. Shape from the vendor sample quoted in
 * .kiro/specs/identity-remediation/CAC_VERIFICATION_IMPLEMENTATION_PLAN.md: camelCase, ISO
 * timestamps, registrationDate "YYYY-MM-DD", companyStatus "Verified", typeOfEntity in
 * SCREAMING_SNAKE_CASE, the number echoed with its "RC" prefix.
 */
function verifydataRecord(rcNumber) {
  const digits = String(rcNumber).replace(/\D/g, '');
  const now = new Date();
  return {
    id: String(200000000 + Number(digits.slice(-8) || 0)),
    status: 'found',
    businessId: String(300000000 + Number(digits.slice(-8) || 0)),
    parentId: null,
    name: 'TEST COMPANY LTD',
    searchTerm: String(rcNumber),
    type: 'basic_company_check',
    isConsent: true,
    lastModifiedAt: now.toISOString(),
    createdAt: now.toISOString(),
    country: 'Nigeria',
    requestedAt: new Date(now.getTime() - 226).toISOString(),
    companyStatus: 'Verified',
    registrationNumber: `RC${digits}`,
    registrationDate: '2010-01-01',
    typeOfEntity: 'PRIVATE_COMPANY_LIMITED_BY_SHARES',
    natureOfBusiness: null,
    amlReport: null,
    adverseMediaReport: null,
  };
}

/** Text Document AI's OCR processor would return for the two document kinds the app reads. */
const OCR_TEXT = {
  // Same layout as a real CAC certificate's OCR text (see
  // apps/backend/server-utils/__tests__/cacDocumentExtractor.test.cjs), with a fictional company.
  cac: [
    'UNITY AND FAITH PEACE AND PROGRESS',
    'FEDERAL REPUBLIC OF NIGERIA',
    'CERTIFICATE OF INCORPORATION',
    'OF A',
    'PRIVATE COMPANY LIMITED BY SHARES',
    'COMPANY REGISTRATION NO. 1234567',
    'The Registrar - General of Corporate Affairs Commission',
    'hereby certifies that',
    'TEST COMPANY LTD',
    'is this day incorporated under the',
    'COMPANIES AND ALLIED MATTERS ACT 2020',
    'as a private company limited by shares',
    'Given under my hand at Abuja this 1st day of January, 2010',
  ].join('\n'),
  individual: [
    'FEDERAL REPUBLIC OF NIGERIA',
    'NATIONAL IDENTITY MANAGEMENT COMMISSION (NIMC)',
    'National Identification Number Slip',
    'Surname: CUSTOMER',
    'First Name: TEST',
    'Middle Name:',
    'Date of Birth: 01/01/1990',
    'Gender: Male',
    'NIN: 12345678912',
  ].join('\n'),
  naicom: [
    'NATIONAL INSURANCE COMMISSION',
    'CERTIFICATE OF REGISTRATION',
    'This is to certify that',
    'TEST INSURANCE BROKERS LIMITED',
    'has been registered as an Insurance Broker',
  ].join('\n'),
};

module.exports = {
  SCENARIOS,
  scenarioFor,
  dataproRecord,
  dataproTimestamp,
  verifydataRecord,
  OCR_TEXT,
  FAKE_IMAGE_BASE64,
};
