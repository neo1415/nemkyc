const test = require('node:test');
const assert = require('node:assert/strict');
const { REASON_MIN, REASON_MAX, checkDecisionReason } = require('../../src/lib/decisionReason.cjs');
const { buildDecision } = require('../../src/routes/decisions.cjs');
const { decisionEmail, rejectionReasonOf } = require('../decisionEmail.cjs');
const { formStatusEmail } = require('../emailTemplates.cjs');
const { applyTransition, initialClaimBlock } = require('../../src/lib/claimLifecycle.cjs');

const actor = { uid: 'staff-1', email: 'fatima@example.com', name: 'Fatima Bello', role: 'compliance' };

test('a reason must be 10 to 1000 characters once trimmed', () => {
  assert.equal(REASON_MIN, 10);
  assert.equal(REASON_MAX, 1000);
  assert.equal(checkDecisionReason(undefined).ok, false);
  assert.equal(checkDecisionReason(42).ok, false);
  assert.equal(checkDecisionReason('   too short   ').ok, false);
  assert.equal(checkDecisionReason('x'.repeat(1001)).ok, false);
  assert.deepEqual(checkDecisionReason('  Proof of address is older than 3 months.  '), { ok: true, reason: 'Proof of address is older than 3 months.' });
  assert.equal(checkDecisionReason('x'.repeat(1000)).ok, true);
});

test('line breaks are kept, other control characters are not', () => {
  const checked = checkDecisionReason('Line one is here\r\n\r\n\r\n\r\nLine two\u0007 here');
  assert.equal(checked.reason, 'Line one is here\n\nLine two  here');
});

test('the browser copy of the limits matches the server', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const ts = fs.readFileSync(path.join(__dirname, '../../../../src/lib/decisionReason.ts'), 'utf8');
  assert.match(ts, new RegExp(`REASON_MIN = ${REASON_MIN};`));
  assert.match(ts, new RegExp(`REASON_MAX = ${REASON_MAX};`));
});

test('a rejection records the reason and who decided, from the signed-in account', () => {
  const now = new Date('2026-12-13T10:00:00Z');
  assert.equal(buildDecision({ status: 'rejected', reason: 'short', actor, now }).ok, false);
  assert.equal(buildDecision({ status: 'deleted', actor, now }).ok, false);
  const { decision } = buildDecision({ status: 'rejected', reason: ' Signature does not match the ID. ', actor, now });
  assert.deepEqual(decision, {
    status: 'rejected', reason: 'Signature does not match the ID.', byUid: 'staff-1', byName: 'Fatima Bello', byRole: 'compliance', at: '2026-12-13T10:00:00.000Z',
  });
});

test('approve and processing need no reason, and any reason sent is dropped', () => {
  const { decision } = buildDecision({ status: 'approved', reason: '<b>ignored</b>', actor });
  assert.equal(decision.reason, null);
  assert.equal(buildDecision({ status: 'processing', actor }).decision.reason, null);
});

test('the email reason comes from the stored decision, only while the record is rejected', () => {
  const decision = { status: 'rejected', reason: 'Missing page 2' };
  assert.equal(rejectionReasonOf({ status: 'rejected', decision }), 'Missing page 2');
  assert.equal(rejectionReasonOf({ status: 'approved', decision }), null);
  assert.equal(rejectionReasonOf({ status: 'rejected', decision: { status: 'approved', reason: 'x' } }), null);
  assert.equal(rejectionReasonOf({ status: 'rejected' }), null);
});

test('the rejection email shows the reason, escaped', () => {
  const { html, text } = decisionEmail({ collection: 'agentsCDD', decision: 'rejected', name: 'Ada', reason: 'Your <script>alert(1)</script> & ID\nis unclear' });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt; &amp; ID<br>is unclear'));
  assert.ok(html.includes('The reason we gave'));
  assert.ok(text.includes('> Your <script>alert(1)</script> & ID'));
  const approved = decisionEmail({ collection: 'agentsCDD', decision: 'approved', name: 'Ada', reason: 'not shown' });
  assert.ok(!approved.html.includes('not shown'));
});

test('the status update email (PUT route) shows the reason for a rejection, escaped', () => {
  const { html } = formStatusEmail({ formType: 'KYC', status: 'rejected', reference: 'r1', reason: '<img src=x> blurry', dashboardUrl: 'https://nemforms.com/signin' });
  assert.ok(html.includes('&lt;img src=x&gt; blurry'));
  assert.ok(!html.includes('<img src=x>'));
});

test('a declined claim records who declined it', () => {
  const block = initialClaimBlock(1);
  const out = applyTransition(block, { step: 'declined', reason: 'The loss happened before cover began.' }, { kind: 'staff', uid: 's1', name: 'Kunle Ade' }, 2);
  assert.equal(out.claim.decision.byName, 'Kunle Ade');
  assert.equal(out.claim.decision.reason, 'The loss happened before cover began.');
});
