const assert = require('node:assert/strict');
const { test } = require('node:test');

test('require() returns the same API as import', () => {
  const sdk = require('../dist/cjs/index.js');
  assert.equal(typeof sdk.MonetizePay, 'function');
  assert.equal(typeof sdk.readPaymentOutcome, 'function');
  assert.equal(typeof sdk.constructEvent, 'function');
  assert.equal(typeof sdk.OutcomeUnknownError, 'function');
  const mp = new sdk.MonetizePay('zp_test_abc', { fetch: async () => {} });
  assert.equal(mp.livemode, false);
});
