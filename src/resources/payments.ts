import { InvalidRequestError, OutcomeUnknownError } from '../errors.js';
import type { RequestOptions } from '../http.js';
import { cancelKey, fullRefundKey, voidKey } from '../idempotency.js';
import type {
  ListPage,
  ListParams,
  Payment,
  PaymentCreateParams,
  PaymentListParams,
  PaymentRefundParams,
  Receipt,
  Refund,
  RefundCreateParams,
  RefundListParams,
  SimulateParams,
} from '../types.js';
import { Resource, opts, pathId, requireParams, type WithResponse } from './base.js';

export class Payments extends Resource {
  /**
   * Create a payment (`POST /v1/payments`).
   *
   * Resolves with the payment whatever its state: a `failed` payment is an answer, not an error.
   * Read it with `readPaymentOutcome`. Throws OutcomeUnknownError when the answer does not decide
   * the payment: then send the same params again with the same `idempotencyKey`, or call
   * `findByReference`. Never treat that as a decline. Any error with `paymentMayExist` means: read
   * the payment by its reference before doing anything else.
   *
   * Without an `idempotencyKey` a random key is made for this call and reused for its retries
   * (`lastResponse.idempotencyKey`, `error.idempotencyKey`). The `platform_reference` is what keeps
   * one order from being charged twice: the service never makes a second payment under it.
   * A replayed answer (`lastResponse.idempotentReplayed`) is historical: re-read the payment.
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
    const payment = await this.call<Payment>({
      method: 'POST',
      path: '/v1/payments',
      body: params,
      keyUse: 'keyed',
      expect: ['payment'],
      paymentCreate: { platformReference: params.platform_reference },
      ...opts(options),
    });
    // The answer must be the payment that was asked for.
    if (payment.platform_reference !== params.platform_reference || payment.amount_cents !== params.amount_cents) {
      throw new OutcomeUnknownError({
        message: 'The answer names another payment than the one sent. Read the payment by its reference.',
        type: 'response_invalid',
        code: 'response_mismatch',
        statusCode: payment.lastResponse.statusCode,
        requestId: payment.lastResponse.requestId,
        idempotencyKey: payment.lastResponse.idempotencyKey,
        platformReference: params.platform_reference,
        declinable: false,
      });
    }
    return payment;
  }

  /** Retrieve a payment. */
  async retrieve(paymentId: string, options?: RequestOptions): Promise<WithResponse<Payment>> {
    return this.call<Payment>({ method: 'GET', path: `/v1/payments/${pathId('paymentId', paymentId)}`, keyUse: 'read', expect: ['payment'], ...opts(options) });
  }

  /** Capture an authorized payment. */
  async capture(paymentId: string, params: { amount_cents?: number; tip_cents?: number } = {}, options?: RequestOptions): Promise<WithResponse<Payment>> {
    return this.call({ method: 'POST', path: `/v1/payments/${pathId('paymentId', paymentId)}/capture`, body: params, keyUse: 'keyed', expect: ['payment'], ...opts(options) });
  }

  /** Adjust the tip on a payment. */
  async tip(paymentId: string, params: { tip_cents: number }, options?: RequestOptions): Promise<WithResponse<Payment>> {
    return this.call({ method: 'POST', path: `/v1/payments/${pathId('paymentId', paymentId)}/tip`, body: params, keyUse: 'keyed', expect: ['payment'], ...opts(options) });
  }

  /** One page of payments, newest first. */
  async list(params: PaymentListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Payment>>> {
    return this.call<ListPage<Payment>>({ method: 'GET', path: '/v1/payments', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  /** Every payment matching the params, following `next_cursor`. */
  listAll(params: PaymentListParams = {}, options?: RequestOptions): AsyncGenerator<Payment> {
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
    return this.call<Payment>({ method: 'POST', path: `/v1/payments/${id}/cancel`, keyUse: 'keyed', defaultKey: cancelKey(id), expect: ['payment'], ...opts(options) });
  }

  /**
   * Refund a settled payment, in full (no amount) or in part.
   *
   * A full refund (no `amount_cents`) without an `idempotencyKey` uses a key derived from the
   * payment, so it is made once however often it is sent. `payments.refund` and `refunds.create`
   * share the full-refund key, so pick one of the two methods per payment (calling both for a
   * full refund within 24 hours answers `idempotency_key_reused`, nothing sent). A partial refund needs your own
   * `idempotencyKey`, one per logical refund, kept with the return it pays: the SDK cannot tell
   * a retry from a second refund of the same amount, so it refuses to guess and sends nothing.
   * The service keeps a refusal under its key for 24 hours: after `409 not_settled_use_void` and a
   * settle, refund with a new `idempotencyKey`.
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
    if (amount !== undefined && (options?.idempotencyKey === undefined || options.idempotencyKey === null)) {
      throw new InvalidRequestError({
        message: 'A partial refund needs an idempotencyKey: one per logical refund, stored with it and ' +
          'reused only to retry that refund. Nothing was sent.',
        type: 'invalid_request',
        code: 'idempotency_key_required',
        param: 'Idempotency-Key',
      });
    }
    return this.call<Refund>({
      method: 'POST',
      path: `/v1/payments/${id}/refund`,
      body: amount === undefined ? {} : { amount_cents: amount },
      keyUse: 'keyed',
      defaultKey: amount === undefined ? fullRefundKey(id) : undefined,
      expect: ['refund'],
      ...opts(options),
    });
  }

  /**
   * Void a payment that has not settled: reverses the entire charge. `409 settled_use_refund`
   * means it settled; refunding instead is your or the merchant's decision, never automatic.
   */
  async void(paymentId: string, options?: RequestOptions): Promise<WithResponse<Refund>> {
    const id = pathId('paymentId', paymentId);
    return this.call<Refund>({ method: 'POST', path: `/v1/payments/${id}/void`, body: {}, keyUse: 'keyed', defaultKey: voidKey(id), expect: ['refund'], ...opts(options) });
  }

  /** The receipt link of a succeeded payment. */
  async receipt(paymentId: string, options?: RequestOptions): Promise<WithResponse<Receipt>> {
    return this.call<Receipt>({ method: 'GET', path: `/v1/payments/${pathId('paymentId', paymentId)}/receipt`, keyUse: 'read', expect: ['receipt'], ...opts(options) });
  }

  /** One page of a payment's refunds and voids. */
  async listRefunds(paymentId: string, params: ListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Refund>>> {
    return this.call<ListPage<Refund>>({ method: 'GET', path: `/v1/payments/${pathId('paymentId', paymentId)}/refunds`, query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }
}

export class Refunds extends Resource {
  /**
   * Create a refund (`POST /v1/refunds`), in full (no `amount`) or in part.
   *
   * Follows the same safety rules as `payments.refund`: a full refund without an `idempotencyKey`
   * derives a deterministic key from the payment id; a partial refund (`amount` set) requires
   * your own `idempotencyKey` and refuses to guess. `refunds.create` and `payments.refund` share
   * the full-refund key, so pick one of the two methods per payment (calling both for a full
   * refund within 24 hours answers `idempotency_key_reused`, nothing sent).
   */
  async create(params: RefundCreateParams, options?: RequestOptions): Promise<WithResponse<Refund>> {
    requireParams('params', params);
    const paymentId = params.payment_intent ?? params.payment;
    if (typeof paymentId !== 'string' || !paymentId) {
      throw new InvalidRequestError({
        message: 'payment_intent (or payment) is required: the pay_... id to refund.',
        type: 'invalid_request',
        code: 'parameter_missing',
        param: 'payment_intent',
      });
    }
    const amount = params.amount;
    if (amount !== undefined && (!Number.isSafeInteger(amount) || amount < 1)) {
      throw new InvalidRequestError({
        message: 'amount must be a positive whole number of cents.',
        type: 'invalid_request',
        code: 'parameter_invalid',
        param: 'amount',
      });
    }
    if (amount !== undefined && (options?.idempotencyKey === undefined || options.idempotencyKey === null)) {
      throw new InvalidRequestError({
        message: 'A partial refund needs an idempotencyKey: one per logical refund, stored with it and ' +
          'reused only to retry that refund. Nothing was sent.',
        type: 'invalid_request',
        code: 'idempotency_key_required',
        param: 'Idempotency-Key',
      });
    }
    return this.call<Refund>({
      method: 'POST',
      path: '/v1/refunds',
      body: params,
      keyUse: 'keyed',
      defaultKey: amount === undefined ? fullRefundKey(paymentId) : undefined,
      expect: ['refund'],
      ...opts(options),
    });
  }

  /** Retrieve a refund or void. */
  async retrieve(refundId: string, options?: RequestOptions): Promise<WithResponse<Refund>> {
    return this.call<Refund>({ method: 'GET', path: `/v1/refunds/${pathId('refundId', refundId)}`, keyUse: 'read', expect: ['refund'], ...opts(options) });
  }

  /** One page of refunds and voids, newest first. */
  async list(params: RefundListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Refund>>> {
    return this.call<ListPage<Refund>>({ method: 'GET', path: '/v1/refunds', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  /** Every refund and void matching the params, following `next_cursor`. */
  listAll(params: RefundListParams = {}, options?: RequestOptions): AsyncGenerator<Refund> {
    return this.paginate<Refund>('/v1/refunds', { ...params }, options);
  }
}

export class SandboxTerminals extends Resource {
  /** Test mode only: decide a pending payment on a simulated terminal. */
  async simulate(terminalId: string, params: SimulateParams, options?: RequestOptions): Promise<WithResponse<Payment>> {
    this.testOnly('Terminal simulation');
    const id = pathId('terminalId', terminalId);
    requireParams('params', params);
    return this.call<Payment>({ method: 'POST', path: `/v1/sandbox/terminals/${id}/simulate`, body: params, keyUse: 'unkeyed', expect: ['payment'], ...opts(options) });
  }
}
