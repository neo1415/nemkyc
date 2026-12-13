/**
 * The email a customer gets when staff approve or reject a KYC, CDD or NFIU form (audit S-20).
 * Everything comes from the stored submission, never from the request, and every value is
 * escaped before it goes into HTML.
 */
const { renderEmail } = require('./emailLayout.cjs');

const DECISIONS = new Set(['approved', 'rejected']);

/** "Individual-kyc-form" → "Individual KYC form"; "agentsCDD" → "Agents CDD". */
function formLabel(collection) {
  return String(collection || 'form')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .replace(/\b(kyc|cdd|nfiu|naicom)\b/gi, (word) => word.toUpperCase())
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (first) => first.toUpperCase());
}

/** Who to write to, and how to greet them, from the stored submission. */
function recipientOf(data = {}) {
  const email = [data.submittedBy, data.email, data.userEmail, data.emailAddress]
    .map((value) => String(value || '').trim())
    .find((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) || null;
  const name = [data.fullName, data.firstName, data.name, data.companyName, data.insured]
    .map((value) => String(value || '').trim())
    .find(Boolean) || null;
  return { email, name };
}

/**
 * The reason staff gave for a rejection, from the stored record (decision.reason), or null.
 * Only a decision that matches the record's current status counts.
 */
function rejectionReasonOf(data = {}) {
  const decision = data.decision;
  if (!decision || decision.status !== 'rejected' || data.status !== 'rejected') return null;
  const reason = String(decision.reason || '').trim();
  return reason || null;
}

/**
 * What to call the form. CDD forms are stored in the older "kyc" collections (individual-kyc,
 * corporate-kyc, brokers-kyc), so the collection name would call an approved Corporate CDD a
 * "Corporate KYC". The record's own `formType` ("Corporate CDD") is the customer-facing name.
 */
function labelOf(collection, formType) {
  const own = String(formType || '').replace(/\s+/g, ' ').trim();
  return own && own.length <= 60 ? own : formLabel(collection);
}

function decisionEmail({ collection, decision, name, siteUrl, reason = null, formType = null }) {
  const label = labelOf(collection, formType);
  const link = `${String(siteUrl || 'https://nemforms.com').replace(/\/+$/, '')}/signin`;
  const approved = decision === 'approved';
  const subject = approved ? `Your ${label} has been approved` : `Update on your ${label}`;
  const mail = renderEmail({
    title: approved ? `Your ${label} has been approved` : `We could not approve your ${label}`,
    preheader: approved ? 'There is nothing more you need to do' : 'Sign in to see your submission',
    greeting: name ? `Dear ${name},` : 'Hello,',
    blocks: approved
      ? [{ p: [`Your `, { b: label }, ` has been reviewed and approved. There is nothing more you need to do.`] }]
      : [
        { p: ['We reviewed your ', { b: label }, ' and could not approve it as submitted.'] },
        ...(reason ? [{ heading: 'The reason we gave' }, { quote: reason, tone: 'warn' }] : []),
        { p: 'Please sign in to see your submission, or reply to your NEM contact if you have questions.' },
      ],
    button: { label: 'Sign in to NEM Forms', url: link },
  });
  return { subject, ...mail };
}

module.exports = { DECISIONS, formLabel, recipientOf, rejectionReasonOf, decisionEmail };
