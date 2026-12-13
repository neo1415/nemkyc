const test = require('node:test');
const assert = require('node:assert/strict');
const layout = require('../emailLayout.cjs');
const t = require('../emailTemplates.cjs');
const { decisionEmail } = require('../decisionEmail.cjs');
const tickets = require('../supportTickets.cjs');

const EVIL = '<img src=x onerror=alert(1)>';
const URL = 'https://nemforms.com/somewhere?a=1&b=2';

/** One call per email the platform sends, each fed hostile text in every free-text field. */
const EVERY_EMAIL = {
  welcome: () => t.generateWelcomeEmail({ fullName: EVIL, email: 'a@b.co', temporaryPassword: 'Tmp<9>!', loginUrl: URL }),
  adminReset: () => t.generatePasswordResetEmail({ fullName: EVIL, email: 'a@b.co', temporaryPassword: 'Tmp<9>!', loginUrl: URL, resetBy: EVIL }),
  accountLink: () => ({ subject: 'Create your NEM Forms account', ...t.generateAccountLinkEmail({ fullName: EVIL, linkUrl: URL }) }),
  resetLink: () => t.generateResetPasswordLinkEmail({ email: EVIL, resetUrl: URL }),
  confirmation: () => t.submissionConfirmationEmail({ formType: EVIL, ticketId: 'MOT-004812', name: EVIL, trackUrl: URL }),
  staffSubmission: () => t.staffSubmissionEmail({ formType: EVIL, ticketId: 'T1', submitterName: EVIL, submitterEmail: 'a@b.co', phone: EVIL, documentId: 'doc1', reviewUrl: URL }),
  statusApproved: () => t.formStatusEmail({ formType: EVIL, status: 'approved', reference: 'doc1', comment: EVIL, dashboardUrl: URL }),
  statusRejected: () => t.formStatusEmail({ formType: EVIL, status: 'rejected', reference: 'doc1', comment: '', dashboardUrl: URL }),
  claimStage: () => ({ subject: 'Claim', ...t.generateClaimStageEmail({
    fullName: EVIL, ticketId: 'MOT-1', formType: EVIL, stage: 'accept', stepLabel: EVIL, customerMessage: EVIL, note: EVIL, reason: EVIL,
    outstandingDocuments: [{ label: EVIL }, { label: 'Police report', required: false }],
    offer: { amount: 1240000, currency: 'NGN', version: 2, basis: EVIL, excess: 50000, deductions: [{ label: EVIL, amount: 10 }] },
    link: URL,
  }) }),
  identityLink: () => t.identityLinkEmail({ recipientName: EVIL, verificationUrl: URL, expirationDate: EVIL, verificationType: 'NIN', policyNumber: EVIL, brokerName: EVIL }),
  identityIssue: () => t.identityIssueEmail({ customerName: EVIL, policyNumber: EVIL, verificationType: 'CAC', customerMessage: EVIL, brokerEmail: EVIL }),
  identityFailure: () => t.identityFailureStaffEmail({ customerName: EVIL, customerEmail: EVIL, policyNumber: EVIL, verificationType: 'NIN', errorType: EVIL, failedFields: [EVIL], staffMessage: EVIL, portalUrl: URL }),
  birthday: () => t.birthdayEmail({ displayName: EVIL }),
  budget: () => t.budgetAlertEmail({ threshold: 90, currentSpending: 950, budgetLimit: 1000, utilizationPercent: '95.0', dashboardUrl: URL }),
  decision: () => decisionEmail({ collection: 'Individual-kyc-form', decision: 'rejected', name: EVIL, siteUrl: URL }),
  ticketStaff: () => tickets.buildStaffEmail({ ticket: { ref: 'NEM-T-1', email: 'a@b.co', name: EVIL, description: EVIL, page: EVIL }, frontendUrl: 'https://nemforms.com' }),
  ticketCustomer: () => tickets.buildCustomerEmail({ ticket: { ref: 'NEM-T-1', email: 'a@b.co', uid: 'u1', description: EVIL }, kind: 'reply', text: EVIL, frontendUrl: 'https://nemforms.com' }),
};

for (const [name, build] of Object.entries(EVERY_EMAIL)) {
  test(`${name}: escaped, one line subject, text version, one layout`, () => {
    const mail = build();
    assert.equal(typeof mail.subject, 'string');
    assert.ok(mail.subject.length > 0 && !/[\r\n]/.test(mail.subject), mail.subject);
    assert.ok(!/\p{Extended_Pictographic}/u.test(mail.subject), `no emoji in subject: ${mail.subject}`);
    assert.ok(mail.html.startsWith('<!DOCTYPE html>'));
    assert.ok(!mail.html.includes('<img'), 'hostile markup must be escaped');
    assert.ok(mail.html.includes(layout.COMPANY_LINE), 'shared footer');
    assert.ok(mail.text.length > 40, 'a plain-text version');
    assert.ok(!/<[a-z][^>]*>/i.test(mail.text.split(EVIL).join('').split('Tmp<9>!').join('')), 'text has no markup of its own');
    assert.ok((mail.html.match(/style="margin:8px 0 24px 0;"/g) || []).length <= 1, 'at most one button');
  });
}

test('the button address is escaped in HTML and written out in the text version', () => {
  const mail = t.generateAccountLinkEmail({ fullName: 'Ada', linkUrl: URL });
  assert.ok(mail.html.includes('href="https://nemforms.com/somewhere?a=1&amp;b=2"'));
  assert.ok(mail.text.includes(URL));
});

test('only web and mail addresses can be linked', () => {
  const mail = layout.renderEmail({ title: 'x', button: { label: 'Go', url: 'javascript:alert(1)' }, blocks: [{ link: 'data:text/html,hi' }] });
  assert.ok(!mail.html.includes('javascript:'));
  assert.ok(!mail.html.includes('data:text'));
  assert.ok(mail.html.includes('href="#"'));
});

test('unknown blocks fail loudly instead of sending a broken email', () => {
  assert.throws(() => layout.renderEmail({ title: 'x', blocks: [{ table: [] }] }), /Unknown email block/);
});

test('empty facts are left out of both versions', () => {
  const mail = layout.renderEmail({ title: 'x', blocks: [{ facts: [['Policy', ''], ['Broker', null], ['Ticket', 'T1']] }] });
  assert.ok(!mail.html.includes('Policy'));
  assert.ok(!mail.text.includes('Policy'));
  assert.ok(mail.text.includes('Ticket: T1'));
});

test('dates are written out in Lagos time', () => {
  assert.equal(layout.formatWatDate(new Date('2026-03-14T09:49:00Z')), 'Saturday 14 March 2026, 10:49 WAT');
  assert.equal(layout.formatWatDate('2026-03-14T23:30:00Z', { time: false }), 'Sunday 15 March 2026');
  assert.equal(layout.formatWatDate('not a date'), '');
});

test('identity emails name NIN or CAC correctly', () => {
  assert.equal(t.identityLinkEmail({ verificationType: 'NIN', verificationUrl: URL }).subject, 'Action Required: NIN Verification - NEM Insurance');
  assert.equal(t.identityLinkEmail({ verificationType: 'CAC', verificationUrl: URL }).subject, 'Action Required: CAC number Verification - NEM Insurance');
  assert.ok(t.identityLinkEmail({ verificationType: 'CAC', verificationUrl: URL }).text.includes('CAC registration number'));
  assert.ok(t.identityLinkEmail({ verificationType: undefined, verificationUrl: URL }).text.includes('(NIN)'));
});

test('subjects staff mail rules may filter on keep their wording', () => {
  assert.equal(t.staffSubmissionEmail({ formType: 'Motor Claim', ticketId: 'MOT-1', reviewUrl: URL }).subject, 'New Motor Claim Submission - Ticket #MOT-1 - Review Required');
  assert.equal(t.submissionConfirmationEmail({ formType: 'Motor Claim', ticketId: 'MOT-1', trackUrl: URL }).subject, 'Motor Claim Submission Confirmation - Ticket #MOT-1');
  assert.equal(t.formStatusEmail({ formType: 'Individual KYC', status: 'approved', dashboardUrl: URL }).subject, 'Individual KYC Status Update - Approved');
  assert.equal(t.budgetAlertEmail({ threshold: 80, currentSpending: 1, budgetLimit: 2, dashboardUrl: URL }).subject, 'Warning: API Budget 80% Threshold Reached');
});

test('the claim email shows the offer, documents, reason and note only when given', () => {
  const full = EVERY_EMAIL.claimStage();
  assert.ok(full.text.includes('₦1,240,000.00'));
  assert.ok(full.text.includes('REVISED SETTLEMENT OFFER (VERSION 2)'));
  assert.ok(full.text.includes('Police report (optional)'));
  assert.ok(full.text.includes('Accept (step 4 of 5)'));
  const bare = t.generateClaimStageEmail({ fullName: 'Ada', ticketId: 'MOT-1', formType: 'Motor', stage: 'review', stepLabel: 'Policy coverage confirmed', customerMessage: 'Covered.', link: URL });
  for (const absent of ['SETTLEMENT OFFER', 'DOCUMENTS WE NEED', 'REASON', 'MESSAGE FROM']) assert.ok(!bare.text.includes(absent), absent);
});

test('the staff submission alert carries who sent it, never the answers', () => {
  const mail = t.staffSubmissionEmail({ formType: 'Individual KYC', ticketId: 'T1', submitterName: 'Ada', submitterEmail: 'a@b.co', phone: '0803', documentId: 'd1', reviewUrl: URL });
  assert.ok(mail.text.includes('Sent by: Ada'));
  assert.ok(mail.text.includes('Sensitive details stay on the platform'));
});
