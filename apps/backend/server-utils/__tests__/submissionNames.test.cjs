const test = require('node:test');
const assert = require('node:assert');
const { formNameOf, recipientNameOf } = require('../submissionNames.cjs');

test('forms that name the insured with nameOfInsured are not "Valued Customer" (L-14)', () => {
  assert.strictEqual(formNameOf({ nameOfInsured: ' Bola Ade ' }), 'Bola Ade');
  assert.strictEqual(recipientNameOf({ formData: { nameOfInsured: 'Bola Ade' } }), 'Bola Ade');
});

test('form name falls back through the fields forms use', () => {
  assert.strictEqual(formNameOf({ insuredFirstName: 'Ada', insuredSurname: 'Obi' }), 'Ada Obi');
  assert.strictEqual(formNameOf({ companyName: 'Kola Farms Ltd' }), 'Kola Farms Ltd');
  assert.strictEqual(formNameOf({ firstName: 'Musa', middleName: '', lastName: 'Bello' }), 'Musa Bello');
  assert.strictEqual(formNameOf({ firstName: 'Musa', surname: 'Bello' }), 'Musa Bello');
  assert.strictEqual(formNameOf({ claimantName: 'Efe' }), 'Efe');
  assert.strictEqual(formNameOf({ name: 42, companyName: 'X' }), 'X');
  assert.strictEqual(formNameOf(null), '');
});

test('the confirmation greets the person it is sent to, not the client named on the form', () => {
  assert.strictEqual(recipientNameOf({ accountName: 'Tunde (broker)', formData: { name: 'Client' } }), 'Tunde (broker)');
  assert.strictEqual(recipientNameOf({ guestName: 'Guest Person', formData: { name: 'Client' } }), 'Guest Person');
  assert.strictEqual(recipientNameOf({}), 'Valued Customer');
});
