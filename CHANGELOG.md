# Changelog

## 0.6.0 (unreleased, PENDING OWNER APPROVAL)

- Refresh the public OpenAPI snapshot and types for payment authorization, capture, stores,
  wallets, trials, subscription changes and portal flows.
- Check `connect_url` and `expires_at` for null when a processor account is already connected.
- Add preview types for Square and Stripe processor selection, merchant capture schedules
  and processor-specific disputes. These features are outside the public snapshot.
  This release adds no new resource methods.

## 0.5.0 (12/08/2026)

- Removed the legacy `ZeroPoint-Account` request header; calls with `account` now send only `MonetizePay-Account`.
- Removed the `ZeroPoint-Signature` fallback from the README webhook example; deliveries use `MonetizePay-Signature`.
- Replaced remaining references to the old product name in TypeScript doc comments and the OpenAPI check (`monetizepay_payment_status`).

## 0.4.0 (12/03/2026)

Catches up with API 0.11.25.

- Merchants: `merchants.disconnect()` (optional `reason`) and `merchants.update()` (`display_name`).
  A disconnect refused with `409 merchant_activity_in_flight` carries `in_flight` (payments,
  refunds, checkout sessions, voids owed) on the error body. `merchant.state_changed` events type
  `disconnect_reason` and `disconnected_via`.
- Refunds: `refunds.create()`, `refunds.list()` and `refunds.listAll()` (`POST`/`GET /v1/refunds`).
  `refunds.create()` keys like `payments.refund()`: a full refund derives its key, a partial refund
  requires your `idempotencyKey`.
- Subscriptions: `subscriptions.update()` takes `metadata: ''` to clear all metadata.
- Lists: `ending_before` on every list; `customers.list({ stripe_id })`;
  `paymentMethods.list({ type: 'card' })`; `expand` on checkout session and line item lists.
- Types: `stripe_id` on customers; failure code `payment_method_blocked`.
- The npm description no longer names the company.

## 0.3.0 (12/01/2026)

The API's headers are now named `MonetizePay-*`; the `ZeroPoint-*` names keep working. A call
with `account` sends the merchant as `MonetizePay-Account` and also as `ZeroPoint-Account` (same
value), so it works against a server that predates the new name; the old header will be dropped
in a later release. Webhook docs and the `SignatureVerificationError` message now name
`MonetizePay-Signature`; deliveries carry it and `ZeroPoint-Signature` with the same value, and
`constructEvent` still takes the header value. The README example reads
`req.get('MonetizePay-Signature') ?? req.get('ZeroPoint-Signature')`.

## 0.2.1 (12/01/2026)

An aborted wait no longer keeps the Node.js process alive. Cancelling `advanceAndWait` between
reads, or a request during its retry wait, already ended the call at once, but the wait's timer
ran on (up to `pollMs` or `Retry-After`). The wait now clears its timer on abort.

## 0.2.0 (12/01/2026)

Billing: products, prices (with discount preview), coupons, promotion codes, hosted checkout
sessions, subscriptions (create, plan change, cancel, scheduled change), invoices (pay, void,
plan change preview), the customer portal, billing settings, and test helpers (test clocks with
`advanceAndWait`, checkout confirm, failure injection, card block lift, hold resolve). Billing
writes that move money take a random key per call, reused on that call's retries; an unknown
charge (`invoice_reconciling`, `invoice_payment_in_progress`) throws `OutcomeUnknownError`;
`409 subscription_changed` is retried with the same key. Webhook endpoints take
`stripe_signature_header`, `stripe_compatible_payload` and `api_version`; customers take
`test_clock`. Not included: `GET /v1/payment_intents`.

## 0.1.0 (12/01/2026)

First release. Merchants, terminals, payments, refunds, customers, saved cards, webhook
endpoints, deliveries and events; webhook signature verification; derived idempotency keys;
retries per the published retry tables; `OutcomeUnknownError`; `readPaymentOutcome`; a local
card-number guard. Billing (catalog, checkout, subscriptions, invoices, portal, test clocks)
follows in 0.2.0.
