# Changelog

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
