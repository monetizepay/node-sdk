# @monetizepay/node

The Node.js library for the Monetize.Pay API. Monetize.Pay, by ZeroPoint.

Typed calls for merchants, terminals, payments, refunds, customers, saved cards, webhooks and
events, with the payment safety rules built in: an idempotency key on every write that takes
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

## Retries

Inside one call, with the same key and body, `maxRetries` times (default 2, at most 3):

| Answer | Retried |
|---|---|
| No answer, `502 processor_unavailable`, `503 temporarily_unavailable` | Yes, after 1 s, then 4 s, or `Retry-After` if longer |
| `500 internal_error` | Once |
| `409 idempotency_in_progress`, `409 payment_in_progress`, `429` | Yes, after `Retry-After` |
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

app.post('/webhooks/zeropoint', express.raw({ type: 'application/json' }), async (req, res) => {
  let event;
  try {
    event = constructEvent(req.body, req.get('ZeroPoint-Signature'), process.env.WEBHOOK_SECRET);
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

## Test helpers

`mp.sandbox.terminals.simulate(...)` and `mp.testHelpers.merchants.settle(...)` work with a test
key only; with a live key they refuse before sending.

## License

Apache License 2.0, copyright ZeroPoint LLC. See `LICENSE` and `NOTICE`. The license does not
grant use of the Monetize.Pay or ZeroPoint names or marks.
