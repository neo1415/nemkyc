'use strict';

// Audit S-08: the server decides "verified", and the matcher fails closed.

const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateSimilarity, datesMatch, matchCACData, matchNINData, toCalendarDay } = require('../../src/lib/identityMatch.cjs');
const { checkSubmissionIdentity, identityKindFor, withServerIdentityDecision } = require('../../src/lib/submissionIdentity.cjs');

const REGISTRY_NIN = { firstName: 'Adaeze', middleName: 'Ngozi', lastName: 'Okafor', birthdate: '21-05-1990', gender: 'F' };
const ADAEZE = { firstName: 'Adaeze', lastName: 'Okafor', dateOfBirth: '1990-05-21', gender: 'Female' };
const REGISTRY_CAC = { name: 'NEM INSURANCE PUBLIC LIMITED COMPANY', registrationDate: '01-01-1970' };

// ---------- the matcher fails closed ----------

test('a missing or unreadable date is never a match', () => {
  assert.equal(datesMatch('1990-05-21', '21-05-1990'), true);
  for (const [a, b] of [['', '21-05-1990'], ['1990-05-21', ''], [undefined, undefined], ['not a date', '21-05-1990'], ['1990-05-21', '31/31/1990']]) {
    assert.equal(datesMatch(a, b), false, `${a} vs ${b}`);
  }
});

test('NIN: no date of birth, or one that cannot be read, is not verified', () => {
  for (const dateOfBirth of [undefined, '', 'garbled', '32/13/1990']) {
    const result = matchNINData({ ...ADAEZE, dateOfBirth }, REGISTRY_NIN);
    assert.equal(result.matches, false, String(dateOfBirth));
    assert.equal(result.inconclusive.length, 1);
  }
});

test('NIN: a registry record with no date of birth or no name is not verified', () => {
  const noDob = matchNINData(ADAEZE, { ...REGISTRY_NIN, birthdate: '' });
  assert.equal(noDob.matches, false);
  assert.deepEqual(noDob.fields, [], 'nothing for the customer to correct');
  const noName = matchNINData(ADAEZE, { birthdate: '21-05-1990' });
  assert.equal(noName.matches, false);
  assert.equal(matchNINData(ADAEZE, {}).matches, false);
  assert.equal(matchNINData(ADAEZE, null).matches, false);
});

test('NIN: missing names and single letters do not match', () => {
  assert.deepEqual(matchNINData({ dateOfBirth: '1990-05-21' }, REGISTRY_NIN).fields, ['firstName', 'lastName']);
  // "a" used to match "Adaeze" because part of a word counted.
  assert.deepEqual(matchNINData({ ...ADAEZE, firstName: 'a' }, REGISTRY_NIN).fields, ['firstName']);
  assert.deepEqual(matchNINData({ ...ADAEZE, firstName: 'Ada' }, REGISTRY_NIN).fields, ['firstName']);
  assert.equal(calculateSimilarity('a', 'Adebayo'), 0);
});

test('NIN: the right person still matches, in the date formats the forms really send', () => {
  assert.equal(matchNINData(ADAEZE, REGISTRY_NIN).matches, true);
  // KYC and NFIU forms save the date as Date.toString() text.
  const asText = 'Mon May 21 1990 00:00:00 GMT+0100 (West Africa Standard Time)';
  assert.equal(toCalendarDay(asText), '1990-05-21');
  assert.equal(matchNINData({ ...ADAEZE, dateOfBirth: asText }, REGISTRY_NIN).matches, true);
  // Names in another order, hyphens and extra spaces.
  assert.equal(matchNINData({ ...ADAEZE, firstName: 'Okafor', lastName: 'Adaeze' }, REGISTRY_NIN).matches, true);
  assert.equal(matchNINData({ ...ADAEZE, firstName: ' adaeze  ngozi ' }, REGISTRY_NIN).matches, true);
});

test('CAC: the name and the incorporation date must both be compared and agree', () => {
  assert.equal(matchCACData({ companyName: 'Nem Insurance Plc.', registrationDate: '1970-01-01' }, REGISTRY_CAC).matches, true);
  assert.equal(matchCACData({ companyName: 'Nem Insurance Plc' }, REGISTRY_CAC).matches, false, 'no date entered');
  assert.equal(matchCACData({ companyName: 'Nem Insurance Plc', registrationDate: 'soon' }, REGISTRY_CAC).matches, false, 'garbled date');
  assert.equal(matchCACData({ companyName: 'Nem Insurance Plc', registrationDate: '1970-01-01' }, { name: REGISTRY_CAC.name }).matches, false, 'registry has no date');
  assert.equal(matchCACData({ registrationDate: '1970-01-01' }, REGISTRY_CAC).matches, false, 'no name entered');
  assert.equal(matchCACData({ companyName: 'N', registrationDate: '1970-01-01' }, REGISTRY_CAC).matches, false, 'part of a word');
  assert.equal(matchCACData({ companyName: 'Nem Insurance Plc', registrationDate: '1970-01-01' }, {}).matches, false, 'empty registry record');
});

// ---------- the server decides "verified" ----------

const KYC_FORM = { NIN: '12345678901', ...ADAEZE, occupation: 'Trader' };
const found = (record) => async () => record;

test('a browser "verified" flag is ignored: no registry result on file means not verified', async () => {
  const claimed = { ...KYC_FORM, verified: true, verificationData: { firstName: 'Adaeze' }, identityCheck: { status: 'verified' } };
  const check = await checkSubmissionIdentity({ formType: 'Individual KYC', formData: claimed, findRegistryRecord: found(null) });
  assert.equal(check.status, 'not_checked');

  const saved = withServerIdentityDecision(claimed, check);
  assert.equal(saved.verified, false);
  assert.equal(saved.verificationData, undefined, 'the browser\'s copy of the registry record is dropped');
  assert.equal(saved.identityCheck.status, 'not_checked');
  assert.equal(saved.reviewRequired, true);
  assert.match(saved.reviewReasons.join(' '), /NIN not verified by the server/);
  assert.equal(saved.occupation, 'Trader', 'the customer\'s answers are kept');
  assert.equal(saved.NIN, '12345678901');
});

test('a browser "verified" flag is ignored: details that do not match the registry are not verified', async () => {
  const claimed = { ...KYC_FORM, firstName: 'John', verified: true };
  const check = await checkSubmissionIdentity({ formType: 'Individual KYC', formData: claimed, findRegistryRecord: found(REGISTRY_NIN) });
  assert.equal(check.status, 'mismatch');
  assert.deepEqual(check.fields, ['firstName']);
  const saved = withServerIdentityDecision(claimed, check);
  assert.equal(saved.verified, false);
  assert.equal(saved.reviewRequired, true);
  assert.ok(!JSON.stringify(saved.identityCheck).includes('Adaeze'), 'no registry values in the record');
});

test('verified only when the server holds a registry result and every detail matches', async () => {
  let asked;
  const check = await checkSubmissionIdentity({
    formType: 'Individual KYC',
    formData: KYC_FORM,
    findRegistryRecord: async (kind, number) => { asked = [kind, number]; return REGISTRY_NIN; },
    now: new Date('2026-12-08T10:00:00Z'),
  });
  assert.deepEqual(asked, ['NIN', '12345678901']);
  assert.deepEqual(check, { type: 'NIN', status: 'verified', checkedAt: '2026-12-08T10:00:00.000Z' });
  const saved = withServerIdentityDecision(KYC_FORM, check);
  assert.equal(saved.verified, true);
  assert.equal(saved.reviewRequired, undefined);
});

test('the browser cannot clear a review flag, and its own review request is kept', async () => {
  const check = await checkSubmissionIdentity({ formType: 'Individual KYC', formData: KYC_FORM, findRegistryRecord: found(null) });
  const saved = withServerIdentityDecision({ ...KYC_FORM, reviewRequired: false, reviewReasons: ['means of identification: automatic check inconclusive'] }, check);
  assert.equal(saved.reviewRequired, true);
  assert.equal(saved.reviewReasons.length, 2);

  const verified = await checkSubmissionIdentity({ formType: 'Individual KYC', formData: KYC_FORM, findRegistryRecord: found(REGISTRY_NIN) });
  const documentReview = withServerIdentityDecision({ ...KYC_FORM, reviewRequired: true, reviewReasons: ['means of identification: automatic check inconclusive'] }, verified);
  assert.equal(documentReview.verified, true);
  assert.equal(documentReview.reviewRequired, true, 'a document still needs a manual check');
});

test('missing number, unreadable date and lookup errors all fail closed', async () => {
  const run = (formData, findRegistryRecord = found(REGISTRY_NIN)) => checkSubmissionIdentity({ formType: 'Individual NFIU', formData, findRegistryRecord });
  assert.equal((await run({ ...KYC_FORM, NIN: '' })).status, 'not_checked');
  assert.equal((await run({ ...KYC_FORM, dateOfBirth: 'garbled' })).status, 'inconclusive');
  assert.equal((await run({ ...KYC_FORM, dateOfBirth: undefined })).status, 'inconclusive');
  assert.equal((await run(KYC_FORM, async () => { throw new Error('database down'); })).status, 'not_checked');
  assert.equal((await run(KYC_FORM, found({}))).status, 'inconclusive', 'an empty registry record proves nothing');
  for (const status of ['not_checked', 'inconclusive', 'mismatch']) {
    assert.equal(withServerIdentityDecision(KYC_FORM, { type: 'NIN', status, reason: 'x', fields: ['firstName'] }).verified, false);
  }
});

test('company forms are checked against the CAC record; claims carry no verified flag at all', async () => {
  assert.equal(identityKindFor('Corporate KYC'), 'CAC');
  assert.equal(identityKindFor('NAICOM Partners CDD'), 'CAC');
  assert.equal(identityKindFor('agents cdd'), 'NIN');
  assert.equal(identityKindFor('Motor Claim'), null);

  const company = { cacNumber: 'RC123456', insured: 'NEM Insurance Plc', dateOfIncorporationRegistration: '1970-01-01' };
  const ok = await checkSubmissionIdentity({ formType: 'Corporate KYC', formData: company, findRegistryRecord: found(REGISTRY_CAC) });
  assert.equal(ok.status, 'verified');
  const wrong = await checkSubmissionIdentity({ formType: 'Corporate KYC', formData: { ...company, insured: 'Another Company Ltd' }, findRegistryRecord: found(REGISTRY_CAC) });
  assert.equal(wrong.status, 'mismatch');

  const claim = { policyNumber: 'MTR/1', verified: true, verificationData: { any: 'thing' } };
  const check = await checkSubmissionIdentity({ formType: 'Motor Claim', formData: claim, findRegistryRecord: found(REGISTRY_NIN) });
  assert.equal(check, null);
  assert.deepEqual(withServerIdentityDecision(claim, check), { policyNumber: 'MTR/1' });
});

test('the submit handler saves the server decision, not the browser data (source check)', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../src/routes/forms.cjs'), 'utf8');
  assert.match(source, /withServerIdentityDecision\(formData, identityCheck\)/);
  // What is stored is the server's answers, with identity and bank numbers encrypted.
  assert.match(source, /protectRecord\(answers, \{ collection: collectionName, docId: docRef\.id/);
  assert.match(source, /: answers;\s*\n[\s\S]{0,80}const submissionData = \{\s*\.\.\.storedAnswers,/);
  assert.doesNotMatch(source, /const submissionData = \{\s*\.\.\.formData,/);
});
