import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InvalidRequestError } from '../dist/esm/index.js';
import { KEYED, PAYMENT, client } from './helpers.mjs';

const REFUND = { object: 'refund', id: 'rfd_1', payment_id: 'pay_01', kind: 'refund', state: 'succeeded' };
const RANDOM = /^sdk_[0-9a-f-]{36}$/;
const PAY = { status: 201, body: PAYMENT };

test('payments.create: a random key per call, the same key for that call\'s retries', async () => {
  const { mp, fetch } = client([{ throw: new TypeError('x') }, PAY, PAY]);
  const first = await mp.payments.create(KEYED);
  await mp.payments.create(KEYED);
  const [a, b, c] = fetch.calls.map((x) => x.headers['idempotency-key']);
  assert.match(a, RANDOM);
  assert.equal(a, b, 'the retry reuses the key');
  assert.notEqual(b, c, 'a new call gets a new key');
  assert.equal(first.lastResponse.idempotencyKey, a);
});

test('payments.create: a caller key wins', async () => {
  const { mp, fetch } = client([PAY]);
  await mp.payments.create(KEYED, { idempotencyKey: 'order-77-attempt-1' });
  assert.equal(fetch.calls[0].headers['idempotency-key'], 'order-77-attempt-1');
});

test('a full refund uses a key derived from the payment', async () => {
  const { mp, fetch } = client([{ status: 201, body: REFUND }, { status: 201, body: REFUND }]);
  await mp.payments.refund('pay_01');
  await mp.payments.refund('pay_01');
  assert.equal(fetch.calls[0].headers['idempotency-key'], 'sdk:refund:pay_01:remaining');
  assert.equal(fetch.calls[1].headers['idempotency-key'], 'sdk:refund:pay_01:remaining');
  assert.equal(fetch.calls[0].body, '{}');
});

test('a partial refund without a key is refused before sending', async () => {
  const { mp, fetch } = client([]);
  const error = await mp.payments.refund('pay_01', { amount_cents: 500 }).catch((e) => e);
  assert.ok(error instanceof InvalidRequestError);
  assert.equal(error.code, 'idempotency_key_required');
  assert.equal(fetch.calls.length, 0);
});

test('two partial refunds of the same amount with their own keys are two requests', async () => {
  const { mp, fetch } = client([{ status: 201, body: REFUND }, { status: 201, body: { ...REFUND, id: 'rfd_2' } }]);
  await mp.payments.refund('pay_01', { amount_cents: 500 }, { idempotencyKey: 'return-1' });
  await mp.payments.refund('pay_01', { amount_cents: 500 }, { idempotencyKey: 'return-2' });
  assert.deepEqual(fetch.calls.map((c) => c.headers['idempotency-key']), ['return-1', 'return-2']);
  assert.equal(fetch.calls[0].body, '{"amount_cents":500}');
});

test('a full refund can still take a caller key (after a settle, for one)', async () => {
  const { mp, fetch } = client([{ status: 201, body: REFUND }]);
  await mp.payments.refund('pay_01', {}, { idempotencyKey: 'after-settle' });
  assert.equal(fetch.calls[0].headers['idempotency-key'], 'after-settle');
});

test('void and cancel keys are per payment', async () => {
  const { mp, fetch } = client([{ status: 201, body: REFUND }, { status: 200, body: PAYMENT }]);
  await mp.payments.void('pay_01');
  await mp.payments.cancel('pay_01');
  assert.equal(fetch.calls[0].headers['idempotency-key'], 'sdk:void:pay_01');
  assert.equal(fetch.calls[1].headers['idempotency-key'], 'sdk:cancel:pay_01');
});

test('saved-card key is a hash: the nonce is never in it', async () => {
  const pm = { object: 'payment_method', id: 'pm_1' };
  const params = { customer: 'cus_1', nonce: 'nonce-SECRET-xyz', consent: { agreed_at: 1 }, merchant_id: 'mch_01' };
  const { mp, fetch } = client([{ status: 201, body: pm }, { status: 201, body: pm }]);
  await mp.paymentMethods.create(params);
  await mp.paymentMethods.create(params);
  const key = fetch.calls[0].headers['idempotency-key'];
  assert.match(key, /^sdk:payment_method:[0-9a-f]{64}$/);
  assert.ok(!key.includes('SECRET'));
  assert.equal(fetch.calls[1].headers['idempotency-key'], key);
});

test('other keyed creates get a random key, sent on every attempt', async () => {
  const merchant = { object: 'merchant', id: 'mch_2' };
  const { mp, fetch } = client([{ throw: new TypeError('x') }, { status: 201, body: merchant }, { status: 201, body: merchant }]);
  await mp.merchants.create({ display_name: 'Shop' });
  await mp.merchants.create({ display_name: 'Shop' });
  const [a, b, c] = fetch.calls.map((x) => x.headers['idempotency-key']);
  assert.match(a, RANDOM);
  assert.equal(a, b);
  assert.notEqual(b, c);
});

test('customers and webhooks get a key too (optional on the API, never left out here)', async () => {
  const { mp, fetch } = client([
    { status: 201, body: { object: 'customer', id: 'cus_1' } },
    { status: 201, body: { object: 'webhook_endpoint', id: 'whk_1' } },
    { status: 200, body: { object: 'webhook_endpoint', id: 'whk_1' } },
  ]);
  await mp.customers.create({ email: 'a@example.com' });
  await mp.webhookEndpoints.create({ url: 'https://hooks.example.com/webhooks/monetizepay' });
  await mp.webhookEndpoints.rotateSecret('whk_1');
  for (const call of fetch.calls) assert.ok(call.headers['idempotency-key']);
});

test('reads never send a key, and refuse one', async () => {
  const { mp, fetch } = client([{ status: 200, body: PAYMENT }]);
  await mp.payments.retrieve('pay_01');
  assert.equal(fetch.calls[0].headers['idempotency-key'], undefined);
  await assert.rejects(mp.payments.retrieve('pay_01', { idempotencyKey: 'x' }), InvalidRequestError);
});

test('a malformed key is refused before sending', async () => {
  const { mp, fetch } = client([]);
  for (const key of ['', 'has space', 'line\nbreak', 'x'.repeat(256), 'é']) {
    await assert.rejects(mp.payments.create(KEYED, { idempotencyKey: key }), InvalidRequestError);
  }
  assert.equal(fetch.calls.length, 0);
});

test('idempotentReplayed is reported on answers and on errors', async () => {
  const { mp } = client([
    { status: 201, body: PAYMENT, headers: { 'idempotent-replayed': 'true' } },
    { status: 402, body: { error: { type: 'payment_error', code: 'terminal_offline', message: 'm', param: null } }, headers: { 'idempotent-replayed': 'true' } },
  ]);
  const payment = await mp.payments.create(KEYED);
  assert.equal(payment.lastResponse.idempotentReplayed, true);
  assert.equal(payment.lastResponse.requestId, 'req_test');
  assert.ok(!Object.keys(payment).includes('lastResponse'));
  assert.ok(!JSON.stringify(payment).includes('lastResponse'));
  const error = await mp.payments.create(KEYED, { idempotencyKey: 'k1' }).catch((e) => e);
  assert.equal(error.idempotentReplayed, true);
});
