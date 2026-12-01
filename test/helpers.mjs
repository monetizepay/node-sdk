// A fake fetch: no network, ever. Each queued answer is a function of the request or a plain
// description { status, body, headers } or { throw: Error }.
import { MonetizePay } from '../dist/esm/index.js';

export const TEST_KEY = 'zp_test_0123456789abcdef';
export const LIVE_KEY = 'zp_live_0123456789abcdef';

export function jsonResponse(status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(status === 204 ? null : text, {
    status,
    headers: { 'content-type': 'application/json', 'request-id': 'req_test', ...headers },
  });
}

export function apiError(status, type, code, extra = {}, headers = {}) {
  return { status, body: { error: { type, code, message: `${code} message`, param: null, request_id: 'req_err', ...extra } }, headers };
}

export function fakeFetch(answers) {
  const queue = [...answers];
  const calls = [];
  const fn = async (url, init = {}) => {
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ url: new URL(url), method: init.method, headers, body: init.body, redirect: init.redirect, signal: init.signal });
    if (!queue.length) throw new Error('fakeFetch: no answer queued');
    let next = queue.shift();
    if (typeof next === 'function') next = await next(calls[calls.length - 1]);
    if (next instanceof Response || typeof next.arrayBuffer === 'function') return next;
    if (next.throw) throw next.throw;
    return jsonResponse(next.status, next.body, next.headers);
  };
  fn.calls = calls;
  fn.remaining = () => queue.length;
  return fn;
}

export function client(answers, options = {}, key = TEST_KEY) {
  const fetch = fakeFetch(answers);
  const sleeps = [];
  let clock = 1_000_000;
  const mp = new MonetizePay(key, {
    fetch,
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    now: () => clock,
    ...options,
  });
  return { mp, fetch, sleeps };
}

export const PAYMENT = Object.freeze({
  object: 'payment', id: 'pay_01', created: 1, updated: 1, livemode: false, merchant_id: 'mch_01',
  terminal_id: null, platform_reference: 'ord_a1', amount_cents: 4900, amount_refunded_cents: 0,
  tip_cents: 0, currency: 'usd', method: 'keyed', description: null, metadata: {},
  terminal_options: null, state: 'succeeded', failure_code: null, expires: null, card_last4: '0010',
  card_brand: 'visa', processor_transaction_id: 'txn', receipt_url: null, partial_approval: null, invoice: null,
});

export const KEYED = Object.freeze({
  merchant_id: 'mch_01', amount_cents: 4900, currency: 'usd', platform_reference: 'ord_a1',
  method: 'keyed', nonce: 'nonce-SECRET-abc123',
});

/** A 2xx answer that fits any route: the given `object`, and what payments.create checks. */
export function answerFor(object) {
  return { status: 200, body: { object, id: 'x_1', platform_reference: 'ord_1', amount_cents: 100, data: [], has_more: false, next_cursor: null } };
}
