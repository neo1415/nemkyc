'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createResendTransport } = require('../../src/lib/resendTransport.cjs');

function fakeFetch(status = 200, body = { id: 'email_123' }) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, payload: JSON.parse(init.body) });
    return { ok: status < 300, status, json: async () => body };
  };
  return { calls, impl };
}

test('sends through the Resend API from the verified domain, replies going to the NEM mailbox', async () => {
  const fetch = fakeFetch();
  const transport = createResendTransport({ apiKey: 're_test', from: 'NEM Forms <noreply@nemforms.com>', fetchImpl: fetch.impl });

  const info = await transport.sendMail({
    from: '"NEM Insurance" <kyc@nem-insurance.com>',
    to: 'tundeoshinowo@nem-insurance.com',
    subject: 'Reset your NEM Forms password',
    html: '<p>link</p>',
  });

  assert.equal(fetch.calls[0].url, 'https://api.resend.com/emails');
  assert.equal(fetch.calls[0].init.headers.Authorization, 'Bearer re_test');
  const p = fetch.calls[0].payload;
  assert.equal(p.from, 'NEM Insurance <noreply@nemforms.com>');
  assert.deepEqual(p.to, ['tundeoshinowo@nem-insurance.com']);
  assert.deepEqual(p.reply_to, ['kyc@nem-insurance.com']);
  assert.equal(info.messageId, 'email_123');
});

test('handles recipient lists, cc/bcc and buffer attachments', async () => {
  const fetch = fakeFetch();
  const transport = createResendTransport({ apiKey: 're_test', from: 'NEM Forms <noreply@nemforms.com>', fetchImpl: fetch.impl });
  await transport.sendMail({
    to: 'a@x.com, b@y.com',
    bcc: [{ address: 'c@z.com' }],
    subject: 's',
    html: 'h',
    attachments: [{ filename: 'claim.pdf', content: Buffer.from('PDF') }],
  });
  const p = fetch.calls[0].payload;
  assert.deepEqual(p.to, ['a@x.com', 'b@y.com']);
  assert.deepEqual(p.bcc, ['c@z.com']);
  assert.deepEqual(p.attachments, [{ filename: 'claim.pdf', content: Buffer.from('PDF').toString('base64') }]);
});

test('a rejected send throws, so callers see the failure instead of "sent"', async () => {
  const fetch = fakeFetch(403, { message: 'The nemforms.com domain is not verified' });
  const transport = createResendTransport({ apiKey: 're_test', from: 'NEM Forms <noreply@nemforms.com>', fetchImpl: fetch.impl });
  await assert.rejects(transport.sendMail({ to: 'a@x.com', subject: 's', html: 'h' }), /403.*not verified/);
});

test('refuses to start without an API key or a sender address', () => {
  assert.throws(() => createResendTransport({ apiKey: '', from: 'x@nemforms.com' }), /RESEND_API_KEY/);
  assert.throws(() => createResendTransport({ apiKey: 're_test', from: '' }), /EMAIL_FROM/);
});
