'use strict';

/**
 * Sends mail through Resend's HTTPS API instead of SMTP. Railway blocks outbound SMTP on plans
 * below Pro, so on those plans no email left the backend; HTTPS is allowed on every plan.
 *
 * Exposes the nodemailer `sendMail(options)` shape, so every existing call site and the
 * allow-list/suppression wrapper work unchanged.
 *
 *   RESEND_API_KEY=re_…                              enables this transport
 *   EMAIL_FROM="NEM Insurance <kyc@nemforms.com>"   optional; must be on a domain verified in
 *                                                    Resend (nemforms.com is; nem-insurance.com
 *                                                    is not, so kyc@nem-insurance.com cannot send)
 *   EMAIL_REPLY_TO=kyc@nem-insurance.com             where replies go (default shown)
 *
 * Call sites still set `from` to kyc@nem-insurance.com; Resend can only send from a verified
 * domain, so `from` is replaced by EMAIL_FROM (keeping the call site's display name) and the
 * original address becomes the reply-to.
 */

const RESEND_URL = 'https://api.resend.com/emails';
// The old SMTP sender's name and mailbox, on the domain verified in Resend.
const DEFAULT_FROM = 'NEM Insurance <kyc@nemforms.com>';
const TIMEOUT_MS = 15000;

const toList = (value) => {
  if (!value) return undefined;
  const list = (Array.isArray(value) ? value : String(value).split(','))
    .map((entry) => (typeof entry === 'object' && entry?.address ? entry.address : String(entry).trim()))
    .filter(Boolean);
  return list.length ? list : undefined;
};

const displayName = (from) => {
  const match = String(from || '').match(/^\s*"?([^"<]+?)"?\s*</);
  return match ? match[1].trim() : null;
};

const addressOf = (from) => {
  const match = String(from || '').match(/<([^>]+)>/);
  return (match ? match[1] : String(from || '')).trim() || null;
};

function toResendAttachment(attachment) {
  if (attachment.path && /^https?:\/\//.test(String(attachment.path))) {
    return { filename: attachment.filename, path: attachment.path };
  }
  const content = Buffer.isBuffer(attachment.content)
    ? attachment.content
    : Buffer.from(String(attachment.content ?? ''), attachment.encoding || 'utf8');
  return { filename: attachment.filename, content: content.toString('base64') };
}

function createResendTransport({
  apiKey = process.env.RESEND_API_KEY,
  from = process.env.EMAIL_FROM || DEFAULT_FROM,
  replyTo = process.env.EMAIL_REPLY_TO || 'kyc@nem-insurance.com',
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!apiKey) throw new Error('RESEND_API_KEY is not set');
  if (!from) throw new Error('EMAIL_FROM must be set to an address on a domain verified in Resend');
  const senderAddress = addressOf(from);
  const defaultName = displayName(from) || 'NEM Forms';

  return {
    isResend: true,
    async verify() {
      return true;
    },
    async sendMail(options) {
      const to = toList(options.to);
      if (!to) throw new Error('No recipients');
      const name = displayName(options.from) || defaultName;
      const originalSender = addressOf(options.from);
      const payload = {
        from: `${name} <${senderAddress}>`,
        to,
        cc: toList(options.cc),
        bcc: toList(options.bcc),
        reply_to: toList(options.replyTo) || (originalSender && originalSender !== senderAddress ? [originalSender] : [replyTo]),
        subject: options.subject || '',
        html: options.html,
        text: options.text,
        attachments: options.attachments?.length ? options.attachments.map(toResendAttachment) : undefined,
      };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const response = await fetchImpl(RESEND_URL, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(`Resend rejected the email (${response.status}): ${result.message || result.name || 'unknown error'}`);
        }
        return { messageId: result.id, accepted: to, rejected: [], provider: 'resend' };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

module.exports = { createResendTransport };
