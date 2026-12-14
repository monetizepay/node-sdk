import type { RequestOptions } from '../http.js';
import type { ListPage, Payment } from '../types.js';
import type { Subscription } from '../types-billing.js';
import { Resource, opts, pathId, type WithResponse } from './base.js';

export interface HeldRenewal {
  object: 'held_renewal'; subscription: string; customer: string; merchant: string; livemode: boolean;
  status: 'release_asked' | 'halted' | 'held'; releasable: boolean; reason: string | null;
  period_start: number | null; period_end: number | null; amount_due: number | null; currency: string | null;
  fingerprint: string | null; operator_blocker: string | null; operator_releasable: boolean;
}
export interface Store { object: 'store'; id: string; [key: string]: unknown }
export interface BatchSummary { object: string; id: string; [key: string]: unknown }
export interface Settlement { object: string; id: string; [key: string]: unknown }

export class HeldRenewals extends Resource {
  async list(params: { merchant_id?: string; limit?: number; starting_after?: string } = {}, options?: RequestOptions): Promise<WithResponse<ListPage<HeldRenewal>>> {
    return this.call({ method: 'GET', path: '/v1/held_renewals', query: params, keyUse: 'read', expect: ['list'], ...opts(options) });
  }
  async release(params: { fingerprint: string; merchant_id?: string; starting_after?: string }, options?: RequestOptions): Promise<WithResponse<{ object: 'held_renewal_release'; merchant: string; subscriptions: string[]; has_more: boolean }>> {
    return this.call({ method: 'POST', path: '/v1/held_renewals/release', body: params, keyUse: 'keyed', expect: ['held_renewal_release'], ...opts(options) });
  }
}

export class MerchantExtras extends Resource {
  async batches(merchantId: string, params: { limit?: number } = {}, options?: RequestOptions): Promise<WithResponse<ListPage<BatchSummary>>> {
    return this.call({ method: 'GET', path: `/v1/merchants/${pathId('merchantId', merchantId)}/batches`, query: params, keyUse: 'read', expect: ['list'], ...opts(options) });
  }
  async settlements(merchantId: string, params: { status?: string; batch_id?: string; limit?: number } = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Settlement>>> {
    return this.call({ method: 'GET', path: `/v1/merchants/${pathId('merchantId', merchantId)}/settlements`, query: params, keyUse: 'read', expect: ['list'], ...opts(options) });
  }
  async stores(merchantId: string, params: { limit?: number } = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Store>>> {
    return this.call({ method: 'GET', path: `/v1/merchants/${pathId('merchantId', merchantId)}/stores`, query: params, keyUse: 'read', expect: ['list'], ...opts(options) });
  }
  async store(merchantId: string, storeId: string, options?: RequestOptions): Promise<WithResponse<Store>> {
    return this.call({ method: 'GET', path: `/v1/merchants/${pathId('merchantId', merchantId)}/stores/${pathId('storeId', storeId)}`, keyUse: 'read', expect: ['store'], ...opts(options) });
  }
  async setDefaultStore(merchantId: string, storeId: string, options?: RequestOptions): Promise<WithResponse<Store>> {
    return this.call({ method: 'POST', path: `/v1/merchants/${pathId('merchantId', merchantId)}/stores/${pathId('storeId', storeId)}/set_default`, keyUse: 'keyed', expect: ['store'], ...opts(options) });
  }
  async walletConfig(merchantId: string, options?: RequestOptions): Promise<WithResponse<Record<string, unknown>>> {
    return this.call({ method: 'GET', path: `/v1/merchants/${pathId('merchantId', merchantId)}/wallet-config`, keyUse: 'read', expect: ['wallet_config'], ...opts(options) });
  }
}

export class SandboxAdmin extends Resource {
  async reset(params: { confirmation: 'RESET TEST DATA' }, options?: RequestOptions): Promise<WithResponse<{ deleted: Record<string, number> }>> {
    this.testOnly('Sandbox reset');
    return this.call({ method: 'POST', path: '/v1/sandbox/reset', body: params, keyUse: 'unkeyed', ...opts(options) });
  }
}

export class AgentSetup extends Resource {
  async poll(setupId: string, params: { poll_token: string }, options?: RequestOptions): Promise<WithResponse<Record<string, unknown>>> {
    return this.call({ method: 'POST', path: `/v1/agent_setup/${pathId('setupId', setupId)}/poll`, body: params, keyUse: 'unkeyed', ...opts(options) });
  }
}

export type { Payment, Subscription };
