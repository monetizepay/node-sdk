import { guardMetadata, guardNonce, guardText } from '../card-guard.js';
import { InvalidRequestError } from '../errors.js';
import type { RequestOptions } from '../http.js';
import { cancelKey, paymentKey, refundKey, voidKey } from '../idempotency.js';
import type {
  ListPage,
  ListParams,
  Payment,
  PaymentCreateParams,
  PaymentListParams,
  PaymentRefundParams,
  Receipt,
  Refund,
  SimulateParams,
} from '../types.js';
import { Resource, opts, pathId, requireParams, type WithResponse } from './base.js';

/** @internal The card-data guard on a payment body. */
export function guardPaymentBody(params: Record<string, unknown>): void {
  guardText('platform_reference', params.platform_reference);
  guardText('description', params.description);
  guardMetadata('metadata', params.metadata);
  guardNonce('nonce', params.nonce);
  const save = params.save_payment_method as Record<string, unknown> | null | undefined;
  if (save && typeof save === 'object') guardMetadata('save_payment_method[metadata]', save.metadata);
}

export class Payments extends Resource {
  /**
   * Create a payment (`POST /v1/payments`).
   *
   * Resolves with the payment whatever its state: a `failed` payment is an answer, not an error.
   * Read it with `readPaymentOutcome`. Throws OutcomeUnknownError when the answer does not decide
   * the payment: then send the same params again with the same `idempotencyKey`, or call
   * `findByReference`. Never treat that as a decline.
   *
   * Without an `idempotencyKey` the key is derived from the merchant and `platform_reference`, so
   * the same order sent twice is the same payment.
   */
  async create(params: PaymentCreateParams, options?: RequestOptions): Promise<WithResponse<Payment>> {
    requireParams('params', params);
    if (typeof params.platform_reference !== 'string' || !params.platform_reference) {
      throw new InvalidRequestError({
        message: 'platform_reference is required: your own id for this payment, unique per merchant.',
        type: 'invalid_request',
        code: 'parameter_missing',
        param: 'platform_reference',
      });
    }
    guardPaymentBody(params as unknown as Record<string, unknown>);
    const merchant = (params as { merchant_id?: string | null }).merchant_id ?? options?.account ?? null;
    return this.call<Payment>({
      method: 'POST',
      path: '/v1/payments',
      body: params,
      keyUse: 'keyed',
      defaultKey: paymentKey(merchant, params.platform_reference),
      platformReference: params.platform_reference,
      ...opts(options),
    });
  }

  /** Retrieve a payment. */
  async retrieve(paymentId: string, options?: RequestOptions): Promise<WithResponse<Payment>> {
    return this.call<Payment>({ method: 'GET', path: `/v1/payments/${pathId('paymentId', paymentId)}`, keyUse: 'read', ...opts(options) });
  }

  /** One page of payments, newest first. */
  async list(params: PaymentListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Payment>>> {
    guardText('platform_reference', params.platform_reference);
    return this.call<ListPage<Payment>>({ method: 'GET', path: '/v1/payments', query: { ...params }, keyUse: 'read', ...opts(options) });
  }

  /** Every payment matching the params, following `next_cursor`. */
  listAll(params: PaymentListParams = {}, options?: RequestOptions): AsyncGenerator<Payment> {
    guardText('platform_reference', params.platform_reference);
    return this.paginate<Payment>('/v1/payments', { ...params }, options);
  }

  /**
   * The payment with this `platform_reference`, or null when there is none.
   *
   * An empty answer while the original create may still be running proves nothing. Once that
   * request has ended, an empty answer (same key mode, same merchant) means no charge was sent
   * for the reference.
   */
  async findByReference(params: { platform_reference: string; merchant_id?: string }, options?: RequestOptions): Promise<Payment | null> {
    requireParams('params', params);
    if (typeof params.platform_reference !== 'string' || !params.platform_reference) {
      throw new InvalidRequestError({ message: 'platform_reference is required.', type: 'invalid_request', code: 'parameter_missing', param: 'platform_reference' });
    }
    const page = await this.list({ ...params, limit: 2 }, options);
    if (page.data.length === 0) return null;
    if (page.data.length > 1 || page.has_more) {
      throw new InvalidRequestError({
        message: 'More than one payment has this platform_reference (on different merchants): send merchant_id.',
        type: 'invalid_request',
        code: 'parameter_invalid',
        param: 'merchant_id',
      });
    }
    return page.data[0]!;
  }

  /** Cancel a terminal payment that is still waiting for a card. Not for keyed payments. */
  async cancel(paymentId: string, options?: RequestOptions): Promise<WithResponse<Payment>> {
    const id = pathId('paymentId', paymentId);
    return this.call<Payment>({ method: 'POST', path: `/v1/payments/${id}/cancel`, keyUse: 'keyed', defaultKey: cancelKey(id), ...opts(options) });
  }

  /**
   * Refund a settled payment, in full (no amount) or in part.
   *
   * Without an `idempotencyKey` the key is derived from the payment and the amount, so the same
   * refund sent twice refunds once. A second, equal partial refund needs its own key.
   * A refund `failed` with `processor_unverified` is unknown, not refused: do not refund by other
   * means. `409 not_settled_use_void` means the sale has not settled: voiding reverses the whole
   * charge, so get separate approval before calling `void`. It is never done automatically.
   */
  async refund(paymentId: string, params: PaymentRefundParams = {}, options?: RequestOptions): Promise<WithResponse<Refund>> {
    const id = pathId('paymentId', paymentId);
    requireParams('params', params);
    const amount = params.amount_cents;
    if (amount !== undefined && (!Number.isSafeInteger(amount) || amount < 1)) {
      throw new InvalidRequestError({ message: 'amount_cents must be a positive whole number of cents.', type: 'invalid_request', code: 'parameter_invalid', param: 'amount_cents' });
    }
    return this.call<Refund>({
      method: 'POST',
      path: `/v1/payments/${id}/refund`,
      body: amount === undefined ? {} : { amount_cents: amount },
      keyUse: 'keyed',
      defaultKey: refundKey(id, amount),
      ...opts(options),
    });
  }

  /**
   * Void a payment that has not settled: reverses the entire charge. `409 settled_use_refund`
   * means it settled; refunding instead is your or the merchant's decision, never automatic.
   */
  async void(paymentId: string, options?: RequestOptions): Promise<WithResponse<Refund>> {
    const id = pathId('paymentId', paymentId);
    return this.call<Refund>({ method: 'POST', path: `/v1/payments/${id}/void`, body: {}, keyUse: 'keyed', defaultKey: voidKey(id), ...opts(options) });
  }

  /** The receipt link of a succeeded payment. */
  async receipt(paymentId: string, options?: RequestOptions): Promise<WithResponse<Receipt>> {
    return this.call<Receipt>({ method: 'GET', path: `/v1/payments/${pathId('paymentId', paymentId)}/receipt`, keyUse: 'read', ...opts(options) });
  }

  /** One page of a payment's refunds and voids. */
  async listRefunds(paymentId: string, params: ListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Refund>>> {
    return this.call<ListPage<Refund>>({ method: 'GET', path: `/v1/payments/${pathId('paymentId', paymentId)}/refunds`, query: { ...params }, keyUse: 'read', ...opts(options) });
  }
}

export class Refunds extends Resource {
  /** Retrieve a refund or void. */
  async retrieve(refundId: string, options?: RequestOptions): Promise<WithResponse<Refund>> {
    return this.call<Refund>({ method: 'GET', path: `/v1/refunds/${pathId('refundId', refundId)}`, keyUse: 'read', ...opts(options) });
  }
}

export class SandboxTerminals extends Resource {
  /** Test mode only: decide a pending payment on a simulated terminal. */
  async simulate(terminalId: string, params: SimulateParams, options?: RequestOptions): Promise<WithResponse<Payment>> {
    this.testOnly('Terminal simulation');
    const id = pathId('terminalId', terminalId);
    requireParams('params', params);
    return this.call<Payment>({ method: 'POST', path: `/v1/sandbox/terminals/${id}/simulate`, body: params, keyUse: 'unkeyed', ...opts(options) });
  }
}
