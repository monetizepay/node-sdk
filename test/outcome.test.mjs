import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPaymentOutcome } from '../dist/esm/index.js';

const p = (state, failure_code = null, partial_approval = null) => ({ state, failure_code, partial_approval, amount_refunded_cents: 0 });

const cases = [
  [p('succeeded'), 'paid'],
  [p('pending'), 'pending'],
  [p('processing'), 'pending'],
  [p('canceled', 'canceled_on_terminal'), 'canceled'],
  [p('expired', 'expired'), 'expired'],
  [p('failed', 'card_declined'), 'declined'],
  [p('failed', 'nonce_invalid'), 'declined'],
  [p('failed', 'processor_rejected'), 'declined'],
  [p('failed', 'card_not_saved'), 'declined'],
  [p('failed', 'duplicate_transaction'), 'duplicate'],
  [p('failed', 'partial_approval', { reversed: true }), 'declined'],
  [p('failed', 'partial_approval', { reversed: false }), 'declined_hold_standing'],
  [p('failed', 'partial_approval', null), 'declined_hold_standing'],
  [p('failed', 'processor_unverified'), 'unknown'],
  [p('failed', 'amount_mismatch'), 'unknown'],
  [p('failed', 'transaction_not_found'), 'unknown'],
  [p('failed', 'terminal_error'), 'unknown'],
  [p('failed', 'something_new'), 'unknown'],
  [p('failed', null), 'unknown'],
  [p('mystery'), 'unknown'],
];

for (const [payment, expected] of cases) {
  test(`${payment.state}/${payment.failure_code}/${JSON.stringify(payment.partial_approval)} reads ${expected}`, () => {
    assert.equal(readPaymentOutcome(payment), expected);
  });
}
