/**
 * The email a customer gets when staff approve or reject a KYC, CDD or NFIU form (audit S-20).
 * Everything comes from the stored submission, never from the request, and every value is
 * escaped before it goes into HTML.
 */
const { escapeHtml } = require('./emailTemplates.cjs');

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

function decisionEmail({ collection, decision, name, siteUrl }) {
  const label = escapeHtml(formLabel(collection));
  const greeting = name ? `Dear ${escapeHtml(name)},` : 'Hello,';
  const link = escapeHtml(`${String(siteUrl || 'https://nemforms.com').replace(/\/+$/, '')}/signin`);
  const approved = decision === 'approved';
  const subject = approved ? `Your ${formLabel(collection)} has been approved` : `Update on your ${formLabel(collection)}`;
  const body = approved
    ? `<p>Your <strong>${label}</strong> has been reviewed and approved. There is nothing more you need to do.</p>`
    : `<p>We reviewed your <strong>${label}</strong> and could not approve it as submitted.</p>
       <p>Please sign in to see your submission, or reply to your NEM contact if you have questions.</p>`;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #1f1f1f;">
      <div style="background: #800020; padding: 20px; text-align: center;">
        <h1 style="color: #ffffff; margin: 0; font-size: 20px;">NEM Insurance</h1>
      </div>
      <div style="padding: 24px; background: #ffffff;">
        <p>${greeting}</p>
        ${body}
        <p><a href="${link}" style="display: inline-block; padding: 10px 18px; background: #800020; color: #ffffff; text-decoration: none; border-radius: 6px;">Sign in to NEM Forms</a></p>
        <p>NEM Insurance</p>
      </div>
    </div>`;
  return { subject, html };
}

module.exports = { DECISIONS, formLabel, recipientOf, decisionEmail };
