import type { RequestOptions } from '../http.js';
import { paymentMethodKey } from '../idempotency.js';
import type {
  CollectConfig,
  Customer,
  CustomerCreateParams,
  CustomerListParams,
  CustomerUpdateParams,
  Deleted,
  DiscoveredDevice,
  ListPage,
  ListParams,
  Merchant,
  MerchantConnectParams,
  MerchantCreateParams,
  MerchantDisconnectParams,
  MerchantUpdateParams,
  PaymentMethod,
  PaymentMethodCreateParams,
  PaymentMethodListParams,
  Platform,
  ProcessorConnection,
  Terminal,
  TerminalCreateParams,
  TerminalUpdateParams,
} from '../types.js';
import { Resource, opts, pathId, requireParams, type WithResponse } from './base.js';

export class Me extends Resource {
  /** The platform this key belongs to, and whether the key is live. */
  async retrieve(options?: RequestOptions): Promise<WithResponse<Platform>> {
    return this.call<Platform>({ method: 'GET', path: '/v1/me', keyUse: 'read', expect: ['platform'], ...opts(options) });
  }
}

export class Merchants extends Resource {
  async create(params: MerchantCreateParams, options?: RequestOptions): Promise<WithResponse<Merchant>> {
    requireParams('params', params);
    return this.call<Merchant>({ method: 'POST', path: '/v1/merchants', body: params, keyUse: 'keyed', expect: ['merchant'], ...opts(options) });
  }

  async retrieve(merchantId: string, options?: RequestOptions): Promise<WithResponse<Merchant>> {
    return this.call<Merchant>({ method: 'GET', path: `/v1/merchants/${pathId('merchantId', merchantId)}`, keyUse: 'read', expect: ['merchant'], ...opts(options) });
  }

  /** Rename the merchant (`display_name` shown on receipts). Unkeyed: sending the same name twice is harmless. */
  async update(merchantId: string, params: MerchantUpdateParams, options?: RequestOptions): Promise<WithResponse<Merchant>> {
    requireParams('params', params);
    return this.call<Merchant>({ method: 'PATCH', path: `/v1/merchants/${pathId('merchantId', merchantId)}`, body: params, keyUse: 'unkeyed', expect: ['merchant'], ...opts(options) });
  }

  async list(params: ListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Merchant>>> {
    return this.call<ListPage<Merchant>>({ method: 'GET', path: '/v1/merchants', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(params: ListParams = {}, options?: RequestOptions): AsyncGenerator<Merchant> {
    return this.paginate<Merchant>('/v1/merchants', { ...params }, options);
  }

  /**
   * A link for the merchant's owner to connect a payments account (live), or to get a test
   * business (test). Send the owner `connect_url`; never post to it.
   */
  async connect(merchantId: string, params: MerchantConnectParams = {}, options?: RequestOptions): Promise<WithResponse<ProcessorConnection>> {
    requireParams('params', params);
    return this.call<ProcessorConnection>({ method: 'POST', path: `/v1/merchants/${pathId('merchantId', merchantId)}/connect`, body: params, keyUse: 'unkeyed', expect: ['processor_connection'], ...opts(options) });
  }

  /**
   * Disconnect a merchant from its payments account at once, live or test.
   * Idempotent: calling it again on a merchant with nothing connected changes nothing
   * and returns the merchant.
   */
  async disconnect(merchantId: string, params: MerchantDisconnectParams = {}, options?: RequestOptions): Promise<WithResponse<Merchant>> {
    requireParams('params', params);
    return this.call<Merchant>({ method: 'POST', path: `/v1/merchants/${pathId('merchantId', merchantId)}/disconnect`, body: params, keyUse: 'unkeyed', expect: ['merchant'], ...opts(options) });
  }

  /** Where to embed the hosted card form for this merchant. */
  async collectConfig(merchantId: string, options?: RequestOptions): Promise<WithResponse<CollectConfig>> {
    return this.call<CollectConfig>({ method: 'GET', path: `/v1/merchants/${pathId('merchantId', merchantId)}/collect-config`, keyUse: 'read', expect: ['collect_config'], ...opts(options) });
  }
}

export class Terminals extends Resource {
  /** Register a terminal: a simulated one (test mode) or a discovered physical device. */
  async create(merchantId: string, params: TerminalCreateParams, options?: RequestOptions): Promise<WithResponse<Terminal>> {
    requireParams('params', params);
    return this.call<Terminal>({ method: 'POST', path: `/v1/merchants/${pathId('merchantId', merchantId)}/terminals`, body: params, keyUse: 'keyed', expect: ['terminal'], ...opts(options) });
  }

  async list(merchantId: string, params: ListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Terminal>>> {
    return this.call<ListPage<Terminal>>({ method: 'GET', path: `/v1/merchants/${pathId('merchantId', merchantId)}/terminals`, query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(merchantId: string, params: ListParams = {}, options?: RequestOptions): AsyncGenerator<Terminal> {
    return this.paginate<Terminal>(`/v1/merchants/${pathId('merchantId', merchantId)}/terminals`, { ...params }, options);
  }

  async retrieve(terminalId: string, options?: RequestOptions): Promise<WithResponse<Terminal>> {
    return this.call<Terminal>({ method: 'GET', path: `/v1/terminals/${pathId('terminalId', terminalId)}`, keyUse: 'read', expect: ['terminal'], ...opts(options) });
  }

  async update(terminalId: string, params: TerminalUpdateParams, options?: RequestOptions): Promise<WithResponse<Terminal>> {
    requireParams('params', params);
    return this.call<Terminal>({ method: 'PATCH', path: `/v1/terminals/${pathId('terminalId', terminalId)}`, body: params, keyUse: 'unkeyed', expect: ['terminal'], ...opts(options) });
  }

  /** List the merchant's physical devices the Processor knows. Live mode. */
  async discover(merchantId: string, options?: RequestOptions): Promise<WithResponse<ListPage<DiscoveredDevice>>> {
    return this.call<ListPage<DiscoveredDevice>>({ method: 'POST', path: `/v1/merchants/${pathId('merchantId', merchantId)}/terminals/discover`, keyUse: 'unkeyed', expect: ['list'], ...opts(options) });
  }

  async ping(terminalId: string, options?: RequestOptions): Promise<WithResponse<Terminal>> {
    return this.call<Terminal>({ method: 'POST', path: `/v1/terminals/${pathId('terminalId', terminalId)}/ping`, keyUse: 'unkeyed', expect: ['terminal'], ...opts(options) });
  }

  /** Request a terminal refund; physical device refunds may remain pending until confirmed. */
  async refund(terminalId: string, params: { payment_id: string; amount_cents?: number; reason?: string }, options?: RequestOptions): Promise<WithResponse<import('../types.js').Refund>> {
    return this.call({ method: 'POST', path: `/v1/terminals/${pathId('terminalId', terminalId)}/refund`, body: params, keyUse: 'keyed', expect: ['refund'], ...opts(options) });
  }
}

export class Customers extends Resource {
  async create(params: CustomerCreateParams = {}, options?: RequestOptions): Promise<WithResponse<Customer>> {
    requireParams('params', params);
    return this.call<Customer>({ method: 'POST', path: '/v1/customers', body: params, keyUse: 'keyed', expect: ['customer'], ...opts(options) });
  }

  /** A deleted customer answers `{ object: 'customer', id, deleted: true }`. */
  async retrieve(customerId: string, options?: RequestOptions): Promise<WithResponse<Customer | Deleted>> {
    return this.call<Customer | Deleted>({ method: 'GET', path: `/v1/customers/${pathId('customerId', customerId)}`, keyUse: 'read', expect: ['customer'], ...opts(options) });
  }

  async update(customerId: string, params: CustomerUpdateParams, options?: RequestOptions): Promise<WithResponse<Customer>> {
    requireParams('params', params);
    return this.call<Customer>({ method: 'PATCH', path: `/v1/customers/${pathId('customerId', customerId)}`, body: params, keyUse: 'unkeyed', expect: ['customer'], ...opts(options) });
  }

  async delete(customerId: string, options?: RequestOptions): Promise<WithResponse<Deleted>> {
    return this.call<Deleted>({ method: 'DELETE', path: `/v1/customers/${pathId('customerId', customerId)}`, keyUse: 'unkeyed', expect: ['customer'], ...opts(options) });
  }

  async list(params: CustomerListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Customer | Deleted>>> {
    return this.call<ListPage<Customer | Deleted>>({ method: 'GET', path: '/v1/customers', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(params: CustomerListParams = {}, options?: RequestOptions): AsyncGenerator<Customer | Deleted> {
    return this.paginate<Customer | Deleted>('/v1/customers', { ...params }, options);
  }

  /** One page of the customer's saved cards. */
  async listPaymentMethods(customerId: string, params: ListParams & { include_deleted?: boolean } = {}, options?: RequestOptions): Promise<WithResponse<ListPage<PaymentMethod>>> {
    return this.call<ListPage<PaymentMethod>>({ method: 'GET', path: `/v1/customers/${pathId('customerId', customerId)}/payment_methods`, query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }
}

export class PaymentMethods extends Resource {
  /**
   * Save a card from a nonce of the hosted save form. Needs the cardholder's consent.
   * Without an `idempotencyKey` the key is a SHA-256 of the merchant, customer and nonce.
   */
  async create(params: PaymentMethodCreateParams, options?: RequestOptions): Promise<WithResponse<PaymentMethod>> {
    requireParams('params', params);
    const merchant = params.merchant_id ?? options?.account ?? null;
    return this.call<PaymentMethod>({
      method: 'POST',
      path: '/v1/payment_methods',
      body: params,
      keyUse: 'keyed',
      expect: ['payment_method'],
      defaultKey: typeof params.nonce === 'string' && typeof params.customer === 'string'
        ? paymentMethodKey(merchant, params.customer, params.nonce) : undefined,
      ...opts(options),
    });
  }

  async retrieve(paymentMethodId: string, options?: RequestOptions): Promise<WithResponse<PaymentMethod>> {
    return this.call<PaymentMethod>({ method: 'GET', path: `/v1/payment_methods/${pathId('paymentMethodId', paymentMethodId)}`, keyUse: 'read', expect: ['payment_method'], ...opts(options) });
  }

  async list(params: PaymentMethodListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<PaymentMethod>>> {
    return this.call<ListPage<PaymentMethod>>({ method: 'GET', path: '/v1/payment_methods', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(params: PaymentMethodListParams = {}, options?: RequestOptions): AsyncGenerator<PaymentMethod> {
    return this.paginate<PaymentMethod>('/v1/payment_methods', { ...params }, options);
  }

  /**
   * Delete a saved card. `409 payment_method_in_use` with `retryAfter` means a payment using it
   * is still pending: wait and delete again.
   */
  async delete(paymentMethodId: string, options?: RequestOptions): Promise<WithResponse<PaymentMethod>> {
    return this.call<PaymentMethod>({ method: 'DELETE', path: `/v1/payment_methods/${pathId('paymentMethodId', paymentMethodId)}`, keyUse: 'unkeyed', expect: ['payment_method'], ...opts(options) });
  }
}
