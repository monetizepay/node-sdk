import {
  DEFAULT_BASE_URL,
  DEFAULT_MAX_RETRIES,
  DEFAULT_MAX_RETRY_WAIT_MS,
  DEFAULT_TIMEOUT_MS,
  HttpClient,
  checkRetries,
  checkTimeout,
} from './http.js';
import { Customers, Me, Merchants, PaymentMethods, Terminals } from './resources/accounts.js';
import { Payments, Refunds, SandboxTerminals } from './resources/payments.js';
import { TestHelperMerchants } from './resources/test-helpers.js';
import { Deliveries, Events, WebhookEndpoints, Webhooks } from './resources/webhooks.js';

export interface MonetizePayOptions {
  /** Default `https://api.monetize.pay`. https only; http only for localhost. */
  baseUrl?: string;
  /** Timeout of each attempt, in milliseconds. Default 30000. */
  timeoutMs?: number;
  /** Retries of a request whose answer allows one, 0 to 3. Default 2. */
  maxRetries?: number;
  /**
   * The longest the SDK waits before one retry, in milliseconds (0 to 60000, default 10000).
   * An answer asking for a longer wait is thrown at once with `retryAfter` set.
   */
  maxRetryWaitMs?: number;
  /** A fetch implementation. Default: the global fetch (Node 18+). */
  fetch?: typeof fetch;
  /** @internal Tests only. */
  sleep?: (ms: number) => Promise<void>;
  /** @internal Tests only. */
  now?: () => number;
}

const KEY_PATTERN = /^zp_(test|live)_[A-Za-z0-9_]{1,200}$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function checkBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError('baseUrl must be an absolute URL.');
  }
  const local = url.protocol === 'http:' && LOOPBACK.has(url.hostname);
  if ((url.protocol !== 'https:' && !local) || url.username || url.password || url.search || url.hash ||
      (url.pathname !== '/' && url.pathname !== '')) {
    throw new TypeError('baseUrl must be an https origin with no path, credentials, query or fragment (http only for localhost).');
  }
  return url.origin;
}

/**
 * The Monetize.Pay API client.
 *
 * ```ts
 * const mp = new MonetizePay(process.env.MONETIZEPAY_API_KEY!);
 * ```
 *
 * Test keys (`zp_test_...`) can never move real money. Live keys (`zp_live_...`) need a
 * connected merchant for payment writes; test-only helpers refuse a live key before sending.
 */
export class MonetizePay {
  /** True for a live key (`zp_live_...`). */
  readonly livemode: boolean;

  readonly me: Me;
  readonly merchants: Merchants;
  readonly terminals: Terminals;
  readonly payments: Payments;
  readonly refunds: Refunds;
  readonly customers: Customers;
  readonly paymentMethods: PaymentMethods;
  readonly webhookEndpoints: WebhookEndpoints;
  readonly deliveries: Deliveries;
  readonly events: Events;
  readonly webhooks: Webhooks;
  readonly sandbox: { readonly terminals: SandboxTerminals };
  readonly testHelpers: { readonly merchants: TestHelperMerchants };

  constructor(apiKey: string, options: MonetizePayOptions = {}) {
    if (typeof apiKey !== 'string' || !KEY_PATTERN.test(apiKey)) {
      // The value is never repeated: it may be a secret pasted in the wrong place.
      throw new TypeError('apiKey must be a Monetize.Pay API key starting with zp_test_ or zp_live_.');
    }
    if (options === null || typeof options !== 'object') throw new TypeError('options must be an object.');
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    const maxRetryWaitMs = options.maxRetryWaitMs ?? DEFAULT_MAX_RETRY_WAIT_MS;
    checkTimeout(timeoutMs);
    checkRetries(maxRetries);
    if (!Number.isInteger(maxRetryWaitMs) || maxRetryWaitMs < 0 || maxRetryWaitMs > 60_000) {
      throw new TypeError('maxRetryWaitMs must be a whole number of milliseconds from 0 to 60000.');
    }
    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') throw new TypeError('No fetch is available: use Node 18 or later, or pass options.fetch.');

    this.livemode = apiKey.startsWith('zp_live_');
    const http = new HttpClient({
      apiKey,
      baseUrl: checkBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL),
      timeoutMs,
      maxRetries,
      maxRetryWaitMs,
      fetch: fetchImpl,
      sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      now: options.now ?? (() => Date.now()),
    });
    // The key lives only inside the transport: not enumerable here, never in an error.
    const live = this.livemode;
    this.me = new Me(http, live);
    this.merchants = new Merchants(http, live);
    this.terminals = new Terminals(http, live);
    this.payments = new Payments(http, live);
    this.refunds = new Refunds(http, live);
    this.customers = new Customers(http, live);
    this.paymentMethods = new PaymentMethods(http, live);
    this.webhookEndpoints = new WebhookEndpoints(http, live);
    this.deliveries = new Deliveries(http, live);
    this.events = new Events(http, live);
    this.webhooks = new Webhooks();
    this.sandbox = Object.freeze({ terminals: new SandboxTerminals(http, live) });
    this.testHelpers = Object.freeze({ merchants: new TestHelperMerchants(http, live) });
  }
}
