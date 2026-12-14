import type { RequestOptions } from '../http.js';
import type { ListPage } from '../types.js';
import type {
  BillingPortalSession,
  BillingPortalSessionCreateParams,
  BillingSettings,
  BillingSettingsUpdateParams,
  CheckoutLineItem,
  CheckoutLineItemListParams,
  CheckoutSession,
  CheckoutSessionCreateParams,
  CheckoutSessionListParams,
  CheckoutSessionRetrieveParams,
  Invoice,
  InvoiceListParams,
  InvoicePayParams,
  InvoicePreview,
  InvoicePreviewParams,
  Subscription,
  SubscriptionCreateParams,
  SubscriptionListParams,
  SubscriptionRetrieveParams,
  SubscriptionUpdateParams,
} from '../types-billing.js';
import { Resource, opts, pathId, requireParams, type WithResponse } from './base.js';

function expandQuery(params: { expand?: string[] } | undefined): Record<string, unknown> {
  return params?.expand?.length ? { 'expand[]': params.expand } : {};
}

function listWithExpand<T extends { expand?: string[] }>(params: T): Record<string, unknown> {
  const { expand, ...rest } = params;
  return { ...rest, ...expandQuery({ expand }) };
}

export class CheckoutSessions extends Resource {
  /**
   * Open a hosted checkout page and redirect the buyer to `url` (303). Fulfil on the
   * `checkout.session.completed` webhook, never on the success redirect.
   *
   * Use one `idempotencyKey` per purchase attempt and the same one only to retry the same call.
   * Left out, the SDK makes one for this call and reuses it on its own retries. A refusal is
   * kept under its key for 24 hours: after fixing the cause, send a new key.
   *
   * `409 checkout_outcome_unknown` means a payment for this buyer is being confirmed: wait, do
   * not open another session.
   */
  async create(params: CheckoutSessionCreateParams, options?: RequestOptions): Promise<WithResponse<CheckoutSession>> {
    requireParams('params', params);
    return this.call<CheckoutSession>({ method: 'POST', path: '/v1/checkout/sessions', body: params, keyUse: 'keyed', expect: ['checkout.session'], ...opts(options) });
  }

  async retrieve(sessionId: string, params: CheckoutSessionRetrieveParams = {}, options?: RequestOptions): Promise<WithResponse<CheckoutSession>> {
    return this.call<CheckoutSession>({ method: 'GET', path: `/v1/checkout/sessions/${pathId('sessionId', sessionId)}`, query: expandQuery(params), keyUse: 'read', expect: ['checkout.session'], ...opts(options) });
  }

  async list(params: CheckoutSessionListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<CheckoutSession>>> {
    return this.call<ListPage<CheckoutSession>>({ method: 'GET', path: '/v1/checkout/sessions', query: listWithExpand(params), keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(params: CheckoutSessionListParams = {}, options?: RequestOptions): AsyncGenerator<CheckoutSession> {
    return this.paginate<CheckoutSession>('/v1/checkout/sessions', listWithExpand(params), options);
  }

  /**
   * Close an open session so its link stops working. `409 checkout_session_busy` (an attempt in
   * flight) and `409 checkout_outcome_unknown` (the session is held) mean it cannot close now.
   */
  async expire(sessionId: string, options?: RequestOptions): Promise<WithResponse<CheckoutSession>> {
    return this.call<CheckoutSession>({ method: 'POST', path: `/v1/checkout/sessions/${pathId('sessionId', sessionId)}/expire`, keyUse: 'keyed', expect: ['checkout.session'], ...opts(options) });
  }

  async listLineItems(sessionId: string, params: CheckoutLineItemListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<CheckoutLineItem>>> {
    return this.call<ListPage<CheckoutLineItem>>({ method: 'GET', path: `/v1/checkout/sessions/${pathId('sessionId', sessionId)}/line_items`, query: listWithExpand(params), keyUse: 'read', expect: ['list'], ...opts(options) });
  }
}

export class Subscriptions extends Resource {
  /**
   * Start a subscription on the customer's saved card and charge the first period now.
   *
   * Moves money. The key: pass your own `idempotencyKey` (one per purchase, stored before the
   * call) if your process can stop between sending and reading the answer. Left out, the SDK
   * makes one for this call and reuses it on its own retries only. Never retry with a new key:
   * a new key is a new subscription. After a lost answer, resend with the same key or list the
   * customer's subscriptions.
   *
   * Answers the subscription `active`, or `incomplete` when the first payment was declined
   * (ask for another card, then `invoices.pay` the `latest_invoice`). Throws
   * `OutcomeUnknownError` when the payment's outcome is unknown: it is not a decline.
   */
  async create(params: SubscriptionCreateParams, options?: RequestOptions): Promise<WithResponse<Subscription>> {
    requireParams('params', params);
    return this.call<Subscription>({ method: 'POST', path: '/v1/subscriptions', body: params, keyUse: 'keyed', expect: ['subscription'], ...opts(options) });
  }

  /** Gate access on `status`, never on `current_period_end`. */
  async retrieve(subscriptionId: string, params: SubscriptionRetrieveParams = {}, options?: RequestOptions): Promise<WithResponse<Subscription>> {
    return this.call<Subscription>({ method: 'GET', path: `/v1/subscriptions/${pathId('subscriptionId', subscriptionId)}`, query: expandQuery(params), keyUse: 'read', expect: ['subscription'], ...opts(options) });
  }

  /**
   * Change the plan, cancel at period end (or undo it), the saved card or metadata.
   *
   * An upgrade is charged now (send `proration_behavior: 'always_invoice'`) and moves money;
   * the plan changes only after that payment is proven captured. A downgrade is scheduled for
   * the period end. Same key rules as `create`. `409 change_not_applied` means the card was
   * charged but the plan did not change: the payment is listed for a refund.
   */
  async update(subscriptionId: string, params: SubscriptionUpdateParams, options?: RequestOptions): Promise<WithResponse<Subscription>> {
    requireParams('params', params);
    return this.call<Subscription>({ method: 'POST', path: `/v1/subscriptions/${pathId('subscriptionId', subscriptionId)}`, body: params, keyUse: 'keyed', expect: ['subscription'], ...opts(options) });
  }

  /**
   * Cancel now (`DELETE`). Nothing is refunded. To end at the end of the paid period, use
   * `update(id, { cancel_at_period_end: true })` instead. Sent once, never retried by the SDK:
   * `409 subscription_changed` means nothing changed, so call it again.
   */
  async cancel(subscriptionId: string, options?: RequestOptions): Promise<WithResponse<Subscription>> {
    return this.call<Subscription>({ method: 'DELETE', path: `/v1/subscriptions/${pathId('subscriptionId', subscriptionId)}`, keyUse: 'unkeyed', expect: ['subscription'], ...opts(options) });
  }

  /**
   * Remove a scheduled downgrade or lateral change. Sent once: `409 subscription_changed`
   * means nothing changed, so call it again.
   */
  async cancelScheduledChange(subscriptionId: string, options?: RequestOptions): Promise<WithResponse<Subscription>> {
    return this.call<Subscription>({ method: 'POST', path: `/v1/subscriptions/${pathId('subscriptionId', subscriptionId)}/scheduled_change/cancel`, keyUse: 'unkeyed', expect: ['subscription'], ...opts(options) });
  }

  async pause(subscriptionId: string, params: { resumes_at?: number | null } = {}, options?: RequestOptions): Promise<WithResponse<Subscription>> {
    return this.call({ method: 'POST', path: `/v1/subscriptions/${pathId('subscriptionId', subscriptionId)}/pause`, body: params, keyUse: 'keyed', expect: ['subscription'], ...opts(options) });
  }

  async resume(subscriptionId: string, options?: RequestOptions): Promise<WithResponse<Subscription>> {
    return this.call({ method: 'POST', path: `/v1/subscriptions/${pathId('subscriptionId', subscriptionId)}/resume`, keyUse: 'keyed', expect: ['subscription'], ...opts(options) });
  }

  async releaseRenewal(subscriptionId: string, params: { fingerprint: string }, options?: RequestOptions): Promise<WithResponse<Record<string, unknown>>> {
    return this.call({ method: 'POST', path: `/v1/subscriptions/${pathId('subscriptionId', subscriptionId)}/release_renewal`, body: params, keyUse: 'keyed', ...opts(options) });
  }

  async removeDiscount(subscriptionId: string, options?: RequestOptions): Promise<WithResponse<Subscription>> {
    return this.call({ method: 'DELETE', path: `/v1/subscriptions/${pathId('subscriptionId', subscriptionId)}/discount`, keyUse: 'unkeyed', expect: ['subscription'], ...opts(options) });
  }

  async list(params: SubscriptionListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Subscription>>> {
    return this.call<ListPage<Subscription>>({ method: 'GET', path: '/v1/subscriptions', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(params: SubscriptionListParams = {}, options?: RequestOptions): AsyncGenerator<Subscription> {
    return this.paginate<Subscription>('/v1/subscriptions', { ...params }, options);
  }
}

export class Invoices extends Resource {
  async retrieve(invoiceId: string, options?: RequestOptions): Promise<WithResponse<Invoice>> {
    return this.call<Invoice>({ method: 'GET', path: `/v1/invoices/${pathId('invoiceId', invoiceId)}`, keyUse: 'read', expect: ['invoice'], ...opts(options) });
  }

  async list(params: InvoiceListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Invoice>>> {
    return this.call<ListPage<Invoice>>({ method: 'GET', path: '/v1/invoices', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(params: InvoiceListParams = {}, options?: RequestOptions): AsyncGenerator<Invoice> {
    return this.paginate<Invoice>('/v1/invoices', { ...params }, options);
  }

  /**
   * Charge an open invoice now (the customer fixed their card after a decline). Moves money.
   *
   * Every final answer, a decline included, is kept under the key: after the customer changes
   * the card, use a new key. Left out, the SDK makes one for this call and reuses it on its own
   * retries only. Returns the invoice only when it is paid; a refusal throws `PaymentError`,
   * with `declined` true only for a card decline. Other 402s are not declines:
   * `payment_method_blocked` (nothing sent; use another card), `partial_approval` (the partial
   * sale is voided, which may not be confirmed yet; use another card), `duplicate_transaction` (do not ask for another card).
   * `OutcomeUnknownError` (for example `invoice_reconciling`) is not a decline: never pay again
   * under a new key; read the invoice later.
   */
  async pay(invoiceId: string, params: InvoicePayParams = {}, options?: RequestOptions): Promise<WithResponse<Invoice>> {
    requireParams('params', params);
    return this.call<Invoice>({ method: 'POST', path: `/v1/invoices/${pathId('invoiceId', invoiceId)}/pay`, body: params, keyUse: 'keyed', expect: ['invoice'], ...opts(options) });
  }

  /** Sent once, never retried by the SDK: `409 invoice_changed` means nothing changed, so call it again. */
  async void(invoiceId: string, options?: RequestOptions): Promise<WithResponse<Invoice>> {
    return this.call<Invoice>({ method: 'POST', path: `/v1/invoices/${pathId('invoiceId', invoiceId)}/void`, body: {}, keyUse: 'unkeyed', expect: ['invoice'], ...opts(options) });
  }

  /**
   * Preview a plan change: what it would charge now (`plan_change.amount_due_now`) or at the
   * next renewal. Send `subscription_proration_date` back as `proration_date` to charge the
   * same amount. Charges nothing.
   */
  async createPreview(params: InvoicePreviewParams, options?: RequestOptions): Promise<WithResponse<InvoicePreview>> {
    requireParams('params', params);
    return this.call<InvoicePreview>({ method: 'POST', path: '/v1/invoices/create_preview', body: params, keyUse: 'unkeyed', readOnly: true, expect: ['invoice'], ...opts(options) });
  }
}

export class BillingPortalSessions extends Resource {
  /**
   * A one-time link to the hosted portal. Redirect your signed-in user to `url` at once: it
   * works once and expires after 5 minutes. Never email, store or show it.
   */
  async create(params: BillingPortalSessionCreateParams, options?: RequestOptions): Promise<WithResponse<BillingPortalSession>> {
    requireParams('params', params);
    return this.call<BillingPortalSession>({ method: 'POST', path: '/v1/billing_portal/sessions', body: params, keyUse: 'unkeyed', expect: ['billing_portal.session'], ...opts(options) });
  }
}

export class BillingSettingsResource extends Resource {
  /** Name the merchant with `{ account: 'mch_...' }` or `params.merchant_id`. */
  async retrieve(params: { merchant_id?: string } = {}, options?: RequestOptions): Promise<WithResponse<BillingSettings>> {
    return this.call<BillingSettings>({ method: 'GET', path: '/v1/billing_settings', query: { ...params }, keyUse: 'read', expect: ['billing_settings'], ...opts(options) });
  }

  /** Set the time zone and subscription guard before the merchant's first subscription. */
  async update(params: BillingSettingsUpdateParams, options?: RequestOptions): Promise<WithResponse<BillingSettings>> {
    requireParams('params', params);
    return this.call<BillingSettings>({ method: 'POST', path: '/v1/billing_settings', body: params, keyUse: 'keyed', expect: ['billing_settings'], ...opts(options) });
  }
}
