import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InvalidRequestError } from '../dist/esm/index.js';
import { KEYED, PAYMENT, client } from './helpers.mjs';

const REFUND = { object: 'refund', id: 'rfd_1', payment_id: 'pay_01', kind: 'refund', state: 'succeeded' };

test('payment key is derived from merchant and platform_reference', async () => {
  const { mp, fetch } = client([{ status: 201, body: PAYMENT }, { status: 201, body: PAYMENT }]);
  const first = await mp.payments.create(KEYED);
  await mp.payments.create(KEYED);
  assert.equal(fetch.calls[0].headers['idempotency-key'], 'sdk:payment:mch_01:ord_a1');
  assert.equal(fetch.calls[1].headers['idempotency-key'], 'sdk:payment:mch_01:ord_a1');
  assert.equal(first.lastResponse.idempotencyKey, 'sdk:payment:mch_01:ord_a1');
});

test('card_on_file without merchant_id uses the account option, else a placeholder', async () => {
  const body = { amount_cents: 100, platform_reference: 'cyc7:a1', method: 'card_on_file', payment_method: 'pm_1', initiated_by: 'merchant' };
  const { mp, fetch } = client([{ status: 201, body: PAYMENT }, { status: 201, body: PAYMENT }]);
  await mp.payments.create(body, { account: 'mch_9' });
  await mp.payments.create(body);
  assert.equal(fetch.calls[0].headers['idempotency-key'], 'sdk:payment:mch_9:cyc7:a1');
  assert.equal(fetch.calls[0].headers['zeropoint-account'], 'mch_9');
  assert.equal(fetch.calls[1].headers['idempotency-key'], 'sdk:payment:_:cyc7:a1');
});

test('a caller key wins over the derived one', async () => {
  const { mp, fetch } = client([{ status: 201, body: PAYMENT }]);
  await mp.payments.create(KEYED, { idempotencyKey: 'order-77-attempt-1' });
  assert.equal(fetch.calls[0].headers['idempotency-key'], 'order-77-attempt-1');
});

test('a reference that does not fit the header is hashed, deterministically', async () => {
  const ref = `ref ${'x'.repeat(240)}`;
  const { mp, fetch } = client([{ status: 201, body: PAYMENT }, { status: 201, body: PAYMENT }]);
  await mp.payments.create({ ...KEYED, platform_reference: ref });
  await mp.payments.create({ ...KEYED, platform_reference: ref });
  const key = fetch.calls[0].headers['idempotency-key'];
  assert.match(key, /^sdk:payment:h:[0-9a-f]{64}$/);
  assert.equal(fetch.calls[1].headers['idempotency-key'], key);
});

test('refund key: payment and amount; full refund says remaining', async () => {
  const { mp, fetch } = client([{ status: 201, body: REFUND }, { status: 201, body: REFUND }, { status: 201, body: REFUND }]);
  await mp.payments.refund('pay_01', { amount_cents: 500 });
  await mp.payments.refund('pay_01');
  await mp.payments.refund('pay_01', { amount_cents: 500 }, { idempotencyKey: 'second-equal-partial' });
  assert.equal(fetch.calls[0].headers['idempotency-key'], 'sdk:refund:pay_01:500');
  assert.equal(fetch.calls[0].body, '{"amount_cents":500}');
  assert.equal(fetch.calls[1].headers['idempotency-key'], 'sdk:refund:pay_01:remaining');
  assert.equal(fetch.calls[1].body, '{}');
  assert.equal(fetch.calls[2].headers['idempotency-key'], 'second-equal-partial');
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
  assert.match(a, /^sdk_[0-9a-f-]{36}$/);
  assert.equal(a, b);
  assert.notEqual(b, c);
});

test('customers and webhooks get a key too (optional on the API, never left out here)', async () => {
  const { mp, fetch } = client([{ status: 201, body: { id: 'cus_1' } }, { status: 201, body: { id: 'whk_1' } }, { status: 200, body: { id: 'whk_1' } }]);
  await mp.customers.create({ email: 'a@example.com' });
  await mp.webhookEndpoints.create({ url: 'https://hooks.example.com/webhooks/zeropoint' });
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

test('idempotentReplayed is reported', async () => {
  const { mp } = client([{ status: 201, body: PAYMENT, headers: { 'idempotent-replayed': 'true' } }]);
  const payment = await mp.payments.create(KEYED);
  assert.equal(payment.lastResponse.idempotentReplayed, true);
  assert.equal(payment.lastResponse.requestId, 'req_test');
  assert.ok(!Object.keys(payment).includes('lastResponse'));
  assert.ok(!JSON.stringify(payment).includes('lastResponse'));
});
