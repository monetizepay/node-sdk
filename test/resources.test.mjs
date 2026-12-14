import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConflictError, InvalidRequestError, MonetizePay, PermissionError, VERSION } from '../dist/esm/index.js';
import { KEYED, LIVE_KEY, PAYMENT, TEST_KEY, answerFor, client } from './helpers.mjs';
import { routes } from './routes.mjs';

const list = (data, has_more = false, next_cursor = null) => ({ status: 200, body: { object: 'list', data, has_more, next_cursor, url: '/v1/x' } });
const obj = (body = { object: 'platform', id: 'plat_1' }) => ({ status: 200, body });

test('requests carry auth, accept, user agent and JSON body', async () => {
  const { mp, fetch } = client([{ status: 201, body: PAYMENT }]);
  await mp.payments.create(KEYED);
  const call = fetch.calls[0];
  assert.equal(call.url.href, 'https://api.monetize.pay/v1/payments');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers.authorization, `Bearer ${TEST_KEY}`);
  assert.equal(call.headers.accept, 'application/json');
  assert.equal(call.headers['content-type'], 'application/json');
  assert.equal(call.headers['user-agent'], `monetizepay-node/${VERSION} node/${process.version}`);
  assert.equal(call.headers['stripe-version'], undefined);
  assert.deepEqual(JSON.parse(call.body), KEYED);
});


for (const [name, run, method, path, keyed, object] of routes) {
  test(`${name}: ${method} ${path}${keyed ? ' with a key' : ''}`, async () => {
    const { mp, fetch } = client([answerFor(object)]);
    await run(mp);
    const call = fetch.calls[0];
    assert.equal(call.method, method);
    assert.equal(call.url.pathname + call.url.search, path);
    assert.equal(Boolean(call.headers['idempotency-key']), keyed);
  });
}

test('refund pending status is preserved for asynchronous terminal confirmation', async () => {
  const pending = { object: 'refund', id: 'rfd_1', state: 'pending', status: 'pending', payment_id: 'pay_1' };
  const { mp } = client([{ status: 201, body: pending }]);
  const refund = await mp.terminals.refund('term_1', { payment_id: 'pay_1' });
  assert.equal(refund.state, 'pending');
  assert.equal(refund.status, 'pending');
});

test('listAll follows next_cursor and stops when has_more is false', async () => {
  const { mp, fetch } = client([list([{ id: 'pay_3' }, { id: 'pay_2' }], true, 'cur_2'), list([{ id: 'pay_1' }])]);
  const ids = [];
  for await (const payment of mp.payments.listAll({ merchant_id: 'mch_1', limit: 2 })) ids.push(payment.id);
  assert.deepEqual(ids, ['pay_3', 'pay_2', 'pay_1']);
  assert.equal(fetch.calls[0].url.searchParams.get('cursor'), null);
  assert.equal(fetch.calls[1].url.searchParams.get('cursor'), 'cur_2');
  assert.equal(fetch.calls[1].url.searchParams.get('merchant_id'), 'mch_1');
});

test('listAll stops with an error when has_more has no cursor', async () => {
  const { mp } = client([list([{ id: 'evt_1' }], true, null)]);
  await assert.rejects(async () => { for await (const _ of mp.events.listAll()) { /* drain */ } }, (e) => e.code === 'response_invalid');
});

test('findByReference: none, one, ambiguous', async () => {
  const { mp, fetch } = client([list([]), list([PAYMENT]), list([PAYMENT, { ...PAYMENT, id: 'pay_02' }])]);
  assert.equal(await mp.payments.findByReference({ platform_reference: 'ord_a1' }), null);
  assert.equal((await mp.payments.findByReference({ platform_reference: 'ord_a1', merchant_id: 'mch_01' })).id, 'pay_01');
  await assert.rejects(mp.payments.findByReference({ platform_reference: 'ord_a1' }), InvalidRequestError);
  assert.equal(fetch.calls[1].url.search, '?platform_reference=ord_a1&merchant_id=mch_01&limit=2');
});

test('test-only helpers refuse a live key before sending', async () => {
  const { mp, fetch } = client([], {}, LIVE_KEY);
  assert.equal(mp.livemode, true);
  await assert.rejects(mp.sandbox.terminals.simulate('term_1', { payment_id: 'pay_1', outcome: 'approve' }), (e) => e instanceof PermissionError && e.code === 'live_mode_unavailable');
  await assert.rejects(mp.webhookEndpoints.test('whk_1', { event_type: 'invoice.paid', merchant_id: 'mch_1' }), PermissionError);
  assert.equal(fetch.calls.length, 0);
});

test('ids that could change the path are refused', async () => {
  const { mp, fetch } = client([]);
  for (const id of ['../me', 'pay_1/refund', 'pay 1', '', 'a'.repeat(41), 'pay_1?x=1', undefined]) {
    await assert.rejects(mp.payments.retrieve(id), InvalidRequestError);
  }
  assert.equal(fetch.calls.length, 0);
});

test('account is sent only as MonetizePay-Account with no zeropoint header', async () => {
  const { mp, fetch } = client([{ status: 200, body: PAYMENT }, { status: 200, body: PAYMENT }]);
  await mp.payments.retrieve('pay_1', { account: 'mch_1' });
  assert.equal(fetch.calls[0].headers['monetizepay-account'], 'mch_1');
  for (const name of Object.keys(fetch.calls[0].headers)) {
    assert.ok(!name.toLowerCase().includes('zeropoint'), `unexpected header: ${name}`);
  }
  await mp.payments.retrieve('pay_1');
  assert.equal(fetch.calls[1].headers['monetizepay-account'], undefined);
  for (const name of Object.keys(fetch.calls[1].headers)) {
    assert.ok(!name.toLowerCase().includes('zeropoint'), `unexpected header: ${name}`);
  }
});

test('account must be a merchant id', async () => {
  const { mp, fetch } = client([]);
  await assert.rejects(mp.payments.retrieve('pay_1', { account: 'acct_1' }), (e) => e instanceof InvalidRequestError && e.param === 'MonetizePay-Account');
  assert.equal(fetch.calls.length, 0);
});

test('constructor refuses bad keys without echoing them', () => {
  for (const key of [undefined, '', 'sk_test_123', 'zp_test_', 'zp_prod_abc', 'zp_test_has space']) {
    assert.throws(() => new MonetizePay(key), (e) => e instanceof TypeError && !String(e.message).includes('has space') && !String(e.message).includes('sk_test_123'));
  }
});

test('constructor refuses unsafe base URLs', () => {
  for (const baseUrl of ['http://api.monetize.pay', 'https://u:p@api.monetize.pay', 'https://api.monetize.pay/v1', 'https://api.monetize.pay?x=1', 'not a url']) {
    assert.throws(() => new MonetizePay(TEST_KEY, { baseUrl }), TypeError, baseUrl);
  }
  for (const baseUrl of ['http://localhost:8000', 'http://127.0.0.1:8000/', 'https://staging.example.com']) {
    assert.doesNotThrow(() => new MonetizePay(TEST_KEY, { baseUrl, fetch: async () => {} }), baseUrl);
  }
});

test('the base URL option is used', async () => {
  const { mp, fetch } = client([obj()], { baseUrl: 'http://localhost:8000/' });
  await mp.me.retrieve();
  assert.equal(fetch.calls[0].url.href, 'http://localhost:8000/v1/me');
});

test('a 2xx that is not an object on a read is refused', async () => {
  const { mp } = client([{ status: 200, body: '"text"' }]);
  await assert.rejects(mp.me.retrieve(), (e) => e.code === 'response_invalid');
});

test('merchants.disconnect sends optional reason and returns the merchant', async () => {
  const disconnected = {
    object: 'merchant',
    id: 'mch_1',
    created: 1,
    livemode: false,
    display_name: 'Shop',
    state: 'read_only',
    processor_connected: false,
    metadata: {},
  };
  const { mp, fetch } = client([{ status: 200, body: disconnected }, { status: 200, body: disconnected }]);
  const first = await mp.merchants.disconnect('mch_1', { reason: 'Closed account' });
  assert.equal(first.state, 'read_only');
  assert.equal(first.processor_connected, false);
  assert.equal(fetch.calls[0].method, 'POST');
  assert.equal(fetch.calls[0].url.pathname, '/v1/merchants/mch_1/disconnect');
  assert.deepEqual(JSON.parse(fetch.calls[0].body), { reason: 'Closed account' });
  assert.equal(fetch.calls[0].headers['idempotency-key'], undefined);

  const second = await mp.merchants.disconnect('mch_1');
  assert.equal(second.id, 'mch_1');
  assert.deepEqual(JSON.parse(fetch.calls[1].body), {});
});

test('409 merchant_disconnected throws ConflictError without retrying', async () => {
  const { mp, fetch } = client([
    {
      status: 409,
      body: {
        error: {
          type: 'conflict',
          code: 'merchant_disconnected',
          message: 'Merchant is disconnected.',
          param: null,
          request_id: 'req_1',
        },
      },
    },
  ], { maxRetries: 2 });
  await assert.rejects(
    mp.payments.create(KEYED),
    (e) =>
      e instanceof ConflictError &&
      e.code === 'merchant_disconnected' &&
      e.statusCode === 409 &&
      e.outcomeUnknown === false &&
      e.paymentMayExist === false,
  );
  assert.equal(fetch.calls.length, 1);
});

test('merchants.update sends PATCH display_name without Idempotency-Key and returns the merchant', async () => {
  const renamed = {
    object: 'merchant',
    id: 'mch_1',
    created: 1,
    livemode: false,
    display_name: 'Corner Gym East',
    state: 'active',
    processor_connected: true,
    metadata: {},
  };
  const { mp, fetch } = client([{ status: 200, body: renamed }]);
  const updated = await mp.merchants.update('mch_1', { display_name: 'Corner Gym East' });
  assert.equal(updated.display_name, 'Corner Gym East');
  assert.equal(fetch.calls[0].method, 'PATCH');
  assert.equal(fetch.calls[0].url.pathname, '/v1/merchants/mch_1');
  assert.deepEqual(JSON.parse(fetch.calls[0].body), { display_name: 'Corner Gym East' });
  assert.equal(fetch.calls[0].headers['idempotency-key'], undefined);
});

test('409 merchant_activity_in_flight throws ConflictError with in_flight ids and no retry', async () => {
  const inFlight = {
    payments: ['pay_1'],
    refunds: ['rfd_1'],
    checkout_sessions: ['cs_1'],
    voids_owed: ['pay_2'],
  };
  const { mp, fetch } = client([
    {
      status: 409,
      body: {
        error: {
          type: 'conflict',
          code: 'merchant_activity_in_flight',
          message: 'Activity is still in flight.',
          param: null,
          request_id: 'req_2',
          in_flight: inFlight,
        },
      },
    },
  ], { maxRetries: 2 });
  await assert.rejects(
    mp.merchants.disconnect('mch_1'),
    (e) =>
      e instanceof ConflictError &&
      e.code === 'merchant_activity_in_flight' &&
      e.statusCode === 409 &&
      e.raw?.in_flight?.payments[0] === 'pay_1' &&
      e.raw?.in_flight?.refunds[0] === 'rfd_1' &&
      e.raw?.in_flight?.checkout_sessions[0] === 'cs_1' &&
      e.raw?.in_flight?.voids_owed[0] === 'pay_2',
  );
  assert.equal(fetch.calls.length, 1);
});

test('subscriptions.update sends metadata empty string to clear all keys', async () => {
  const cleared = { object: 'subscription', id: 'sub_1', status: 'active', metadata: {} };
  const { mp, fetch } = client([{ status: 200, body: cleared }]);
  const out = await mp.subscriptions.update('sub_1', { metadata: '' });
  assert.deepEqual(out.metadata, {});
  assert.equal(fetch.calls[0].method, 'POST');
  assert.equal(fetch.calls[0].url.pathname, '/v1/subscriptions/sub_1');
  assert.deepEqual(JSON.parse(fetch.calls[0].body), { metadata: '' });
});

test('refunds.create full refund derives deterministic idempotency key', async () => {
  const rfd = { object: 'refund', id: 'rfd_1', payment_id: 'pay_1', amount_cents: 500, state: 'succeeded' };
  const { mp, fetch } = client([{ status: 200, body: rfd }, { status: 200, body: rfd }]);
  await mp.refunds.create({ payment_intent: 'pay_1' });
  await mp.refunds.create({ payment: 'pay_1' });
  assert.equal(fetch.calls[0].method, 'POST');
  assert.equal(fetch.calls[0].url.pathname, '/v1/refunds');
  assert.ok(fetch.calls[0].headers['idempotency-key']);
  assert.equal(fetch.calls[0].headers['idempotency-key'], fetch.calls[1].headers['idempotency-key']);
});

test('refunds.create partial refund requires caller idempotencyKey and validates inputs', async () => {
  const { mp, fetch } = client([{ status: 200, body: { object: 'refund', id: 'rfd_2' } }]);
  await assert.rejects(
    () => mp.refunds.create({ payment_intent: 'pay_1', amount: 200 }),
    (e) => e instanceof InvalidRequestError && e.code === 'idempotency_key_required',
  );
  await assert.rejects(
    () => mp.refunds.create({}),
    (e) => e instanceof InvalidRequestError && e.code === 'parameter_missing',
  );
  await assert.rejects(
    () => mp.refunds.create({ payment_intent: 'pay_1', amount: 0 }, { idempotencyKey: 'k1' }),
    (e) => e instanceof InvalidRequestError && e.code === 'parameter_invalid',
  );
  assert.equal(fetch.calls.length, 0);
  const out = await mp.refunds.create({ payment_intent: 'pay_1', amount: 200, reason: 'requested_by_customer' }, { idempotencyKey: 'rfd-part-1' });
  assert.equal(out.id, 'rfd_2');
  assert.equal(fetch.calls[0].headers['idempotency-key'], 'rfd-part-1');
});

test('refunds.create retries 502 processor_unavailable with identical Idempotency-Key and body', async () => {
  const rfd = { object: 'refund', id: 'rfd_3', payment_id: 'pay_1', amount_cents: 500, state: 'succeeded' };
  const { mp, fetch } = client([
    { status: 502, body: { error: { type: 'upstream_error', code: 'processor_unavailable', message: 'try again', param: null } } },
    { status: 200, body: rfd },
  ], { maxRetries: 1 });
  const out = await mp.refunds.create({ payment_intent: 'pay_1' });
  assert.equal(out.id, 'rfd_3');
  assert.equal(fetch.calls.length, 2);
  assert.equal(fetch.calls[0].method, 'POST');
  assert.equal(fetch.calls[1].method, 'POST');
  assert.equal(fetch.calls[0].url.pathname, '/v1/refunds');
  assert.equal(fetch.calls[1].url.pathname, '/v1/refunds');
  assert.ok(fetch.calls[0].headers['idempotency-key']);
  assert.equal(fetch.calls[0].headers['idempotency-key'], fetch.calls[1].headers['idempotency-key']);
  assert.equal(fetch.calls[0].body, fetch.calls[1].body);
});

test('refunds.list and listAll paginate GET /v1/refunds', async () => {
  const { mp, fetch } = client([
    { status: 200, body: { object: 'list', data: [{ object: 'refund', id: 'rfd_1' }], has_more: true, next_cursor: 'cur_2' } },
    { status: 200, body: { object: 'list', data: [{ object: 'refund', id: 'rfd_2' }], has_more: false, next_cursor: null } },
  ]);
  const ids = [];
  for await (const r of mp.refunds.listAll({ payment_intent: 'pay_1', limit: 1 })) ids.push(r.id);
  assert.deepEqual(ids, ['rfd_1', 'rfd_2']);
  assert.equal(fetch.calls[0].url.pathname, '/v1/refunds');
  assert.equal(fetch.calls[0].url.searchParams.get('payment_intent'), 'pay_1');
  assert.equal(fetch.calls[1].url.searchParams.get('cursor'), 'cur_2');
});

test('checkout.sessions.list and listLineItems serialize expand[] and ending_before', async () => {
  const page = { object: 'list', data: [], has_more: false, next_cursor: null };
  const { mp, fetch } = client([{ status: 200, body: page }, { status: 200, body: page }]);
  await mp.checkout.sessions.list({ expand: ['line_items'], ending_before: 'cs_0' });
  await mp.checkout.sessions.listLineItems('cs_1', { expand: ['data.price'], ending_before: 'li_0' });
  assert.deepEqual(fetch.calls[0].url.searchParams.getAll('expand[]'), ['line_items']);
  assert.equal(fetch.calls[0].url.searchParams.get('ending_before'), 'cs_0');
  assert.equal(fetch.calls[0].url.searchParams.get('expand'), null);
  assert.deepEqual(fetch.calls[1].url.searchParams.getAll('expand[]'), ['data.price']);
  assert.equal(fetch.calls[1].url.searchParams.get('ending_before'), 'li_0');
});

test('customers.list stripe_id and paymentMethods.list type query params', async () => {
  const page = { object: 'list', data: [], has_more: false, next_cursor: null };
  const { mp, fetch } = client([{ status: 200, body: page }, { status: 200, body: page }]);
  await mp.customers.list({ stripe_id: 'cus_stripe_1', ending_before: 'cus_9' });
  await mp.paymentMethods.list({ type: 'card', ending_before: 'pm_9' });
  assert.equal(fetch.calls[0].url.searchParams.get('stripe_id'), 'cus_stripe_1');
  assert.equal(fetch.calls[0].url.searchParams.get('ending_before'), 'cus_9');
  assert.equal(fetch.calls[1].url.searchParams.get('type'), 'card');
  assert.equal(fetch.calls[1].url.searchParams.get('ending_before'), 'pm_9');
});
