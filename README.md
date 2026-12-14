# @monetizepay/node

The Node.js library for the Monetize.Pay API.

Typed calls for merchants, terminals, payments, refunds, customers, saved cards, webhooks,
events and billing (catalog, hosted checkout, subscriptions, invoices, the customer portal and
test clocks), with the payment safety rules built in: an idempotency key on every write that takes
one, retries that reuse it, and an outcome that is never guessed.

- Node.js 18 or later. No runtime dependencies.
- ESM and CommonJS, with TypeScript types.
- Docs: https://docs.monetize.pay

```sh
npm install @monetizepay/node
```

## Quick start

```js
import { MonetizePay, readPaymentOutcome } from '@monetizepay/node';

const mp = new MonetizePay(process.env.MONETIZEPAY_API_KEY);

// The nonce comes from the hosted card form in the browser. Card numbers never reach your server.
try {
  const payment = await mp.payments.create({
    merchant_id: 'mch_...',
    amount_cents: 4900,
    currency: 'usd',
    platform_reference: 'ord_8841',
    method: 'keyed',
    nonce,
  });

  switch (readPaymentOutcome(payment)) {
    case 'paid': /* mark the order paid */ break;
    case 'paid_refunded': /* it succeeded but has been refunded since: check the balance */ break;
    case 'declined': /* ask for another card: a new payment with a new platform_reference */ break;
    case 'declined_hold_standing': /* a decline, but do not charge this card again for the order yet */ break;
    case 'duplicate': /* not a card decline: check the earlier charge */ break;
    default: /* pending or unknown: take no other payment for this order */ break;
  }
} catch (error) {
  if (error.paymentMayExist) {
    // Not a decline. The card may have been charged. Take no other payment for this order:
    // read it first (or resend the same params with error.idempotencyKey).
    // await mp.payments.findByReference({ merchant_id, platform_reference: 'ord_8841' });
  }
  throw error;
}
```

Test keys start with `zp_test_` and can never move real money. Live keys start with `zp_live_`.

## Paid, declined or unknown

Every charge ends as paid, declined or unknown, and unknown is not a decline. The library keeps
the three apart:

- A `201` or `202` answer is a payment, whatever its state. A `failed` payment is an answer, not
  an error. `readPaymentOutcome(payment)` reads it: `paid`, `declined`, `declined_hold_standing`,
  `duplicate`, `pending`, `canceled`, `expired` or `unknown`. A failure code it does not know is
  `unknown`, never `declined`. A succeeded payment reads `paid` only when nothing has been
  refunded; otherwise `paid_refunded`.
- `OutcomeUnknownError` is thrown when an answer does not decide a write: a timeout, a lost
  connection, an answer that cannot be read, `502 processor_unavailable`, another 5xx, or a charge
  still in flight after the retries. It is never a `PaymentError`. It carries `idempotencyKey`
  and `platformReference`, and never the request body, so a nonce is never kept or logged.
- Any error with `paymentMayExist: true` means a payment may already exist for the order:
  every `OutcomeUnknownError`, and on `payments.create` also `platform_reference_in_use`,
  `payment_resume_mismatch`, `idempotency_key_reused`, 408 and a 409 with `Retry-After`. Read
  the payment by its reference before anything else. Branch on `error.outcomeUnknown` and
  `error.paymentMayExist` rather than `instanceof`: they work even when an app loads both the
  ESM and the CommonJS build.
- A 402 from `payments.create` is never a decline (`error.declined` is false): a decline there
  is a `201` payment with `state: failed`.
- A replayed answer (`lastResponse.idempotentReplayed`) is the stored answer of an earlier
  request: historical. Re-read the payment for its current state.
- A partial approval is never accepted: the payment is `failed` with `partial_approval`, and the
  partial sale is voided. Until `payment.partial_approval.reversed` is true (or a
  `payment.reversed_late` event arrives), the hold may still stand on the card: do not charge that
  card again for the order.

## Idempotency keys

Every write that takes an `Idempotency-Key` is sent one, and each retry reuses it with the same
body. Pass your own with `{ idempotencyKey }`, or let the library choose:

| Call | Default key |
|---|---|
| `payments.create` | a random key per call, reused for that call's retries |
| `payments.refund` with no amount (full) | `sdk:refund:{payment_id}:remaining` |
| `payments.refund` with `amount_cents` | none: pass your own, or the call is refused before sending |
| `payments.void` | `sdk:void:{payment_id}` |
| `payments.cancel` | `sdk:cancel:{payment_id}` |
| `paymentMethods.create` | a SHA-256 of the merchant, customer and nonce |
| `subscriptions.create`, `subscriptions.update`, `invoices.pay` | a random key per call, reused for that call's retries |
| other creates | a random key, reused for that call's retries |

The key used is on `lastResponse.idempotencyKey` and on every error as `error.idempotencyKey`.

- A payment is kept from being charged twice by its `platform_reference`: the service never
  makes a second payment under one. Store the reference with the order before the first send.
  A new card for the same order is a new payment with a new `platform_reference`.
- A partial refund needs your own key, one per logical refund, stored with the return it pays:
  the library cannot tell a retry from a second refund of the same amount.
- The service keeps every answer, refusals included, under its key for 24 hours. After fixing
  the cause of a refusal (`error.idempotentReplayed` is true on a stored one), send again with a
  new key: for a payment, keep the same `platform_reference`; for a full refund after
  `409 not_settled_use_void` and a settle, pass a new `idempotencyKey`.
- Only a repeated refusal is flagged `idempotentReplayed`; the first one is not. A stored refund
  answer (for example state `failed`) shows it on `lastResponse.idempotentReplayed`.
- Expiry is not permission to repeat an uncertain money action: read the payment or refund first.
- Billing: if your process can stop between sending `subscriptions.create` and reading its
  answer, pass your own key, stored with the purchase before the call. A new key is a new
  subscription (the merchant's `subscription_guard`, default `product`, refuses a second live
  subscription to the same product for the same customer; `customer` refuses any second one;
  `off` refuses nothing). After a lost answer, resend with the same
  key or list the customer's subscriptions. `invoices.pay` keeps a decline under its key: after
  the customer changes the card, use a new key.

## Retries

Inside one call, with the same key and body, `maxRetries` times (default 2, at most 3):

| Answer | Retried |
|---|---|
| No answer, `502 processor_unavailable`, `503 temporarily_unavailable` | Yes, after 1 s, then 4 s, or `Retry-After` if longer |
| `500 internal_error` | Once |
| `409 idempotency_in_progress`, `409 payment_in_progress`, `409 subscription_changed` (on `subscriptions.update`), `429` | Yes, after `Retry-After` |
| A `Retry-After` longer than `maxRetryWaitMs` (default 10 s) | No: thrown at once with `error.retryAfter` |
| Every other answer | No |

Only reads and writes that take a key are retried. Writes without one (webhook test and verify,
redeliver, terminal discover and ping, simulate, updates and deletes) are sent once.

```js
const mp = new MonetizePay(key, { maxRetries: 2, timeoutMs: 30_000, maxRetryWaitMs: 10_000 });
await mp.payments.retrieve('pay_...', { maxRetries: 0 }); // per call
```

## Card data

Card entry happens in the hosted card form or on a terminal; the API takes a one-time `nonce`.
The library has no field for a card number, security code or expiry. Before anything is sent, it
checks every value of every request body and query: a value that looks like a card number
anywhere, a `nonce` that is a card number, and a field named like card data (`card_number`,
`cvv`, `exp_month` and the like) outside `metadata` are refused. The refusal never repeats the
value.

## Webhooks

```js
import express from 'express';
import { constructEvent, isSampleEvent, SignatureVerificationError } from '@monetizepay/node';

app.post('/webhooks/monetizepay', express.raw({ type: 'application/json' }), async (req, res) => {
  let event;
  try {
    event = constructEvent(req.body, req.get('MonetizePay-Signature'), process.env.WEBHOOK_SECRET);
  } catch (error) {
    if (error instanceof SignatureVerificationError) return res.sendStatus(401);
    throw error;
  }
  if (isSampleEvent(event)) return res.sendStatus(200);
  // Store event.id under a unique constraint in the same transaction as the work.
  // A repeat id: answer 2xx and do nothing else.
  res.sendStatus(200);
});
```

Deliveries carry the signature in the `MonetizePay-Signature` header.

Verify the raw body bytes, never a re-serialized object. During a secret rotation pass both
secrets: `constructEvent(body, header, [newSecret, oldSecret])`. The timestamp tolerance is
5 minutes. The reviewed receiver snippet in the docs shows a complete inbox.

## Errors

| Class | When |
|---|---|
| `InvalidRequestError` | 400, 405, 413, 422, or refused before sending |
| `AuthenticationError` | 401 |
| `PermissionError` | 403, or a test-only call with a live key |
| `NotFoundError` | 404 |
| `ConflictError` | 409 |
| `RateLimitError` | 429 |
| `PaymentError` | 402; `error.declined` is true only for a proven decline |
| `UpstreamError` | 502, 503 from the payments network or a merchant's connection |
| `InternalError` | 500 |
| `ConnectionError` | a read with no answer |
| `MonetizePayError` with code `aborted_before_send` | the `signal` was aborted before the first send: nothing was sent |
| `OutcomeUnknownError` | a write whose outcome is unknown (above) |
| `SignatureVerificationError` | a webhook that does not verify |

Branch on `error.code`; messages may change. Every error has `requestId`: quote it to support.

## Lists

```js
const page = await mp.payments.list({ merchant_id, limit: 100 });
for await (const event of mp.events.listAll({ types: ['payment.succeeded'], since })) { /* ... */ }
```

## Billing

Billing runs in test mode until Monetize.Pay switches it on for your platform (a live merchant
answers `billing_unavailable`). Amounts are integer cents. Guides: https://docs.monetize.pay
("Sell a subscription in five calls").

```js
await mp.billingSettings.update({ timezone: 'America/Chicago', subscription_guard: 'customer' }, { account: merchantId });
const product = await mp.products.create({ merchant_id: merchantId, name: 'Pro' });
const price = await mp.prices.create({
  merchant_id: merchantId, product: product.id, unit_amount: 2900, currency: 'usd',
  recurring: { interval: 'month' }, lookup_key: 'pro_monthly',
});

// When the signed-in user presses Subscribe: redirect them to session.url (303).
const session = await mp.checkout.sessions.create({
  merchant_id: merchantId, mode: 'subscription',
  line_items: [{ price: price.id, quantity: 1 }],
  client_reference_id: user.id, // one stable value per buyer
  success_url: 'https://example.com/account?session_id={CHECKOUT_SESSION_ID}',
  cancel_url: 'https://example.com/pricing',
});

// Manage billing button: redirect at once; the link works once, for 5 minutes.
const portal = await mp.billingPortal.sessions.create({ customer: customerId, return_url: 'https://example.com/account' });
```

- Grant access from the webhook (`checkout.session.completed`, `customer.subscription.*`), never
  on the success redirect. Gate on `subscription.status`, never on `current_period_end`.
- Calls that move money: `subscriptions.create`, `subscriptions.update` (an upgrade is charged
  now), `invoices.pay`. An unknown outcome throws `OutcomeUnknownError` (including
  `invoice_reconciling` and `invoice_payment_in_progress`): it is not a decline. A
  `customer.subscription.updated` that only changes `payment_hold` means a charge is being
  confirmed: do nothing.
- A billing 402 is a `PaymentError`; `declined` is true only for a card decline. The others are
  not declines: `payment_method_blocked` (nothing was sent; use another card),
  `partial_approval` (the partial sale is voided, which may not be confirmed yet: use another card, and do not say nothing was charged), `duplicate_transaction`
  (do not ask for another card), `payment_failed` on a plan change (nothing charged; the plan
  is unchanged).
- `subscriptions.cancel`, `cancelScheduledChange` and `invoices.void` take no key and are sent
  once: `409 subscription_changed` or `409 invoice_changed` means nothing changed, so call again.
- On `checkout.sessions.create`, `409 checkout_outcome_unknown`, `409 subscription_create_unresolved` and
  `409 subscription_exists` are never retried: wait, or send the customer to the portal.
- Monetize.Pay sends no email to your customers: send reminders and receipts from the events.

## Held renewals

List held renewals and request a release with the page fingerprint. A release request does not
charge the customer immediately; billing handles the renewal on a later billing pass.

```ts
const held = await mp.heldRenewals.list({ merchant_id: 'mch_...' });
if (held.data.length && held.data[0].releasable && held.data[0].fingerprint) {
  await mp.heldRenewals.release({
    merchant_id: 'mch_...',
    fingerprint: held.data[0].fingerprint,
  });
}
```

Refunds may answer with `state: 'pending'` and `status: 'pending'` while a physical terminal
confirms the operation. Keep that state pending until a later API response confirms the outcome.

## Test helpers

These work with a test key only; with a live key they refuse before sending.

- `mp.sandbox.terminals.simulate(...)`, `mp.testHelpers.merchants.settle(...)`
- `mp.testHelpers.checkout.sessions.confirm(sessionId, { card: 'tok_visa', email })`: pay a
  checkout with no browser.
- Test clocks: `mp.testHelpers.testClocks.create`, `advance`, `retrieve`, `list`,
  `delete`, and `advanceAndWait`:

```js
const clock = await mp.testHelpers.testClocks.create({ frozen_time: Math.floor(Date.now() / 1000) });
// customers.create({ merchant_id, test_clock: clock.id }), save tok_visa, subscriptions.create(...)
const after = await mp.testHelpers.testClocks.advanceAndWait(clock.id, sub.current_period_end + 60);
// after.status === 'ready'; a short stop says why in after.status_details.last_advance.stopped
```

- `mp.testHelpers.paymentMethods.failNextCharges(pmId, { outcome: 'card_declined', count: 4 })`,
  `liftCardBlock(pmId)` and `mp.testHelpers.invoices.resolveHold(invoiceId)` rehearse declines
  and unknown outcomes.

## License

Apache License 2.0, copyright ZeroPoint LLC. See `LICENSE` and `NOTICE`. The license does not
grant use of the Monetize.Pay or ZeroPoint names or marks.
