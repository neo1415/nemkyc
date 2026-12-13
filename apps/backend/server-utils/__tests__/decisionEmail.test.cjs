const test = require('node:test');
const assert = require('node:assert/strict');
const { DECISIONS, formLabel, recipientOf, decisionEmail } = require('../decisionEmail.cjs');

test('form labels read as words', () => {
  assert.equal(formLabel('Individual-kyc-form'), 'Individual KYC form');
  assert.equal(formLabel('agentsCDD'), 'Agents CDD');
  assert.equal(formLabel('corporate-nfiu-form'), 'Corporate NFIU form');
});

test('only approve and reject send an email', () => {
  assert.deepEqual([...DECISIONS], ['approved', 'rejected']);
});

test('the recipient comes from the stored submission and must look like an email', () => {
  assert.deepEqual(recipientOf({ submittedBy: 'a@example.com', email: 'b@example.com', fullName: 'Ada' }), { email: 'a@example.com', name: 'Ada' });
  assert.deepEqual(recipientOf({ submittedBy: 'not an email', email: 'b@example.com' }), { email: 'b@example.com', name: null });
  assert.deepEqual(recipientOf({}), { email: null, name: null });
});

test('names and labels are escaped, so stored text cannot inject HTML', () => {
  const { html, subject } = decisionEmail({ collection: 'Individual-kyc-form', decision: 'approved', name: '<img src=x onerror=alert(1)>', siteUrl: 'https://nemforms.com/' });
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('https://nemforms.com/signin'));
  assert.equal(subject, 'Your Individual KYC form has been approved');
});

test('a rejection is not worded as a claim and says what to do', () => {
  const { html, subject } = decisionEmail({ collection: 'agentsCDD', decision: 'rejected', name: 'Ada' });
  assert.equal(subject, 'Update on your Agents CDD');
  assert.ok(!/claim/i.test(html));
  assert.ok(html.includes('could not approve'));
});

test('a CDD form kept in a "kyc" collection is called CDD in the email, and the label is escaped', () => {
  const ok = decisionEmail({ collection: 'corporate-kyc', decision: 'approved', name: 'Ada', formType: 'Corporate CDD' });
  assert.equal(ok.subject, 'Your Corporate CDD has been approved');
  const rejected = decisionEmail({ collection: 'brokers-kyc', decision: 'rejected', name: 'Ada', formType: 'Brokers CDD' });
  assert.equal(rejected.subject, 'Update on your Brokers CDD');
  assert.equal(decisionEmail({ collection: 'corporate-kyc', decision: 'approved', name: 'Ada' }).subject, 'Your Corporate KYC has been approved');
  const hostile = decisionEmail({ collection: 'corporate-kyc', decision: 'approved', name: 'Ada', formType: '<img src=x onerror=alert(1)>' });
  assert.ok(!hostile.html.includes('<img src=x'));
});
