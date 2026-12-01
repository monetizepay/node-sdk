import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InvalidRequestError, looksLikeCardNumber } from '../dist/esm/index.js';
import { KEYED, client } from './helpers.mjs';

const CARDS = [
  '4242424242424242',
  '4242 4242 4242 4242',
  '4242-4242-4242-4242',
  '4242.4242.4242.4242',
  '4242 4242 4242 4242',
  '378282246310005',
  '3782 822463 10005',
  '5555555555554444',
  '6011111111111117',
  'ORD-4242424242424242',
  'card 4761739001010010 exp',
];
const NOT_CARDS = [
  'ord_a1',
  'inv-2044',
  '1733000000000',
  '12345678-2026-12-01',
  '555-867-5309',
  '4242424242424241',
  '1234567812345678',
  '4242 4242 42424242',
  'order 4242 4242 4242 424',
];

for (const text of CARDS) test(`card: ${JSON.stringify(text)}`, () => assert.equal(looksLikeCardNumber(text), true));
for (const text of NOT_CARDS) test(`not a card: ${JSON.stringify(text)}`, () => assert.equal(looksLikeCardNumber(text), false));

test('a card number in a payment field is refused before anything is sent, and never echoed', async () => {
  const { mp, fetch } = client([]);
  for (const params of [
    { ...KEYED, platform_reference: '4242424242424242' },
    { ...KEYED, description: 'paid with 4242 4242 4242 4242' },
    { ...KEYED, metadata: { note: '4242424242424242' } },
    { ...KEYED, metadata: { '4242424242424242': 'x' } },
    { ...KEYED, nonce: '4242424242424242' },
    { ...KEYED, nonce: '4242 4242 4242 4242 12/30 123' },
    { ...KEYED, nonce: '４２４２４２４２４２４２４２４２' },
    { ...KEYED, save_payment_method: { customer: 'cus_1', consent: { agreed_at: 1 }, metadata: { a: '4242424242424242' } } },
  ]) {
    const error = await mp.payments.create(params).catch((e) => e);
    assert.ok(error instanceof InvalidRequestError, JSON.stringify(params));
    assert.equal(error.code, 'parameter_invalid');
    assert.ok(!error.message.includes('4242'), error.message);
  }
  assert.equal(fetch.calls.length, 0);
});

test('a genuine nonce is never refused', async () => {
  const { mp, fetch } = client([{ status: 201, body: { object: 'payment', id: 'pay_1' } }, { status: 201, body: { object: 'payment', id: 'pay_2' } }]);
  await mp.payments.create({ ...KEYED, nonce: '4242a424-2424-2424-2424-242424242424' });
  // A UUID made only of decimal digits has 32 digits: never refused.
  await mp.payments.create({ ...KEYED, platform_reference: 'ord_a2', nonce: '42424242-4242-4242-4242-424242424241' });
  assert.equal(fetch.calls.length, 2);
});

test('the guard covers merchants, terminals, customers, saved cards and webhooks', async () => {
  const { mp, fetch } = client([]);
  await assert.rejects(mp.merchants.create({ display_name: '4242424242424242' }), InvalidRequestError);
  await assert.rejects(mp.terminals.create('mch_1', { kind: 'simulated', label: '4242424242424242' }), InvalidRequestError);
  await assert.rejects(mp.customers.create({ metadata: { a: '4242424242424242' } }), InvalidRequestError);
  await assert.rejects(mp.paymentMethods.create({ customer: 'cus_1', nonce: '4242424242424242', consent: { agreed_at: 1 } }), InvalidRequestError);
  await assert.rejects(mp.webhookEndpoints.create({ url: 'https://h.example.com/x', description: '4242424242424242' }), InvalidRequestError);
  await assert.rejects(mp.payments.list({ platform_reference: '4242424242424242' }), InvalidRequestError);
  assert.equal(fetch.calls.length, 0);
});
