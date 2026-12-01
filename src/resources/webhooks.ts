import type { RequestOptions } from '../http.js';
import type {
  Deleted,
  Delivery,
  Event,
  EventListParams,
  ListPage,
  ListParams,
  WebhookEndpoint,
  WebhookEndpointCreateParams,
  WebhookEndpointUpdateParams,
  WebhookEndpointWithSecret,
  WebhookScorecard,
  WebhookTestParams,
} from '../types.js';
import { constructEvent, verifyWebhookSignature, type RawBody, type VerifyOptions } from '../webhooks.js';
import { Resource, opts, pathId, requireParams, type WithResponse } from './base.js';

export class WebhookEndpoints extends Resource {
  /**
   * Register an endpoint. The answer's `secret` (whsec_...) is shown exactly once: store it.
   * Register each URL once per environment; a URL registered twice receives everything twice.
   */
  async create(params: WebhookEndpointCreateParams, options?: RequestOptions): Promise<WithResponse<WebhookEndpointWithSecret>> {
    requireParams('params', params);
    return this.call<WebhookEndpointWithSecret>({ method: 'POST', path: '/v1/webhooks', body: params, keyUse: 'keyed', expect: ['webhook_endpoint'], ...opts(options) });
  }

  async retrieve(webhookId: string, options?: RequestOptions): Promise<WithResponse<WebhookEndpoint>> {
    return this.call<WebhookEndpoint>({ method: 'GET', path: `/v1/webhooks/${pathId('webhookId', webhookId)}`, keyUse: 'read', expect: ['webhook_endpoint'], ...opts(options) });
  }

  async list(params: ListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<WebhookEndpoint>>> {
    return this.call<ListPage<WebhookEndpoint>>({ method: 'GET', path: '/v1/webhooks', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(params: ListParams = {}, options?: RequestOptions): AsyncGenerator<WebhookEndpoint> {
    return this.paginate<WebhookEndpoint>('/v1/webhooks', { ...params }, options);
  }

  /** Change an endpoint. `{ active: false }` pauses its deliveries. */
  async update(webhookId: string, params: WebhookEndpointUpdateParams, options?: RequestOptions): Promise<WithResponse<WebhookEndpoint>> {
    requireParams('params', params);
    return this.call<WebhookEndpoint>({ method: 'PATCH', path: `/v1/webhooks/${pathId('webhookId', webhookId)}`, body: params, keyUse: 'unkeyed', expect: ['webhook_endpoint'], ...opts(options) });
  }

  async delete(webhookId: string, options?: RequestOptions): Promise<WithResponse<Deleted>> {
    return this.call<Deleted>({ method: 'DELETE', path: `/v1/webhooks/${pathId('webhookId', webhookId)}`, keyUse: 'unkeyed', expect: ['webhook_endpoint'], ...opts(options) });
  }

  /**
   * A new secret. For 24 hours deliveries carry two signatures, one per secret: pass both
   * secrets to `constructEvent` until you have switched.
   */
  async rotateSecret(webhookId: string, options?: RequestOptions): Promise<WithResponse<WebhookEndpointWithSecret>> {
    return this.call<WebhookEndpointWithSecret>({ method: 'POST', path: `/v1/webhooks/${pathId('webhookId', webhookId)}/rotate-secret`, keyUse: 'keyed', expect: ['webhook_endpoint'], ...opts(options) });
  }

  /** Send one `webhook.test` event now (or, in test mode, a sample of a billing type). Not retried. */
  async test(webhookId: string, params: WebhookTestParams = {}, options?: RequestOptions): Promise<WithResponse<Delivery>> {
    requireParams('params', params);
    if (params.event_type !== undefined) this.testOnly('A sample event');
    return this.call<Delivery>({ method: 'POST', path: `/v1/webhooks/${pathId('webhookId', webhookId)}/test`, body: params, keyUse: 'unkeyed', expect: ['webhook_delivery'], ...opts(options) });
  }

  /** Run the four-check scorecard against your receiver. Not retried. */
  async verify(webhookId: string, options?: RequestOptions): Promise<WithResponse<WebhookScorecard>> {
    return this.call<WebhookScorecard>({ method: 'POST', path: `/v1/webhooks/${pathId('webhookId', webhookId)}/verify`, keyUse: 'unkeyed', expect: ['webhook_scorecard'], ...opts(options) });
  }

  async listDeliveries(webhookId: string, params: ListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Delivery>>> {
    return this.call<ListPage<Delivery>>({ method: 'GET', path: `/v1/webhooks/${pathId('webhookId', webhookId)}/deliveries`, query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAllDeliveries(webhookId: string, params: ListParams = {}, options?: RequestOptions): AsyncGenerator<Delivery> {
    return this.paginate<Delivery>(`/v1/webhooks/${pathId('webhookId', webhookId)}/deliveries`, { ...params }, options);
  }
}

export class Deliveries extends Resource {
  async retrieve(deliveryId: string, options?: RequestOptions): Promise<WithResponse<Delivery>> {
    return this.call<Delivery>({ method: 'GET', path: `/v1/deliveries/${pathId('deliveryId', deliveryId)}`, keyUse: 'read', expect: ['webhook_delivery'], ...opts(options) });
  }

  /** Send a delivery again after fixing your receiver. Not retried. */
  async redeliver(deliveryId: string, options?: RequestOptions): Promise<WithResponse<Delivery>> {
    return this.call<Delivery>({ method: 'POST', path: `/v1/deliveries/${pathId('deliveryId', deliveryId)}/redeliver`, keyUse: 'unkeyed', expect: ['webhook_delivery'], ...opts(options) });
  }
}

export class Events extends Resource {
  async retrieve(eventId: string, options?: RequestOptions): Promise<WithResponse<Event>> {
    return this.call<Event>({ method: 'GET', path: `/v1/events/${pathId('eventId', eventId)}`, keyUse: 'read', expect: ['event'], ...opts(options) });
  }

  /** One page of events, newest first, in event id order. */
  async list(params: EventListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Event>>> {
    return this.call<ListPage<Event>>({ method: 'GET', path: '/v1/events', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  /**
   * Every event matching the params: the catch-up path. Poll with `since` set to the newest
   * `created` you handled minus 300, and handle each event id once.
   */
  listAll(params: EventListParams = {}, options?: RequestOptions): AsyncGenerator<Event> {
    return this.paginate<Event>('/v1/events', { ...params }, options);
  }
}

/** Webhook signature helpers, also exported standalone (they need no API key). */
export class Webhooks {
  /** Verify a delivery and return its event, or throw SignatureVerificationError (answer 401). */
  constructEvent(rawBody: RawBody, signatureHeader: string | null | undefined, secrets: string | readonly string[], options?: VerifyOptions): Event {
    return constructEvent(rawBody, signatureHeader, secrets, options);
  }

  /** True when the signature verifies. */
  verifySignature(signatureHeader: string | null | undefined, rawBody: RawBody, secrets: string | readonly string[], options?: VerifyOptions): boolean {
    return verifyWebhookSignature(signatureHeader, rawBody, secrets, options);
  }
}
