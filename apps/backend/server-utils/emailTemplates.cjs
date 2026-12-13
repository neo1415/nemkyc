'use strict';

/**
 * Every email NEM Forms sends, built on the shared layout in emailLayout.cjs
 * (design: redesign/design-canvas/project/Emails.dc.html).
 *
 * Each builder returns { subject, html, text }. sendEmail and sendEmailWithRetry accept that
 * object in place of an HTML string, so the plain-text version always goes out with the HTML.
 *
 * Rules every template keeps:
 * - values from forms, lists or staff are escaped by the layout; templates never build HTML;
 * - no NIN, BVN, CAC number, bank account or date of birth in an email;
 * - one button, and its address is also written out for clients that hide buttons;
 * - no emoji in subjects (they read as spam and break some filters).
 */

const { escapeHtml, formatWatDate, renderEmail } = require('./emailLayout.cjs');

const { NEM_CONTACTS } = require('./nemContacts.cjs');

const SUPPORT_EMAIL = NEM_CONTACTS.supportEmail;
const KYC_EMAIL = 'kyc@nem-insurance.com';
const CLAIMS_LINE = NEM_CONTACTS.claimsPhone;
const SUPPORT_PHONE = NEM_CONTACTS.frontDeskPhone;

const clean = (value) => String(value === null || value === undefined ? '' : value).replace(/[\r\n\t]+/g, ' ').trim();
const firstOr = (value, fallback) => clean(value) || fallback;

/** Subjects are one line; the mailer strips anything else too. */
const subjectLine = (text) => clean(text).slice(0, 200);

const money = (amount, currency = 'NGN') => {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  const value = n.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'NGN' ? `₦${value}` : `${currency} ${value}`;
};

// ---------------------------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------------------------

const ROLE_LABELS = { 'super admin': 'Super admin', admin: 'Admin', compliance: 'Compliance', claims: 'Claims' };
const roleLabel = (role) => ROLE_LABELS[clean(role).toLowerCase()] || clean(role);

/** "expires on Wednesday 16 December 2026 at 14:05 (Lagos time)" or the old fixed wording. */
function expiryLine(expiresAtText) {
  return expiresAtText
    ? ['The temporary password works once and ', { b: `expires on ${clean(expiresAtText)} (Lagos time)` }, '. After that, ask an admin to send a new one.']
    : ['The temporary password works once and ', { b: 'expires in 72 hours' }, '. After that, ask an admin to send a new one.'];
}

/**
 * An admin added a staff member; the temporary password is in the email. `expiresAtText` is the
 * expiry already written out (staffInvites.formatExpiry). The password is shown here only.
 */
function generateWelcomeEmail({ fullName, email, temporaryPassword, loginUrl, role, department, invitedBy, expiresAtText }) {
  const facts = [['Email', email], ['Temporary password', temporaryPassword, { mono: true }]];
  if (role) facts.push(['Role', roleLabel(role)]);
  if (department) facts.push(['Department', department]);
  const mail = renderEmail({
    title: 'Your NEM Forms staff account is ready',
    preheader: 'Sign in with the temporary password, then choose your own',
    greeting: `Hello ${firstOr(fullName, 'there')},`,
    blocks: [
      { p: `${firstOr(invitedBy, 'An administrator')} added you to NEM Forms. Sign in with these details:` },
      { facts },
      { p: ['When you sign in you will be asked to choose your own password before anything else. ', ...expiryLine(expiresAtText)] },
    ],
    button: { label: 'Sign in to NEM Forms', url: loginUrl },
    after: [
      { link: loginUrl },
      { small: 'NEM staff will never ask for your password. Delete this email once you have chosen a new one.' },
      { small: 'If you did not expect this account, tell the support team at ' + SUPPORT_EMAIL + '.' },
    ],
  });
  return { subject: 'Your NEM Forms staff account', ...mail };
}

/** An admin reset a staff member's password, or sent a new temporary password. */
function generatePasswordResetEmail({ fullName, email, temporaryPassword, loginUrl, resetBy, expiresAtText }) {
  const mail = renderEmail({
    title: 'Your new temporary password',
    preheader: 'Sign in with the temporary password and choose a new one',
    greeting: `Hello ${firstOr(fullName, 'there')},`,
    blocks: [
      { p: `${firstOr(resetBy, 'An administrator')} sent you a new temporary password for NEM Forms. Any earlier one no longer works. Sign in with these details:` },
      { facts: [['Email', email], ['Temporary password', temporaryPassword, { mono: true }]] },
      { p: ['You will be asked to choose your own password when you sign in. ', ...expiryLine(expiresAtText)] },
    ],
    button: { label: 'Sign in to NEM Forms', url: loginUrl },
    after: [
      { link: loginUrl },
      { small: 'If you did not ask for this, tell the support team at ' + SUPPORT_EMAIL + ' straight away.' },
      { small: 'NEM staff will never ask for your password. Delete this email once you have chosen a new one.' },
    ],
  });
  return { subject: 'Your new NEM Forms temporary password', ...mail };
}

/** Someone who already had a customer or broker account was given a staff role. No password is sent. */
function generateStaffAccessEmail({ fullName, loginUrl, role, department, invitedBy }) {
  const facts = [['Role', roleLabel(role)]];
  if (department) facts.push(['Department', department]);
  const mail = renderEmail({
    title: 'You now have staff access',
    preheader: 'Sign in with your usual password',
    greeting: `Hello ${firstOr(fullName, 'there')},`,
    blocks: [
      { p: `${firstOr(invitedBy, 'An administrator')} gave your NEM Forms account staff access.` },
      { facts },
      { p: 'Sign in with the email and password you already use. You will see the staff panel.' },
    ],
    button: { label: 'Sign in to NEM Forms', url: loginUrl },
    after: [
      { link: loginUrl },
      { small: 'If you did not expect this, tell the support team at ' + SUPPORT_EMAIL + '.' },
    ],
  });
  return { subject: 'You now have staff access to NEM Forms', ...mail };
}

/** A guest asked for an account after sending a form; nothing exists until the link is opened. */
function generateAccountLinkEmail({ fullName, linkUrl }) {
  const mail = renderEmail({
    title: 'Create your NEM Forms account',
    preheader: 'One link, works once, expires in 24 hours',
    greeting: `Hello ${firstOr(fullName, 'there')},`,
    blocks: [
      { p: 'You asked for an account so you can follow the forms you sent to NEM Insurance. Open the link and choose a password.' },
    ],
    button: { label: 'Create my account', url: linkUrl },
    after: [
      { link: linkUrl },
      { small: 'The link works once and expires in 24 hours. If you did not ask for this, ignore this email: no account is created and your form is not affected.' },
    ],
  });
  return { subject: 'Create your NEM Forms account', ...mail };
}

/** Forgot password, sent from NEM's own mailbox (Firebase's sender is often quarantined). */
function generateResetPasswordLinkEmail({ email, resetUrl }) {
  const mail = renderEmail({
    title: 'Reset your password',
    preheader: 'The link works once and expires in 1 hour',
    blocks: [{ p: ['We received a request to reset the password for the NEM Forms account ', { b: clean(email) }, '.'] }],
    button: { label: 'Choose a new password', url: resetUrl },
    after: [
      { link: resetUrl },
      { small: 'The link works once and expires in 1 hour. If you did not ask for this, ignore this email; your password stays the same.' },
    ],
  });
  return { subject: 'Reset your NEM Forms password', ...mail };
}

// ---------------------------------------------------------------------------------------------
// Form submissions
// ---------------------------------------------------------------------------------------------

/** To the person who sent a form. */
function submissionConfirmationEmail({ formType, ticketId, name, receivedAt = new Date(), trackUrl }) {
  const form = firstOr(formType, 'form');
  const mail = renderEmail({
    title: `We've received your ${form}`,
    preheader: `Ticket ${clean(ticketId)} · how to follow it`,
    greeting: `Hello ${firstOr(name, 'there')},`,
    blocks: [
      { facts: [['Ticket', ticketId], ['Received', formatWatDate(receivedAt)]] },
      { p: 'Our team will review it. We will email you when it has been reviewed, and you can follow it from your dashboard at any time.' },
      { p: 'Please quote the ticket number if you contact us about this form.' },
    ],
    button: { label: 'Track my submission', url: trackUrl },
    after: [{ small: 'Your identity numbers and bank details are not included in this email.' }],
  });
  return { subject: subjectLine(`${form} Submission Confirmation - Ticket #${clean(ticketId)}`), ...mail };
}

/** To the staff who review a new submission. Only who sent it; the answers stay on the platform. */
function staffSubmissionEmail({ formType, ticketId, submitterName, submitterEmail, phone, documentId, reviewUrl }) {
  const form = firstOr(formType, 'form');
  const mail = renderEmail({
    title: `New ${form} to review`,
    preheader: `Ticket ${clean(ticketId)} · ${firstOr(submitterName, 'submitter')}`,
    blocks: [
      { facts: [['Ticket', ticketId], ['Sent by', submitterName], ['Email', submitterEmail], ['Phone', phone], ['Record', documentId]] },
      { p: 'Sign in to see the full answers and documents and to download the PDF.' },
    ],
    button: { label: 'Review the submission', url: reviewUrl },
    footer: 'Staff notification. Sensitive details stay on the platform and are not in this email.',
  });
  return { subject: subjectLine(`New ${form} Submission - Ticket #${clean(ticketId)} - Review Required`), ...mail };
}

/** To the customer, when staff approve or reject a submission from the review screen. */
function formStatusEmail({ formType, status, reference, comment, reason = null, dashboardUrl }) {
  const form = firstOr(formType, 'form');
  const approved = status === 'approved';
  const mail = renderEmail({
    title: approved ? `Your ${form} has been approved` : `Your ${form} was not approved`,
    preheader: approved ? 'There is nothing more you need to do' : 'Sign in to see what to do next',
    greeting: 'Hello,',
    blocks: [
      { p: approved
        ? `We reviewed your ${form} and approved it.`
        : `We reviewed your ${form} and could not approve it as submitted.` },
      { facts: [['Reference', reference], ['Status', approved ? 'Approved' : 'Rejected']] },
      !approved && reason ? { heading: 'The reason we gave' } : null,
      !approved && reason ? { quote: reason, tone: 'warn' } : null,
      comment && comment !== reason ? { heading: 'Note from our team' } : null,
      comment && comment !== reason ? { quote: comment } : null,
    ],
    button: { label: 'Open my dashboard', url: dashboardUrl },
  });
  return { subject: subjectLine(`${form} Status Update - ${approved ? 'Approved' : 'Rejected'}`), ...mail };
}

// ---------------------------------------------------------------------------------------------
// Claims
// ---------------------------------------------------------------------------------------------

const STAGE_NAMES = { report: 'Report', submit: 'Submit', review: 'Review', accept: 'Accept', pay: 'Pay', closed: 'Closed', declined: 'Declined' };
const STAGE_ORDER = ['report', 'submit', 'review', 'accept', 'pay'];

function stageText(stage) {
  const at = STAGE_ORDER.indexOf(stage);
  return at === -1 ? (STAGE_NAMES[stage] || '') : `${STAGE_NAMES[stage]} (step ${at + 1} of ${STAGE_ORDER.length})`;
}

/**
 * One template for every claim lifecycle stage. `offer`, `outstandingDocuments` and `reason`
 * are optional and shown only when present. Returns the HTML/text pair; the caller picks the subject.
 */
function generateClaimStageEmail(input) {
  const {
    fullName, ticketId, formType, stage, stepLabel, customerMessage, note, reason,
    outstandingDocuments = [], offer = null, link,
  } = input;
  const offerBlocks = offer ? [
    { heading: offer.version > 1 ? `Revised settlement offer (version ${offer.version})` : 'Settlement offer' },
    { facts: [
      ['Amount', money(offer.amount, offer.currency)],
      ['Basis', offer.basis],
      ['Excess', offer.excess != null ? money(offer.excess, offer.currency) : ''],
      ['Deductions', Array.isArray(offer.deductions) && offer.deductions.length
        ? offer.deductions.map((d) => `${clean(d.label)} ${money(d.amount, offer.currency)}`).join('\n') : ''],
    ] },
    { p: 'Sign in to accept the offer or query it.' },
  ] : [];
  const docs = outstandingDocuments.length ? [
    { heading: 'Documents we need from you' },
    { list: outstandingDocuments.map((d) => `${clean(d.label)}${d.required === false ? ' (optional)' : ''}`) },
  ] : [];
  return renderEmail({
    title: firstOr(stepLabel, 'Claim update'),
    preheader: `${firstOr(formType, 'Claim')} claim ${clean(ticketId)}`,
    greeting: `Hello ${firstOr(fullName, 'there')},`,
    blocks: [
      { p: customerMessage },
      { facts: [['Claim', `${firstOr(formType, 'Claim')} · ${clean(ticketId)}`], ['Stage', stageText(stage)]] },
      reason ? { heading: 'Reason' } : null,
      reason ? { quote: reason, tone: 'warn' } : null,
      ...docs,
      ...offerBlocks,
      note ? { heading: 'Message from our claims team' } : null,
      note ? { quote: note } : null,
    ],
    button: { label: 'View my claim', url: link },
    footer: `Claims line ${CLAIMS_LINE}`,
  });
}

// ---------------------------------------------------------------------------------------------
// Identity collection
// ---------------------------------------------------------------------------------------------

const isNin = (type) => !type || String(type).toUpperCase() === 'NIN';
const idLabel = (type) => (isNin(type) ? 'National Identification Number (NIN)' : 'CAC registration number');
const idShort = (type) => (isNin(type) ? 'NIN' : 'CAC number');

/** The personal link a policyholder gets to confirm their NIN or CAC number. */
function identityLinkEmail({ recipientName, verificationUrl, expirationDate, verificationType, policyNumber, brokerName }) {
  const mail = renderEmail({
    title: `Please confirm your ${idShort(verificationType)}`,
    preheader: 'NAICOM requires a verified identity number · about 1 minute',
    greeting: `Hello ${firstOr(recipientName, 'there')},`,
    blocks: [
      { p: `NAICOM requires us to hold a verified ${idLabel(verificationType)} for every policyholder. It takes about a minute.` },
      { facts: [['Policy', policyNumber], ['Broker', brokerName]] },
    ],
    button: { label: `Confirm my ${idShort(verificationType)}`, url: verificationUrl },
    after: [
      { link: verificationUrl },
      { small: ['This link is personal to you. It works once and stops working on ', { b: clean(expirationDate) }, '.'] },
      { small: 'We will never ask for your password, PIN or card details. If you are unsure this email is from us, write to ' + KYC_EMAIL + '.' },
    ],
  });
  return { subject: subjectLine(`Action Required: ${idShort(verificationType)} Verification - NEM Insurance`), ...mail };
}

/** To the policyholder when their number could not be confirmed. */
function identityIssueEmail({ customerName, policyNumber, verificationType, customerMessage, brokerEmail }) {
  const mail = renderEmail({
    title: `We could not confirm your ${idShort(verificationType)}`,
    preheader: 'Your broker can help put it right',
    greeting: `Hello ${firstOr(customerName, 'there')},`,
    blocks: [
      { facts: [['Policy', policyNumber]] },
      { heading: 'What happened' },
      { quote: firstOr(customerMessage, 'The details we hold did not match the official record.'), tone: 'warn' },
      { heading: 'What to do' },
      { p: brokerEmail
        ? ['Please contact your broker at ', { b: clean(brokerEmail) }, '. They can check your details, correct anything out of date and send you a new link.']
        : 'Please contact your broker. They can check your details, correct anything out of date and send you a new link.' },
      { p: 'NAICOM requires this check to keep your policy records accurate. Thank you for your patience.' },
    ],
    after: [{ small: `Need help now? Email ${SUPPORT_EMAIL} or call ${SUPPORT_PHONE}.` }],
  });
  const policy = clean(policyNumber);
  return { subject: subjectLine(`Action Required: ${idShort(verificationType)} Verification Issue${policy ? ` - Policy ${policy}` : ''} - NEM Insurance`), ...mail };
}

/** To compliance, admins and the broker when a policyholder's check fails. */
function identityFailureStaffEmail({ customerName, customerEmail, policyNumber, verificationType, errorType, failedFields = [], staffMessage, portalUrl }) {
  const who = firstOr(customerName, clean(policyNumber) ? `Policy ${clean(policyNumber)}` : 'Customer');
  const mail = renderEmail({
    title: 'A verification failed',
    preheader: `${who} · ${idShort(verificationType)}`,
    blocks: [
      { facts: [['Customer', customerName], ['Email', customerEmail], ['Policy', policyNumber], ['Check', idLabel(verificationType)], ['Error', errorType], ['Fields that did not match', failedFields.join(', ')]] },
      staffMessage ? { heading: 'Details' } : null,
      staffMessage ? { quote: staffMessage } : null,
      { heading: 'What to do' },
      { list: [
        "Check the customer's row in the uploaded list against their official documents.",
        'Contact the customer if something needs confirming.',
        'Correct the list, then resend the link if appropriate.',
      ], ordered: true },
    ],
    button: { label: 'Open the list', url: portalUrl },
    footer: 'Staff notification sent to compliance, admins and the broker.',
  });
  return { subject: subjectLine(`Verification Failure: ${who} - Action Required`), ...mail };
}

// ---------------------------------------------------------------------------------------------
// Other
// ---------------------------------------------------------------------------------------------

function birthdayEmail({ displayName }) {
  const mail = renderEmail({
    title: clean(displayName) ? `Happy birthday, ${clean(displayName)}` : 'Happy birthday',
    preheader: 'Best wishes from NEM Insurance',
    blocks: [
      { p: 'Everyone at NEM Insurance wishes you a very happy birthday.' },
      { p: 'Thank you for trusting us with your cover. We hope the year ahead is a good one.' },
      { p: 'Warm wishes,\nNEM Insurance' },
    ],
  });
  return { subject: 'Happy Birthday from NEM Insurance', ...mail };
}

/** To super admins when the identity-check spend passes a threshold. */
function budgetAlertEmail({ threshold, currentSpending, budgetLimit, utilizationPercent, dashboardUrl }) {
  const pct = utilizationPercent !== undefined && utilizationPercent !== null
    ? utilizationPercent
    : (budgetLimit > 0 ? ((currentSpending / budgetLimit) * 100).toFixed(1) : '0.0');
  const urgent = threshold >= 90;
  const mail = renderEmail({
    title: `Identity-check spend is at ${pct}% of the monthly budget`,
    preheader: `${threshold}% threshold reached`,
    blocks: [
      { facts: [['Spent this month', money(currentSpending)], ['Monthly budget', money(budgetLimit)], ['Remaining', money(budgetLimit - currentSpending)], ['Threshold', `${threshold}%`]] },
      { heading: 'What to do' },
      { list: urgent
        ? ['Review current usage now.', 'Consider pausing checks that are not urgent.', 'Raise the budget if the extra spend is justified.']
        : ['Keep an eye on usage for the rest of the month.', 'Look for repeated or unnecessary checks.', "Plan next month's budget if needed."] },
    ],
    button: { label: 'Open analytics', url: dashboardUrl },
    footer: 'Sent to super admins.',
  });
  return { subject: subjectLine(`${urgent ? 'Critical' : 'Warning'}: API Budget ${threshold}% Threshold Reached`), ...mail };
}

module.exports = {
  escapeHtml,
  generateWelcomeEmail,
  generatePasswordResetEmail,
  generateStaffAccessEmail,
  generateAccountLinkEmail,
  generateResetPasswordLinkEmail,
  generateClaimStageEmail,
  submissionConfirmationEmail,
  staffSubmissionEmail,
  formStatusEmail,
  identityLinkEmail,
  identityIssueEmail,
  identityFailureStaffEmail,
  birthdayEmail,
  budgetAlertEmail,
};
