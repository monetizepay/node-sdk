// Tests for the findings of independent review 1 (FABLE-REVIEW-1.txt).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ConflictError, ConnectionError, InvalidRequestError, MonetizePayError, OutcomeUnknownError,
  PaymentError, readPaymentOutcome,
} from '../dist/esm/index.js';
import { KEYED, PAYMENT, apiError, client, jsonResponse } from './helpers.mjs';

// ---- M2: answers to payments.create that leave a payment possibly existing

for (const [status, type, code, headers] of [
  [409, 'conflict', 'platform_reference_in_use', {}],
  [409, 'conflict', 'payment_resume_mismatch', {}],
  [422, 'invalid_request', 'idempotency_key_reused', {}],
  [409, 'conflict', 'nonce_already_used', { 'retry-after': '120' }],
]) {
  test(`M2: payments.create ${status} ${code} carries paymentMayExist and the reference`, async () => {
    const { mp, fetch } = client([apiError(status, type, code, {}, headers)]);
    const error = await mp.payments.create(KEYED).catch((e) => e);
    assert.ok(error instanceof MonetizePayError);
    assert.equal(error.paymentMayExist, true);
    assert.equal(error.platformReference, 'ord_a1');
    assert.equal(fetch.calls.length, 1);
  });
}

test('M2: an ordinary refusal on create says no payment is implied, but still names the reference', async () => {
  const { mp } = client([apiError(400, 'invalid_request', 'parameter_invalid')]);
  const error = await mp.payments.create(KEYED).catch((e) => e);
  assert.equal(error.paymentMayExist, false);
  assert.equal(error.platformReference, 'ord_a1');
});

test('M2: 408 on a write is unknown', async () => {
  const { mp } = client([apiError(408, 'invalid_request', 'request_timeout')]);
  const error = await mp.payments.create(KEYED).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(error.paymentMayExist, true);
});

test('M2: a 402 on payments.create is never a decline; on a card save it can be', async () => {
  const { mp } = client([
    apiError(402, 'payment_error', 'card_declined'),
    apiError(402, 'payment_error', 'card_not_saved'),
  ]);
  const onCreate = await mp.payments.create(KEYED).catch((e) => e);
  assert.ok(onCreate instanceof PaymentError);
  assert.equal(onCreate.declined, false);
  const onSave = await mp.paymentMethods.create({ customer: 'cus_1', nonce: 'n-abc', consent: { agreed_at: 1 } }).catch((e) => e);
  assert.equal(onSave.declined, true);
});

test('M2: errors from other routes do not claim a payment may exist', async () => {
  const { mp } = client([apiError(409, 'conflict', 'payment_state_invalid')]);
  const error = await mp.payments.void('pay_01').catch((e) => e);
  assert.ok(error instanceof ConflictError);
  assert.equal(error.paymentMayExist, false);
});

// ---- M3: refunded balance and replayed answers

test('M3: a succeeded payment with a refunded balance is not plainly paid', () => {
  assert.equal(readPaymentOutcome({ ...PAYMENT, amount_refunded_cents: 4900 }), 'paid_refunded');
  assert.equal(readPaymentOutcome({ ...PAYMENT, amount_refunded_cents: 100 }), 'paid_refunded');
  assert.equal(readPaymentOutcome({ ...PAYMENT, amount_refunded_cents: 0 }), 'paid');
  assert.equal(readPaymentOutcome({ state: 'succeeded', failure_code: null, partial_approval: null }), 'unknown');
});

test('M3/L5: create refuses an answer for another reference or amount, as unknown', async () => {
  const { mp } = client([{ status: 201, body: { ...PAYMENT, platform_reference: 'other' } }, { status: 201, body: { ...PAYMENT, amount_cents: 1 } }]);
  for (let i = 0; i < 2; i++) {
    const error = await mp.payments.create(KEYED).catch((e) => e);
    assert.ok(error instanceof OutcomeUnknownError);
    assert.equal(error.code, 'response_mismatch');
    assert.equal(error.platformReference, 'ord_a1');
  }
});

// ---- M4: the whole body is guarded

test('M4: card fields anywhere in a body are refused before sending', async () => {
  const { mp, fetch } = client([]);
  for (const extra of [
    { card_number: 'x' }, { cvv: '123' }, { cvc: '123' }, { exp_month: 12 }, { expiry: '12/30' },
    { pan: 'x' }, { card: { number: 'x' } }, { security_code: '123' },
  ]) {
    const error = await mp.payments.create({ ...KEYED, ...extra }).catch((e) => e);
    assert.ok(error instanceof InvalidRequestError, JSON.stringify(extra));
  }
  assert.equal(fetch.calls.length, 0);
});

test('M4: a card number in any field or nested value is refused, never echoed', async () => {
  const { mp, fetch } = client([]);
  for (const params of [
    { ...KEYED, anything: '4242 4242 4242 4242' },
    { ...KEYED, deep: { list: ['ok', { x: '4242424242424242' }] } },
    { ...KEYED, amount_cents: 4242424242424242 },
    { ...KEYED, save_payment_method: { customer: 'cus_1', consent: { agreed_at: 1, reference: '4242424242424242' } } },
  ]) {
    const error = await mp.payments.create(params).catch((e) => e);
    assert.ok(error instanceof InvalidRequestError);
    assert.ok(!error.message.includes('4242'));
  }
  const customer = await mp.customers.create({ name: '4242424242424242' }).catch((e) => e);
  assert.ok(customer instanceof InvalidRequestError);
  assert.equal(fetch.calls.length, 0);
});

test('M4: metadata may use card-like key names, but not card numbers', async () => {
  const { mp, fetch } = client([{ status: 201, body: PAYMENT }]);
  await mp.payments.create({ ...KEYED, metadata: { card: 'gift', number: '7', exp: 'soon' } });
  assert.equal(fetch.calls.length, 1);
  await assert.rejects(mp.payments.create({ ...KEYED, metadata: { card: '4242424242424242' } }), InvalidRequestError);
});

test('M4: the top-level nonce keeps its own rule', async () => {
  const { mp, fetch } = client([{ status: 201, body: PAYMENT }]);
  // A letter in the nonce: always accepted.
  await mp.payments.create({ ...KEYED, nonce: 'tok_visa' });
  await assert.rejects(mp.payments.create({ ...KEYED, nonce: '4242-4242-4242-4242' }), InvalidRequestError);
  assert.equal(fetch.calls.length, 1);
});

test('M4: an absurdly nested body is refused', async () => {
  const { mp } = client([]);
  let deep = {};
  for (let i = 0; i < 40; i++) deep = { a: deep };
  await assert.rejects(mp.payments.create({ ...KEYED, metadata: undefined, extra: deep }), InvalidRequestError);
});

// ---- L1: Retry-After honored on a bare 5xx

test('L1: a bare 503 with Retry-After waits for it, or stops when it is too long', async () => {
  const short = client([{ status: 503, body: '<html/>', headers: { 'retry-after': '3' } }, { status: 201, body: PAYMENT }]);
  await short.mp.payments.create(KEYED);
  assert.deepEqual(short.sleeps, [3000]);
  const long = client([{ status: 503, body: '<html/>', headers: { 'retry-after': '30' } }]);
  const error = await long.mp.payments.create(KEYED).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(error.retryAfter, 30);
  assert.equal(long.fetch.calls.length, 1);
});

// ---- L2: internal_error is retried once

test('L2: 500 internal_error is retried once only', async () => {
  const { mp, fetch } = client(Array(3).fill(apiError(500, 'internal_error', 'internal_error')));
  await assert.rejects(mp.payments.create(KEYED), OutcomeUnknownError);
  assert.equal(fetch.calls.length, 2);
});

// ---- L3: abort

test('L3: a signal aborted before the call sends nothing and is not unknown', async () => {
  const { mp, fetch } = client([]);
  const controller = new AbortController();
  controller.abort();
  const error = await mp.payments.create(KEYED, { signal: controller.signal }).catch((e) => e);
  assert.ok(error instanceof MonetizePayError);
  assert.ok(!(error instanceof OutcomeUnknownError));
  assert.equal(error.code, 'aborted_before_send');
  assert.equal(fetch.calls.length, 0);
});

test('L3: an abort during a retry wait ends the wait at once, as unknown on a write', async () => {
  const controller = new AbortController();
  const fetch = async () => jsonResponse(502, { error: { type: 'upstream_error', code: 'processor_unavailable', message: 'm', param: null } });
  const { MonetizePay } = await import('../dist/esm/index.js');
  const mp = new MonetizePay('zp_test_x', {
    fetch,
    sleep: () => new Promise(() => {}), // never ends by itself
    now: () => 0,
  });
  const pending = mp.payments.create(KEYED, { signal: controller.signal }).catch((e) => e);
  setTimeout(() => controller.abort(), 5);
  const error = await pending;
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(error.code, 'aborted');
});

// ---- L4: repeated cursor

test('L4: listAll stops when the service repeats a cursor', async () => {
  const page = { status: 200, body: { object: 'list', data: [{ id: 'evt_1' }], has_more: true, next_cursor: 'c1' } };
  const { mp, fetch } = client([page, page, page]);
  await assert.rejects(async () => { for await (const _ of mp.events.listAll()) { /* drain */ } }, (e) => e.code === 'response_invalid');
  assert.equal(fetch.calls.length, 2);
});

// ---- L5: answer shape

test('L5: an answer of the wrong kind is refused: unknown on a write, invalid on a read', async () => {
  const { mp } = client([{ status: 201, body: [] }, { status: 200, body: { object: 'refund', id: 'rfd_1' } }]);
  await assert.rejects(mp.payments.create(KEYED), OutcomeUnknownError);
  const read = await mp.payments.retrieve('pay_01').catch((e) => e);
  assert.equal(read.code, 'response_invalid');
  assert.ok(!(read instanceof OutcomeUnknownError));
});

// ---- L6: a fetch without web-stream bodies

test('L6: a node-fetch style answer (no getReader) is read', async () => {
  const text = JSON.stringify(PAYMENT);
  const response = {
    status: 200, ok: true, body: { pipe() {} },
    headers: new Headers({ 'content-type': 'application/json' }),
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  };
  const { mp } = client([() => response]);
  const payment = await mp.payments.retrieve('pay_01');
  assert.equal(payment.id, 'pay_01');
});

test('L6: such an answer above the size bound is refused', async () => {
  const response = {
    status: 200, ok: true, body: null,
    headers: new Headers(),
    arrayBuffer: async () => new ArrayBuffer(16 * 1024 * 1024 + 1),
  };
  const { mp } = client([() => response], { maxRetries: 0 });
  await assert.rejects(mp.payments.retrieve('pay_01'), ConnectionError);
});

// ---- Recheck 1: N1, N2, N3

test('N1: a null idempotencyKey does not get a partial refund past the rule', async () => {
  const { mp, fetch } = client([]);
  await assert.rejects(mp.payments.refund('pay_01', { amount_cents: 5 }, { idempotencyKey: null }), (e) => e.code === 'idempotency_key_required');
  assert.equal(fetch.calls.length, 0);
});

test('N2: a card-shaped id never goes into a URL', async () => {
  const { mp, fetch } = client([]);
  await assert.rejects(mp.payments.retrieve('4111111111111111'), InvalidRequestError);
  assert.equal(fetch.calls.length, 0);
});

test('N3: values serialized through toJSON or boxed strings are guarded as sent', async () => {
  const { mp, fetch } = client([]);
  await assert.rejects(mp.payments.create({ ...KEYED, description: { toJSON: () => '4242424242424242' } }), InvalidRequestError);
  // eslint-disable-next-line no-new-wrappers
  await assert.rejects(mp.payments.create({ ...KEYED, description: new String('4242424242424242') }), InvalidRequestError);
  assert.equal(fetch.calls.length, 0);
});
