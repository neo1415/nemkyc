// Renders every email the platform sends with sample data, and screenshots each at desktop and
// phone width. Output: redesign/screens/new/emails/<name>.png and <name>-phone.png, plus the
// plain-text version as <name>.txt. Nothing is sent.
//
// Run from the repo root: NODE_PATH=$(npm root -g) node redesign/tools/email-previews.cjs
const path = require('path');
const fs = require('fs');
const ROOT = process.cwd();
const t = require(path.join(ROOT, 'apps/backend/server-utils/emailTemplates.cjs'));
const { decisionEmail } = require(path.join(ROOT, 'apps/backend/server-utils/decisionEmail.cjs'));
const tickets = require(path.join(ROOT, 'apps/backend/server-utils/supportTickets.cjs'));
const { chromium } = require('playwright');

const OUT = path.join(ROOT, 'redesign/screens/new/emails');
const SITE = 'https://nemforms.com';

const SAMPLES = {
  'submission-confirmation': t.submissionConfirmationEmail({ formType: 'Motor Claim', ticketId: 'MOT-004812', name: 'Adaeze Okafor', receivedAt: new Date('2026-03-14T09:49:00Z'), trackUrl: `${SITE}/dashboard` }),
  'staff-new-submission': t.staffSubmissionEmail({ formType: 'Motor Claim', ticketId: 'MOT-004812', submitterName: 'Adaeze Okafor', submitterEmail: 'adaeze@example.com', phone: '0803 000 0000', documentId: 'q8Yv3...', reviewUrl: `${SITE}/admin/claims` }),
  'form-approved': t.formStatusEmail({ formType: 'Individual KYC', status: 'approved', reference: 'Kx72...', comment: '', dashboardUrl: `${SITE}/signin` }),
  'form-rejected': t.formStatusEmail({ formType: 'Corporate CDD', status: 'rejected', reference: 'Pq19...', comment: 'The certificate of incorporation is unreadable. Please upload a clearer copy.', dashboardUrl: `${SITE}/signin` }),
  'decision-approved': decisionEmail({ collection: 'Individual-kyc-form', decision: 'approved', name: 'Adaeze Okafor', siteUrl: SITE }),
  'claim-documents-requested': { subject: 'Motor Claim #MOT-004812 - Documents requested', ...t.generateClaimStageEmail({
    fullName: 'Adaeze Okafor', ticketId: 'MOT-004812', formType: 'Motor', stage: 'submit', stepLabel: 'Documents requested',
    customerMessage: 'We need some documents from you to complete your claim file.',
    outstandingDocuments: [{ label: 'Repair estimate from a garage, with parts and labour' }, { label: 'Police report', required: false }],
    note: 'A photo from your phone is fine.', link: `${SITE}/dashboard`,
  }) },
  'claim-offer': { subject: 'Motor Claim #MOT-004812 - Settlement offer issued', ...t.generateClaimStageEmail({
    fullName: 'Adaeze Okafor', ticketId: 'MOT-004812', formType: 'Motor', stage: 'accept', stepLabel: 'Settlement offer issued',
    customerMessage: 'A settlement offer is ready for you to accept or query.',
    offer: { amount: 1240000, currency: 'NGN', version: 1, basis: 'Repair cost per the approved estimate', excess: 50000, deductions: [] },
    link: `${SITE}/dashboard`,
  }) },
  'claim-declined': { subject: 'Motor Claim #MOT-004812 - Claim declined', ...t.generateClaimStageEmail({
    fullName: 'Adaeze Okafor', ticketId: 'MOT-004812', formType: 'Motor', stage: 'declined', stepLabel: 'Claim declined',
    customerMessage: 'We are unable to proceed with this claim. The reason is explained below.',
    reason: 'The policy was not in force on the date of the loss.', link: `${SITE}/dashboard`,
  }) },
  'identity-link': t.identityLinkEmail({ recipientName: 'Mr Bello', verificationUrl: `${SITE}/verify/abc123`, expirationDate: 'Friday 27 March 2026', verificationType: 'NIN', policyNumber: 'P/04/2023/FIR/00218', brokerName: 'Example Brokers Ltd' }),
  'identity-issue': t.identityIssueEmail({ customerName: 'Mr Bello', policyNumber: 'P/04/2023/FIR/00218', verificationType: 'NIN', customerMessage: 'The name on your NIN record does not match the name on your policy.', brokerEmail: 'desk@brokers.example' }),
  'identity-failure-staff': t.identityFailureStaffEmail({ customerName: 'Mr Bello', customerEmail: 'bello@example.com', policyNumber: 'P/04/2023/FIR/00218', verificationType: 'NIN', errorType: 'field_mismatch', failedFields: ['First name', 'Date of birth'], staffMessage: 'Field mismatch on attempt 1 of 3.\nThe following fields did not match:\n  - First name\n  - Date of birth', portalUrl: `${SITE}/admin/identity/list1` }),
  'account-link': { subject: 'Create your NEM Forms account', ...t.generateAccountLinkEmail({ fullName: 'Adaeze Okafor', linkUrl: `${SITE}/auth/finish?token=abc` }) },
  'password-reset-link': t.generateResetPasswordLinkEmail({ email: 'adaeze@example.com', resetUrl: `${SITE}/auth/action?mode=resetPassword&oobCode=abc` }),
  'staff-welcome': t.generateWelcomeEmail({ fullName: 'Ifeoma Chukwu', email: 'ifeoma@nem-insurance.example', temporaryPassword: 'tQ7#mP2!vX9a', loginUrl: `${SITE}/signin` }),
  'staff-password-reset': t.generatePasswordResetEmail({ fullName: 'Ifeoma Chukwu', email: 'ifeoma@nem-insurance.example', temporaryPassword: 'tQ7#mP2!vX9a', loginUrl: `${SITE}/signin`, resetBy: 'Bisi Adebayo' }),
  'support-new-ticket-staff': tickets.buildStaffEmail({ ticket: { ref: 'NEM-T-0198', email: 'kemi@example.com', name: 'Kemi Bankole', uid: 'u1', description: 'The Submit button does nothing. I have tried three times.', page: '/claims/burglary' }, frontendUrl: SITE }),
  'support-reply-customer': tickets.buildCustomerEmail({ ticket: { ref: 'NEM-T-0198', email: 'kemi@example.com', uid: 'u1', description: 'The Submit button does nothing.' }, kind: 'reply', text: 'Thanks, Kemi. We fixed the button this morning; please try again.', frontendUrl: SITE }),
  'budget-alert': t.budgetAlertEmail({ threshold: 90, currentSpending: 452300, budgetLimit: 500000, utilizationPercent: '90.5', dashboardUrl: `${SITE}/admin/analytics` }),
  birthday: t.birthdayEmail({ displayName: 'Adaeze' }),
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const desktop = await browser.newPage({ viewport: { width: 760, height: 900 } });
  const phone = await browser.newPage({ viewport: { width: 375, height: 800 }, deviceScaleFactor: 2 });
  const index = [];
  for (const [name, mail] of Object.entries(SAMPLES)) {
    fs.writeFileSync(path.join(OUT, `${name}.txt`), `Subject: ${mail.subject}\n\n${mail.text}\n`);
    for (const [page, suffix] of [[desktop, ''], [phone, '-phone']]) {
      await page.setContent(mail.html, { waitUntil: 'load' });
      await page.screenshot({ path: path.join(OUT, `${name}${suffix}.png`), fullPage: true });
    }
    index.push(`| ${name} | ${mail.subject} |`);
  }
  fs.writeFileSync(path.join(OUT, 'README.md'), `# Email previews\n\nGenerated by \`redesign/tools/email-previews.cjs\` from the real templates with sample data. Each email has a desktop and a phone screenshot and its plain-text version.\n\n| File | Subject |\n|---|---|\n${index.join('\n')}\n`);
  await browser.close();
  console.log(`${Object.keys(SAMPLES).length} emails rendered to ${path.relative(ROOT, OUT)}`);
})().catch((e) => { console.error(e); process.exit(1); });
