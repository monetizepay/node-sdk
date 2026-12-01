import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { test } from 'node:test';
import {
  ConflictError, ConnectionError, InvalidRequestError, OutcomeUnknownError, PaymentError,
  RateLimitError, UpstreamError,
} from '../dist/esm/index.js';
import { KEYED, PAYMENT, apiError, client } from './helpers.mjs';

const ok = { status: 201, body: PAYMENT };

test('a keyed write retries with the same key and the same body bytes', async () => {
  const { mp, fetch, sleeps } = client([
    { throw: new TypeError('fetch failed') },
    apiError(502, 'upstream_error', 'processor_unavailable'),
    ok,
  ]);
  const payment = await mp.payments.create(KEYED);
  assert.equal(payment.id, 'pay_01');
  assert.equal(fetch.calls.length, 3);
  const keys = new Set(fetch.calls.map((c) => c.headers['idempotency-key']));
  const bodies = new Set(fetch.calls.map((c) => c.body));
  assert.equal(keys.size, 1);
  assert.equal(bodies.size, 1);
  assert.deepEqual(sleeps, [1000, 4000]);
});

test('every attempt refuses redirects', async () => {
  const { mp, fetch } = client([ok]);
  await mp.payments.create(KEYED);
  assert.equal(fetch.calls[0].redirect, 'error');
});

test('no answer on a payment, retries used up: OutcomeUnknownError, never a decline', async () => {
  const { mp, fetch } = client([
    { throw: new TypeError('fetch failed') },
    { throw: new TypeError('fetch failed') },
    { throw: new TypeError('fetch failed') },
  ]);
  const error = await mp.payments.create(KEYED).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.ok(!(error instanceof PaymentError));
  assert.equal(error.outcomeUnknown, true);
  assert.equal(error.code, 'connection_error');
  assert.equal(error.idempotencyKey, 'sdk:payment:mch_01:ord_a1');
  assert.equal(error.platformReference, 'ord_a1');
  assert.equal(fetch.calls.length, 3);
});

test('the nonce never appears in an error, its JSON or its inspection', async () => {
  const { mp } = client([apiError(502, 'upstream_error', 'processor_unavailable')], { maxRetries: 0 });
  const error = await mp.payments.create(KEYED).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  for (const text of [JSON.stringify(error), inspect(error, { depth: 10 }), String(error), error.stack]) {
    assert.ok(!text.includes('SECRET'), text);
  }
});

test('502 processor_unavailable after the retries is unknown, with the API code kept', async () => {
  const answers = Array(3).fill(apiError(502, 'upstream_error', 'processor_unavailable'));
  const { mp } = client(answers);
  const error = await mp.payments.create(KEYED).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(error.code, 'processor_unavailable');
  assert.equal(error.statusCode, 502);
  assert.equal(error.requestId, 'req_test');
});

test('a timeout on a write is unknown', async () => {
  const { mp } = client([
    (call) => new Promise((_, reject) => call.signal.addEventListener('abort', () => reject(new Error('aborted')))),
  ], { maxRetries: 0, timeoutMs: 5 });
  const error = await mp.payments.create(KEYED).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(error.code, 'timeout');
});

test('a 2xx that cannot be read on a write is unknown', async () => {
  const { mp } = client([{ status: 201, body: 'not json' }], { maxRetries: 0 });
  const error = await mp.payments.create(KEYED).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(error.code, 'response_unreadable');
});

test('a read with no answer is a ConnectionError, after retries', async () => {
  const { mp, fetch } = client(Array(3).fill({ throw: new TypeError('fetch failed') }));
  const error = await mp.payments.retrieve('pay_01').catch((e) => e);
  assert.ok(error instanceof ConnectionError);
  assert.equal(error.outcomeUnknown, false);
  assert.equal(fetch.calls.length, 3);
});

test('payment_in_progress waits Retry-After, then the same request', async () => {
  const { mp, fetch, sleeps } = client([
    apiError(409, 'conflict', 'payment_in_progress', {}, { 'retry-after': '2' }),
    ok,
  ]);
  await mp.payments.create(KEYED);
  assert.deepEqual(sleeps, [2000]);
  assert.equal(fetch.calls[0].headers['idempotency-key'], fetch.calls[1].headers['idempotency-key']);
});

test('a Retry-After past maxRetryWaitMs is not slept on: thrown at once, still unknown on a payment', async () => {
  const { mp, fetch, sleeps } = client([
    apiError(409, 'conflict', 'payment_in_progress', {}, { 'retry-after': '60' }),
  ]);
  const error = await mp.payments.create(KEYED).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(error.code, 'payment_in_progress');
  assert.equal(error.retryAfter, 60);
  assert.equal(fetch.calls.length, 1);
  assert.deepEqual(sleeps, []);
});

test('429 is retried after Retry-After', async () => {
  const { mp, sleeps } = client([apiError(429, 'rate_limited', 'rate_limited', {}, { 'retry-after': '3' }), ok]);
  await mp.payments.create(KEYED);
  assert.deepEqual(sleeps, [3000]);
});

test('429 with retries used up is a RateLimitError', async () => {
  const { mp } = client([apiError(429, 'rate_limited', 'rate_limited', {}, { 'retry-after': '1' })], { maxRetries: 0 });
  const error = await mp.payments.retrieve('pay_01').catch((e) => e);
  assert.ok(error instanceof RateLimitError);
  assert.equal(error.retryAfter, 1);
});

for (const [status, type, code, Cls] of [
  [400, 'invalid_request', 'parameter_invalid', InvalidRequestError],
  [422, 'invalid_request', 'idempotency_key_reused', InvalidRequestError],
  [409, 'conflict', 'payment_resume_mismatch', ConflictError],
  [409, 'conflict', 'platform_reference_in_use', ConflictError],
  [402, 'payment_error', 'terminal_offline', PaymentError],
  [503, 'upstream_error', 'processor_not_connected', UpstreamError],
  [503, 'upstream_error', 'sandbox_processor_unconfigured', UpstreamError],
]) {
  test(`${status} ${code} is not retried and keeps its class`, async () => {
    const { mp, fetch } = client([apiError(status, type, code)]);
    const error = await mp.payments.create(KEYED).catch((e) => e);
    assert.ok(error instanceof Cls, error.name);
    assert.ok(!(error instanceof OutcomeUnknownError));
    assert.equal(error.code, code);
    assert.equal(fetch.calls.length, 1);
  });
}

test('terminal_offline is a 402 but not a decline', async () => {
  const { mp } = client([apiError(402, 'payment_error', 'terminal_offline')]);
  const error = await mp.payments.create({ ...KEYED, method: 'terminal', terminal_id: 'term_1', nonce: undefined }).catch((e) => e);
  assert.equal(error.declined, false);
});

test('payment_resume_method_unusable is unknown, not retried', async () => {
  const { mp, fetch } = client([apiError(409, 'conflict', 'payment_resume_method_unusable', {}, { 'retry-after': '30' })]);
  const error = await mp.payments.create({ amount_cents: 100, platform_reference: 'c1:a1', method: 'card_on_file', payment_method: 'pm_1', initiated_by: 'merchant' }).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(fetch.calls.length, 1);
});

test('a write with no key (webhook test) is never retried', async () => {
  const { mp, fetch } = client([{ throw: new TypeError('fetch failed') }]);
  const error = await mp.webhookEndpoints.test('whk_1').catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0].headers['idempotency-key'], undefined);
});

test('a PATCH or DELETE is never retried', async () => {
  const { mp, fetch } = client([apiError(500, 'internal_error', 'internal_error')]);
  await assert.rejects(mp.terminals.update('term_1', { label: 'Front' }));
  assert.equal(fetch.calls.length, 1);
});

test('maxRetries 0 sends once', async () => {
  const { mp, fetch } = client([apiError(502, 'upstream_error', 'processor_unavailable')], { maxRetries: 0 });
  await assert.rejects(mp.payments.create(KEYED), OutcomeUnknownError);
  assert.equal(fetch.calls.length, 1);
});

test('per-call maxRetries overrides the client', async () => {
  const { mp, fetch } = client(Array(4).fill(apiError(502, 'upstream_error', 'processor_unavailable')), { maxRetries: 0 });
  await assert.rejects(mp.payments.create(KEYED, { maxRetries: 3 }), OutcomeUnknownError);
  assert.equal(fetch.calls.length, 4);
});

test('maxRetries above 3 is refused', async () => {
  const { mp, fetch } = client([]);
  await assert.rejects(mp.payments.create(KEYED, { maxRetries: 4 }), TypeError);
  assert.equal(fetch.calls.length, 0);
});

test('a 5xx without our envelope on a write is unknown; a 4xx without it is not retried', async () => {
  const { mp, fetch } = client([{ status: 504, body: '<html>gateway</html>' }], { maxRetries: 0 });
  const error = await mp.payments.create(KEYED).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  const second = client([{ status: 404, body: '<html>nope</html>' }]);
  await assert.rejects(second.mp.payments.create(KEYED), OutcomeUnknownError);
  assert.equal(second.fetch.calls.length, 1);
  assert.equal(fetch.calls.length, 1);
});

test('an aborted write is unknown and not retried', async () => {
  const controller = new AbortController();
  const { mp, fetch } = client([
    (call) => new Promise((_, reject) => {
      call.signal.addEventListener('abort', () => reject(new Error('aborted')));
      controller.abort();
    }),
  ]);
  const error = await mp.payments.create(KEYED, { signal: controller.signal }).catch((e) => e);
  assert.ok(error instanceof OutcomeUnknownError);
  assert.equal(error.code, 'aborted');
  assert.equal(fetch.calls.length, 1);
});

test('an answer above the size bound is refused unread', async () => {
  const { mp } = client([{ status: 200, body: '{}', headers: { 'content-length': String(17 * 1024 * 1024) } }], { maxRetries: 0 });
  const error = await mp.payments.retrieve('pay_01').catch((e) => e);
  assert.ok(error instanceof ConnectionError);
  assert.equal(error.code, 'response_unreadable');
});
