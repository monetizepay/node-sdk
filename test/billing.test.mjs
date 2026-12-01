// 0.2.0 billing: keys, retries, unknown outcomes, test-mode refusals and advanceAndWait.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ConflictError, ConnectionError, InvalidRequestError, MonetizePayError, OutcomeUnknownError, PaymentError,
  PermissionError,
} from '../dist/esm/index.js';
import { LIVE_KEY, apiError, client } from './helpers.mjs';

const SUB = Object.freeze({ object: 'subscription', id: 'sub_1', status: 'active' });
const INVOICE = Object.freeze({ object: 'invoice', id: 'in_1', status: 'paid' });
const SUB_PARAMS = Object.freeze({ customer: 'cus_1', items: [{ price: 'price_1' }], default_payment_method: 'pm_1' });
const clock = (status, extra = {}) => ({ status: 200, body: { object: 'test_helpers.test_clock', id: 'clock_1', status, frozen_time: 5, ...extra } });

test('subscriptions.create: a random key per call, reused on its own retries', async () => {
  const { mp, fetch } = client([
    apiError(502, 'upstream_error', 'processor_unavailable'),
    { status: 200, body: SUB },
    { status: 200, body: SUB },
  ]);
  await mp.subscriptions.create(SUB_PARAMS);
  const [first, retry] = fetch.calls;
  assert.match(first.headers['idempotency-key'], /^sdk_[0-9a-f-]{36}$/);
  assert.equal(retry.headers['idempotency-key'], first.headers['idempotency-key']);
  assert.equal(retry.body, first.body);
  await mp.subscriptions.create(SUB_PARAMS);
  assert.notEqual(fetch.calls[2].headers['idempotency-key'], first.headers['idempotency-key']);
});

test("subscriptions.create sends the caller's key", async () => {
  const { mp, fetch } = client([{ status: 200, body: SUB }]);
  const sub = await mp.subscriptions.create(SUB_PARAMS, { idempotencyKey: 'purchase-user_42-1' });
  assert.equal(fetch.calls[0].headers['idempotency-key'], 'purchase-user_42-1');
  assert.equal(sub.lastResponse.idempotencyKey, 'purchase-user_42-1');
});

test('subscriptions.create with no answer after the retries: OutcomeUnknownError, never a decline', async () => {
  const { mp, fetch } = client(Array(3).fill({ throw: new TypeError('fetch failed') }));
  const error = await mp.subscriptions.create(SUB_PARAMS).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.ok(!(error instanceof PaymentError));
  assert.equal(fetch.calls.length, 3);
  assert.equal(new Set(fetch.calls.map((c) => c.headers['idempotency-key'])).size, 1);
});

test('invoices.pay: invoice_reconciling (Retry-After 300) is thrown at once as unknown, with retryAfter', async () => {
  const { mp, fetch, sleeps } = client([apiError(409, 'conflict', 'invoice_reconciling', {}, { 'retry-after': '300' })]);
  const error = await mp.invoices.pay('in_1').catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(error.code, 'invoice_reconciling');
  assert.equal(error.retryAfter, 300);
  assert.equal(fetch.calls.length, 1);
  assert.deepEqual(sleeps, []);
});

test('invoices.pay: invoice_payment_in_progress is unknown on pay', async () => {
  const { mp } = client([apiError(409, 'conflict', 'invoice_payment_in_progress', {}, { 'retry-after': '30' })]);
  const error = await mp.invoices.pay('in_1').catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
});

test('invoices.void: invoice_reconciling is a conflict, not unknown (no key, nothing was voided)', async () => {
  const { mp, fetch } = client([apiError(409, 'conflict', 'invoice_reconciling', {}, { 'retry-after': '300' })]);
  const error = await mp.invoices.void('in_1').catch((e) => e);
  assert.ok(error instanceof ConflictError);
  assert.ok(!(error instanceof OutcomeUnknownError));
  assert.equal(error.retryAfter, 300);
  assert.equal(fetch.calls[0].headers['idempotency-key'], undefined);
  assert.equal(fetch.calls.length, 1);
});

test('invoices.pay: a card decline is a PaymentError that says declined', async () => {
  const { mp } = client([apiError(402, 'payment_error', 'card_declined', { invoice: 'in_1', payment: 'pay_1', decline_code: 'insufficient_funds' })]);
  const error = await mp.invoices.pay('in_1').catch((e) => e);
  assert.ok(error instanceof PaymentError);
  assert.equal(error.declined, true);
  assert.equal(error.raw.invoice, 'in_1');
});

test('invoices.pay: the paid invoice comes back', async () => {
  const { mp } = client([{ status: 200, body: INVOICE }]);
  const invoice = await mp.invoices.pay('in_1', { payment_method: 'pm_2' });
  assert.equal(invoice.status, 'paid');
});

test('subscriptions.update: 409 subscription_changed is retried with the same key and body', async () => {
  const { mp, fetch, sleeps } = client([
    apiError(409, 'conflict', 'subscription_changed', {}, { 'retry-after': '1' }),
    { status: 200, body: SUB },
  ]);
  await mp.subscriptions.update('sub_1', { items: [{ id: 'si_1', price: 'price_2' }], proration_behavior: 'always_invoice' });
  assert.equal(fetch.calls.length, 2);
  assert.equal(fetch.calls[0].headers['idempotency-key'], fetch.calls[1].headers['idempotency-key']);
  assert.equal(fetch.calls[0].body, fetch.calls[1].body);
  assert.deepEqual(sleeps, [1000]);
});

test('subscriptions.update: renewal_due (Retry-After 120) is a conflict thrown at once, not unknown', async () => {
  const { mp, fetch } = client([apiError(409, 'conflict', 'renewal_due', {}, { 'retry-after': '120' })]);
  const error = await mp.subscriptions.update('sub_1', { items: [{ id: 'si_1', price: 'price_2' }] }).catch((e) => e);
  assert.ok(error instanceof ConflictError);
  assert.ok(!(error instanceof OutcomeUnknownError));
  assert.equal(error.retryAfter, 120);
  assert.equal(fetch.calls.length, 1);
});

test('subscriptions.update: change_not_applied is not a decline and not retried', async () => {
  const { mp, fetch } = client([apiError(409, 'conflict', 'change_not_applied')]);
  const error = await mp.subscriptions.update('sub_1', { items: [{ id: 'si_1', price: 'price_2' }] }).catch((e) => e);
  assert.ok(error instanceof ConflictError);
  assert.ok(!(error instanceof PaymentError));
  assert.equal(fetch.calls.length, 1);
});

for (const code of ['checkout_outcome_unknown', 'subscription_create_unresolved', 'subscription_exists']) {
  test(`checkout.sessions.create: ${code} is a conflict, never retried`, async () => {
    const { mp, fetch } = client([apiError(409, 'conflict', code)]);
    const error = await mp.checkout.sessions.create({ mode: 'subscription', line_items: [{ price: 'price_1', quantity: 1 }], client_reference_id: 'user_42', success_url: 'https://a.example.com/ok' }).catch((e) => e);
    assert.ok(error instanceof ConflictError);
    assert.ok(!(error instanceof OutcomeUnknownError));
    assert.equal(fetch.calls.length, 1);
  });
}

for (const [name, run, code] of [
  ['subscriptions.cancel', (mp) => mp.subscriptions.cancel('sub_1'), 'subscription_changed'],
  ['subscriptions.cancelScheduledChange', (mp) => mp.subscriptions.cancelScheduledChange('sub_1'), 'subscription_changed'],
  ['invoices.void', (mp) => mp.invoices.void('in_1'), 'invoice_changed'],
]) {
  test(`${name}: no key, so even a "retry the same request" 409 (Retry-After 1) is sent once`, async () => {
    const { mp, fetch } = client([apiError(409, 'conflict', code, {}, { 'retry-after': '1' }), { status: 200, body: SUB }]);
    const error = await run(mp).catch((e) => e);
    assert.ok(error instanceof ConflictError);
    assert.equal(error.code, code);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].headers['idempotency-key'], undefined);
  });

  test(`${name}: no key, so a 503 temporarily_unavailable is sent once`, async () => {
    const { mp, fetch } = client([apiError(503, 'api_error', 'temporarily_unavailable'), { status: 200, body: SUB }]);
    await assert.rejects(run(mp));
    assert.equal(fetch.calls.length, 1);
  });
}

test('the card guard checks checkout metadata and client_reference_id before sending', async () => {
  const { mp, fetch } = client([]);
  const base = { line_items: [{ price: 'price_1', quantity: 1 }], success_url: 'https://a.example.com/ok' };
  for (const extra of [
    { metadata: { note: '4242 4242 4242 4242' } },
    { client_reference_id: '4242424242424242' },
    { subscription_data: { metadata: { a: '4761739001010010' } } },
    { customer_email: '4242424242424242@example.com' },
    { line_items: [{ price_data: { currency: 'usd', unit_amount: 100, product_data: { name: 'Pass 4242-4242-4242-4242' } }, quantity: 1 }] },
  ]) {
    const error = await mp.checkout.sessions.create({ ...base, ...extra }).catch((e) => e);
    assert.ok(error instanceof InvalidRequestError, JSON.stringify(extra));
  }
  assert.equal(fetch.calls.length, 0);
});

test('test helpers and test clocks refuse a live key before sending', async () => {
  const { mp, fetch } = client([], {}, LIVE_KEY);
  const calls = [
    () => mp.testHelpers.testClocks.create({ frozen_time: 1 }),
    () => mp.testHelpers.testClocks.retrieve('clock_1'),
    () => mp.testHelpers.testClocks.list(),
    () => mp.testHelpers.testClocks.advance('clock_1', 2),
    () => mp.testHelpers.testClocks.advanceAndWait('clock_1', 2),
    () => mp.testHelpers.testClocks.delete('clock_1'),
    () => mp.testHelpers.checkout.sessions.confirm('cs_1', { card: 'tok_visa' }),
    () => mp.testHelpers.invoices.resolveHold('in_1'),
    () => mp.testHelpers.paymentMethods.failNextCharges('pm_1', { outcome: 'card_declined' }),
    () => mp.testHelpers.paymentMethods.liftCardBlock('pm_1'),
  ];
  for (const call of calls) {
    const error = await call().catch((e) => e);
    assert.ok(error instanceof PermissionError);
    assert.equal(error.code, 'live_mode_unavailable');
  }
  assert.equal(fetch.calls.length, 0);
});

test('billing itself is not blocked locally for a live key (the server decides)', async () => {
  const { mp, fetch } = client([apiError(400, 'invalid_request', 'billing_unavailable')], {}, LIVE_KEY);
  const error = await mp.subscriptions.create(SUB_PARAMS).catch((e) => e);
  assert.equal(error.code, 'billing_unavailable');
  assert.equal(fetch.calls.length, 1);
});

test('testHelpers.checkout.sessions.confirm: 409 checkout_outcome_unknown is this charge unknown, never a conflict', async () => {
  const { mp, fetch } = client([apiError(409, 'conflict', 'checkout_outcome_unknown')]);
  const error = await mp.testHelpers.checkout.sessions.confirm('cs_1', { card: 'tok_unknownOutcome' }).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(error.outcomeUnknown, true);
  assert.equal(error.code, 'checkout_outcome_unknown');
  assert.match(error.idempotencyKey, /^sdk_/);
  assert.equal(fetch.calls.length, 1);
});

test('checkout.sessions.expire: 409 checkout_outcome_unknown stays a conflict (nothing was done)', async () => {
  const { mp } = client([apiError(409, 'conflict', 'checkout_outcome_unknown')]);
  const error = await mp.checkout.sessions.expire('cs_1').catch((e) => e);
  assert.ok(error instanceof ConflictError);
  assert.ok(!(error instanceof OutcomeUnknownError));
});

test('testClocks.advance: 503 billing_paused is a definite refusal, not unknown', async () => {
  const { mp, fetch } = client([apiError(503, 'internal_error', 'billing_paused', {}, { 'retry-after': '300' })]);
  const error = await mp.testHelpers.testClocks.advance('clock_1', 9).catch((e) => e);
  assert.ok(!(error instanceof OutcomeUnknownError));
  assert.equal(error.code, 'billing_paused');
  assert.equal(error.retryAfter, 300);
  assert.equal(fetch.calls.length, 1);
});

for (const [name, run] of [
  ['invoices.createPreview', (mp) => mp.invoices.createPreview({ subscription: 'sub_1' })],
  ['prices.previewDiscount', (mp) => mp.prices.previewDiscount('price_1', { promotion_code: 'X' })],
]) {
  test(`${name} writes nothing: a timeout is a ConnectionError, not unknown, and is sent once`, async () => {
    const { mp, fetch } = client([{ throw: new TypeError('fetch failed') }, { status: 200, body: { object: 'invoice' } }]);
    const error = await run(mp).catch((e) => e);
    assert.ok(error instanceof ConnectionError);
    assert.ok(!(error instanceof OutcomeUnknownError));
    assert.equal(fetch.calls.length, 1);
  });

  test(`${name}: a 500 is the API error, not unknown`, async () => {
    const { mp } = client([apiError(500, 'api_error', 'internal_error')]);
    const error = await run(mp).catch((e) => e);
    assert.ok(!(error instanceof OutcomeUnknownError));
    assert.equal(error.code, 'internal_error');
  });
}

test('testHelpers.checkout.sessions.confirm: no answer is unknown (it charges a sandbox card)', async () => {
  const { mp } = client(Array(3).fill({ throw: new TypeError('fetch failed') }));
  const error = await mp.testHelpers.checkout.sessions.confirm('cs_1', { card: 'tok_visa' }).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
});

test('advanceAndWait: advances, polls until ready, returns the clock', async () => {
  const { mp, fetch, sleeps } = client([clock('advancing'), clock('advancing'), clock('ready', { frozen_time: 9 })]);
  const result = await mp.testHelpers.testClocks.advanceAndWait('clock_1', 9, { pollMs: 1000 });
  assert.equal(result.status, 'ready');
  assert.equal(result.frozen_time, 9);
  assert.deepEqual(fetch.calls.map((c) => `${c.method} ${c.url.pathname}`), [
    'POST /v1/test_helpers/test_clocks/clock_1/advance',
    'GET /v1/test_helpers/test_clocks/clock_1',
    'GET /v1/test_helpers/test_clocks/clock_1',
  ]);
  assert.deepEqual(JSON.parse(fetch.calls[0].body), { frozen_time: 9 });
  assert.deepEqual(sleeps, [1000, 1000]);
});

test('advanceAndWait: a ready clock short of the target is returned with last_advance', async () => {
  const stopped = { last_advance: { stopped: 'invoice_held', detail: null, target_frozen_time: 9, failed_items: 0 } };
  const { mp } = client([clock('ready', { status_details: stopped })]);
  const result = await mp.testHelpers.testClocks.advanceAndWait('clock_1', 9);
  assert.equal(result.status_details.last_advance.stopped, 'invoice_held');
});

test('advanceAndWait: internal_failure throws test_clock_internal_failure', async () => {
  const { mp } = client([clock('advancing'), clock('internal_failure')]);
  const error = await mp.testHelpers.testClocks.advanceAndWait('clock_1', 9).catch((e) => e);
  assert.ok(error instanceof MonetizePayError);
  assert.equal(error.code, 'test_clock_internal_failure');
});

test('advanceAndWait: still advancing at timeoutMs throws test_clock_wait_timeout after a read at the deadline', async () => {
  const { mp, fetch, sleeps } = client(Array(10).fill(clock('advancing')));
  const error = await mp.testHelpers.testClocks.advanceAndWait('clock_1', 9, { timeoutMs: 2500, pollMs: 1000 }).catch((e) => e);
  assert.equal(error.code, 'test_clock_wait_timeout');
  assert.deepEqual(sleeps, [1000, 1000, 500]);
  assert.equal(fetch.calls.length, 4); // the advance, then reads at 1 s, 2 s and the 2.5 s deadline
});

test('advanceAndWait: timeoutMs below pollMs still reads once, at the deadline', async () => {
  const { mp, fetch, sleeps } = client([clock('advancing'), clock('ready')]);
  const result = await mp.testHelpers.testClocks.advanceAndWait('clock_1', 9, { timeoutMs: 1000 });
  assert.equal(result.status, 'ready');
  assert.deepEqual(sleeps, [1000]);
  assert.equal(fetch.calls.length, 2);
});

test('advanceAndWait: an abort during the wait ends it at once with one error shape', async () => {
  const controller = new AbortController();
  const { mp, fetch } = client([clock('advancing'), clock('ready')], {
    sleep: () => new Promise(() => { controller.abort(new Error('stop')); }), // never resolves on its own
  });
  const error = await mp.testHelpers.testClocks.advanceAndWait('clock_1', 9, { signal: controller.signal }).catch((e) => e);
  assert.ok(error instanceof MonetizePayError);
  assert.equal(error.code, 'test_clock_wait_aborted');
  assert.ok(!(error instanceof OutcomeUnknownError));
  assert.equal(fetch.calls.length, 1);
});

test('advanceAndWait: an abort before the advance is sent says nothing was sent', async () => {
  const controller = new AbortController();
  controller.abort();
  const { mp, fetch } = client([]);
  const error = await mp.testHelpers.testClocks.advanceAndWait('clock_1', 9, { signal: controller.signal }).catch((e) => e);
  assert.equal(error.code, 'aborted_before_send');
  assert.equal(fetch.calls.length, 0);
});

test('advanceAndWait: bad timing options are refused before sending', async () => {
  const { mp, fetch } = client([]);
  await assert.rejects(mp.testHelpers.testClocks.advanceAndWait('clock_1', 9, { pollMs: 5 }), TypeError);
  await assert.rejects(mp.testHelpers.testClocks.advanceAndWait('clock_1', 9, { pollMs: 400 }), TypeError);
  const a = new AbortController();
  const b = new AbortController();
  await assert.rejects(mp.testHelpers.testClocks.advanceAndWait('clock_1', 9, { signal: a.signal }, { signal: b.signal }), TypeError);
  await assert.rejects(mp.testHelpers.testClocks.advanceAndWait('clock_1', 9, { timeoutMs: 0 }), TypeError);
  assert.equal(fetch.calls.length, 0);
});

test('webhookEndpoints.create passes the Stripe flags through', async () => {
  const { mp, fetch } = client([{ status: 200, body: { object: 'webhook_endpoint', id: 'whk_1', secret: 'whsec_x' } }]);
  await mp.webhookEndpoints.create({ url: 'https://h.example.com/w', event_types: ['invoice.paid'], stripe_signature_header: true, stripe_compatible_payload: true });
  assert.deepEqual(JSON.parse(fetch.calls[0].body), { url: 'https://h.example.com/w', event_types: ['invoice.paid'], stripe_signature_header: true, stripe_compatible_payload: true });
});

test('an id that is not an id never reaches the URL', async () => {
  const { mp, fetch } = client([]);
  await assert.rejects(mp.invoices.pay('in_1/../x'), InvalidRequestError);
  await assert.rejects(mp.subscriptions.retrieve('4242424242424242'), InvalidRequestError);
  assert.equal(fetch.calls.length, 0);
});
