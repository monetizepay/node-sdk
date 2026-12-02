import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { test } from 'node:test';
import {
  SignatureVerificationError, constructEvent, isSampleEvent, verifyWebhookSignature,
} from '../dist/esm/index.js';
import { client } from './helpers.mjs';

const SECRET = 'whsec_test_0123456789abcdef';
const OLD = 'whsec_test_old_0123456789ab';
const NOW = 1_797_381_700;
const now = () => NOW;
const event = { object: 'event', id: 'evt_1', created: NOW, livemode: false, type: 'payment.succeeded', merchant_id: 'mch_1', data: { object: { object: 'payment', id: 'pay_1' } }, api_version: '2026-09-05' };
const BODY = Buffer.from(JSON.stringify(event));

const sign = (body, secret = SECRET, t = NOW) => createHmac('sha256', secret).update(`${t}.`).update(body).digest('hex');
const header = (body, secrets = [SECRET], t = NOW) => [`t=${t}`, ...secrets.map((s) => `v1=${sign(body, s, t)}`)].join(',');

// The guide's ten-line Node verifier, to cross-check agreement on valid deliveries.
function guideVerify(h, rawBody, secret) {
  const parts = h.split(',').map((p) => p.split('='));
  const t = parts.find(([k]) => k === 't')[1];
  if (Math.abs(NOW - Number(t)) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest('hex');
  return parts.filter(([k]) => k === 'v1').some(([, v]) => v.length === expected.length && timingSafeEqual(Buffer.from(v), Buffer.from(expected)));
}

test('a valid delivery returns the event, and agrees with the guide verifier', () => {
  const h = header(BODY);
  assert.deepEqual(constructEvent(BODY, h, SECRET, { now }), event);
  assert.equal(guideVerify(h, BODY, SECRET), true);
});

test('raw body as string and Uint8Array verifies the same bytes', () => {
  const h = header(BODY);
  assert.equal(verifyWebhookSignature(h, BODY.toString('utf8'), SECRET, { now }), true);
  assert.equal(verifyWebhookSignature(h, new Uint8Array(BODY), SECRET, { now }), true);
});

test('rotation: two v1 values and two secrets', () => {
  const h = header(BODY, [OLD, SECRET]);
  assert.equal(verifyWebhookSignature(h, BODY, [SECRET], { now }), true);
  assert.equal(verifyWebhookSignature(h, BODY, [OLD], { now }), true);
  assert.equal(verifyWebhookSignature(header(BODY, [SECRET]), BODY, [OLD, SECRET], { now }), true);
});

test('wrong secret, tampered body, re-serialized body all fail', () => {
  const h = header(BODY);
  assert.equal(verifyWebhookSignature(h, BODY, OLD, { now }), false);
  assert.equal(verifyWebhookSignature(h, Buffer.from(JSON.stringify({ ...event, id: 'evt_2' })), SECRET, { now }), false);
  assert.equal(verifyWebhookSignature(h, JSON.stringify(event, null, 2), SECRET, { now }), false);
  assert.throws(() => constructEvent(BODY, h, OLD, { now }), (e) => e instanceof SignatureVerificationError && e.code === 'signature_mismatch');
});

test('timestamp outside 5 minutes fails, inside passes', () => {
  assert.equal(verifyWebhookSignature(header(BODY, [SECRET], NOW - 301), BODY, SECRET, { now }), false);
  assert.equal(verifyWebhookSignature(header(BODY, [SECRET], NOW + 301), BODY, SECRET, { now }), false);
  assert.equal(verifyWebhookSignature(header(BODY, [SECRET], NOW - 300), BODY, SECRET, { now }), true);
  assert.throws(() => constructEvent(BODY, header(BODY, [SECRET], NOW - 999), SECRET, { now }), (e) => e.code === 'timestamp_outside_tolerance');
});

test('malformed headers fail without throwing from verifySignature', () => {
  const v1 = `v1=${sign(BODY)}`;
  for (const h of [undefined, null, '', 'garbage', `t=${NOW}`, v1, `t=${NOW},t=${NOW},${v1}`, `t=abc,${v1}`,
    `t=${NOW},v1=zz`, `t=${NOW},${v1},v0=x`, `t=${NOW},${v1}\r\nx: y`, `t=${NOW},${v1},${v1},${v1},${v1},${v1}`, 'x'.repeat(2000)]) {
    assert.equal(verifyWebhookSignature(h, BODY, SECRET, { now }), false, String(h));
    assert.throws(() => constructEvent(BODY, h, SECRET, { now }), SignatureVerificationError);
  }
});

test('a body above 1 MiB or of a wrong type fails', () => {
  const big = Buffer.alloc(1_048_577, 32);
  assert.equal(verifyWebhookSignature(header(big), big, SECRET, { now }), false);
  assert.equal(verifyWebhookSignature(header(BODY), { a: 1 }, SECRET, { now }), false);
});

test('a signed body that is not an event is refused', () => {
  const body = Buffer.from('[1,2]');
  assert.throws(() => constructEvent(body, header(body), SECRET, { now }), (e) => e.code === 'payload_invalid');
  const text = Buffer.from('not json');
  assert.throws(() => constructEvent(text, header(text), SECRET, { now }), (e) => e.code === 'payload_invalid');
});

test('configuration errors throw TypeError, never a 401-shaped error', () => {
  for (const secrets of ['', 'short', [], [SECRET, OLD, SECRET], ['has space 0123456789']]) {
    assert.throws(() => verifyWebhookSignature(header(BODY), BODY, secrets, { now }), TypeError);
  }
  assert.throws(() => verifyWebhookSignature(header(BODY), BODY, SECRET, { toleranceSec: 301 }), TypeError);
  assert.throws(() => verifyWebhookSignature(header(BODY), BODY, SECRET, { toleranceSec: 0 }), TypeError);
});

test('a smaller tolerance is honored', () => {
  assert.equal(verifyWebhookSignature(header(BODY, [SECRET], NOW - 61), BODY, SECRET, { now, toleranceSec: 60 }), false);
});

test('client.webhooks wraps the same functions and needs no network', () => {
  const { mp, fetch } = client([]);
  assert.equal(mp.webhooks.constructEvent(BODY, header(BODY), SECRET, { now }).id, 'evt_1');
  assert.equal(mp.webhooks.verifySignature(header(BODY), BODY, SECRET, { now }), true);
  assert.equal(fetch.calls.length, 0);
});

test('isSampleEvent', () => {
  assert.equal(isSampleEvent({ data: { object: {}, sample: true } }), true);
  assert.equal(isSampleEvent({ data: { object: {} } }), false);
  assert.equal(isSampleEvent(null), false);
});

test('a missing signature header error names MonetizePay-Signature', () => {
  assert.throws(() => constructEvent(BODY, undefined, SECRET, { now }),
    (e) => e instanceof SignatureVerificationError && e.code === 'header_invalid' && e.message.includes('MonetizePay-Signature'));
});

test('the README reads MonetizePay-Signature and falls back to ZeroPoint-Signature', async () => {
  const { readFile } = await import('node:fs/promises');
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(readme.includes("req.get('MonetizePay-Signature') ?? req.get('ZeroPoint-Signature')"));
  // The fallback picks whichever header a delivery carries; both carry the same value.
  const h = header(BODY);
  const pick = (headers) => headers['monetizepay-signature'] ?? headers['zeropoint-signature'];
  for (const headers of [{ 'monetizepay-signature': h, 'zeropoint-signature': h }, { 'zeropoint-signature': h }, { 'monetizepay-signature': h }]) {
    assert.deepEqual(constructEvent(BODY, pick(headers), SECRET, { now }), event);
  }
});
