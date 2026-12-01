/**
 * The transport: one place that sends requests, keeps the Idempotency-Key, retries, and decides
 * what an answer means.
 *
 * Rules built in (never weaken them):
 * - A write that needs an Idempotency-Key always has one, and every retry of it reuses that key
 *   and the same body bytes. A new key is never made for a retry.
 * - Retries follow the guides' retry tables only: no answer, 502 processor_unavailable,
 *   500 internal_error (once), 503 temporarily_unavailable, 409 idempotency_in_progress,
 *   409 payment_in_progress, 409 subscription_changed, and 429; each waits at least its Retry-After. Nothing else is
 *   retried, and a write without a key (webhook test, ping, simulate...) is never retried.
 * - An answer that does not decide a write throws OutcomeUnknownError, never a decline.
 * - Every body and query is run through the card-number guard before it is sent.
 */
import { randomUUID } from 'node:crypto';
import { guardPayload } from './card-guard.js';
import {
  ConnectionError,
  InvalidRequestError,
  MonetizePayError,
  OutcomeUnknownError,
  errorClassFor,
  type ApiErrorBody,
  type MonetizePayErrorInit,
} from './errors.js';
import { VERSION } from './version.js';

export const DEFAULT_BASE_URL = 'https://api.monetize.pay';
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_RETRIES = 2;
export const MAX_RETRIES_LIMIT = 3;
export const DEFAULT_MAX_RETRY_WAIT_MS = 10_000;
/** Every retry of one request stays inside 15 minutes (charge-a-saved-card, retry rule 1). */
export const RETRY_WINDOW_MS = 15 * 60_000;
/** Spacing before retry 1, 2 and 3 when the answer names no Retry-After. */
export const BACKOFF_MS: readonly number[] = [1_000, 4_000, 8_000];
/** Answers larger than this are refused unread (the largest documented answer is 8 MiB). */
export const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_RETRY_AFTER_S = 86_400;

/** How a route uses the Idempotency-Key. */
export type KeyUse =
  /** A read: no key, safe to retry. */
  | 'read'
  /** A write that takes a key: always sent one, retried with it. */
  | 'keyed'
  /** A write without a key: never retried. */
  | 'unkeyed';

/** Options every call takes. */
export interface RequestOptions {
  /**
   * The Idempotency-Key for a write that takes one. Keep it with the order and send the same
   * key with the same body to retry. Left out, the SDK makes one (see the README).
   */
  idempotencyKey?: string;
  /**
   * The merchant (`mch_...`) a request acts on, sent as the `MonetizePay-Account` header (and,
   * with the same value, the older `ZeroPoint-Account` name, until every server accepts the new one).
   */
  account?: string;
  /** Per-call timeout for each attempt, in milliseconds. */
  timeoutMs?: number;
  /** Per-call retries, 0 to 3. */
  maxRetries?: number;
  /**
   * Aborts the call. Aborted before the first send, nothing was sent. Aborted later, a write
   * throws OutcomeUnknownError: it may have been sent.
   */
  signal?: AbortSignal;
}

export interface HttpConfig {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  maxRetryWaitMs: number;
  fetch: typeof fetch;
  /** Resolves after `ms`; may end early (and must clear its timer) when `signal` aborts. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  now: () => number;
}

export interface Call {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  query?: Record<string, unknown>;
  body?: unknown;
  keyUse: KeyUse;
  /** The key to use when the caller gives none (a derived key); else a random one is made. */
  defaultKey?: string;
  /** The `object` value(s) a 2xx answer must carry. */
  expect?: readonly string[];
  /** POST /v1/payments: its errors carry the reference and may mean a payment exists. */
  paymentCreate?: { platformReference: string };
  /**
   * Codes that leave this route's own charge unknown, beyond the shared sets (for example
   * 409 checkout_outcome_unknown on the checkout confirm helper, where it is the answer for
   * this request's unresolved charge; on checkout create and expire it is an ordinary conflict).
   */
  unknownCodes?: readonly string[];
  /**
   * A POST the API documents as writing nothing (previews): a failure is a ConnectionError or
   * the API error, never OutcomeUnknownError. It is still never retried (it takes no key).
   */
  readOnly?: boolean;
  options?: RequestOptions;
}

export interface LastResponse {
  requestId: string | null;
  statusCode: number;
  idempotencyKey: string | null;
  /** True when the answer is a stored one for this key: historical, re-read for the current state. */
  idempotentReplayed: boolean;
}

export interface Answer<T> {
  data: T;
  lastResponse: LastResponse;
}

/** Retried after the wait, on reads and keyed writes. */
const RETRY_CODES = new Set([
  'processor_unavailable',
  'internal_error',
  'temporarily_unavailable',
  'idempotency_in_progress',
  'payment_in_progress',
  // POST /v1/subscriptions/{id}: "the subscription changed while the request ran; retry the
  // same request" (Retry-After 1).
  'subscription_changed',
]);

/**
 * Codes that leave a write's outcome unknown: the request may have been acted on, or a charge
 * for it is still in flight. They become OutcomeUnknownError on a write.
 */
const UNKNOWN_CODES = new Set([
  'processor_unavailable',
  'internal_error',
  'idempotency_in_progress',
  'payment_in_progress',
  'payment_resume_method_unusable',
]);

/**
 * Billing codes that leave a keyed write's charge unknown (subscription create, plan change,
 * invoice pay, checkout confirm): the same key resumes it. On a write without a key (invoice
 * void) they only mean "not now", so they are not counted there.
 */
const KEYED_UNKNOWN_CODES = new Set([
  'invoice_reconciling',
  'invoice_payment_in_progress',
]);

/** 5xx codes that decide the request: nothing was sent or changed. */
const DEFINITE_5XX = new Set([
  'temporarily_unavailable',
  'sandbox_processor_unconfigured',
  'processor_not_connected',
  'connect_unavailable',
  // Test clock advance while billing is paused: refused before the clock is touched.
  'billing_paused',
]);

/**
 * Answers to POST /v1/payments that say a payment may already exist under the reference or key,
 * without saying how it ended (accept-a-keyed-payment: "A non-2xx answer does not prove nothing
 * was charged: when a payment already exists under this platform_reference, read it before
 * doing anything else").
 */
const PAYMENT_MAY_EXIST_CODES = new Set([
  'platform_reference_in_use',
  'payment_resume_mismatch',
  'idempotency_key_reused',
]);

const KEY_PATTERN = /^[\x21-\x7e]{1,255}$/;
const ACCOUNT_PATTERN = /^mch_[A-Za-z0-9_]{1,36}$/;

/** @internal */
export function randomKey(): string {
  return `sdk_${randomUUID()}`;
}

function retryAfterSeconds(header: string | null): number | null {
  const value = header?.trim();
  return value && /^\d{1,9}$/.test(value) ? Math.min(Number(value), MAX_RETRY_AFTER_S) : null;
}

function headerRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, name) => {
    out[name.toLowerCase()] = value;
  });
  return out;
}

function invalid(message: string, param: string | null, code = 'parameter_invalid'): InvalidRequestError {
  return new InvalidRequestError({ message, type: 'invalid_request', code, param });
}

function encodeQuery(query: Record<string, unknown> | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    const values = Array.isArray(value) ? value : [value];
    for (const v of values) {
      if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
        throw invalid(`${name} must be a string, number or boolean.`, name);
      }
      params.append(name, String(v));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

class ResponseUnreadable extends Error {}

async function readBody(response: Response): Promise<unknown> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await Promise.resolve((response.body as ReadableStream | null)?.cancel?.()).catch(() => {});
    throw new ResponseUnreadable('response too large');
  }
  let bytes: Uint8Array;
  const body = response.body as ReadableStream<Uint8Array> | null;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_RESPONSE_BYTES) {
          await Promise.resolve(reader.cancel()).catch(() => {});
          throw new ResponseUnreadable('response too large');
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof ResponseUnreadable) throw error;
      throw new ResponseUnreadable('connection lost while reading the response');
    }
    bytes = Buffer.concat(chunks);
  } else {
    // A fetch whose body is not a web stream (node-fetch style): read it whole, then bound it.
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      throw new ResponseUnreadable('connection lost while reading the response');
    }
    if (bytes.byteLength > MAX_RESPONSE_BYTES) throw new ResponseUnreadable('response too large');
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new ResponseUnreadable('response is not JSON');
  }
}

function isErrorBody(value: unknown): value is { error: ApiErrorBody } {
  const error = (value as { error?: unknown } | null)?.error as Record<string, unknown> | undefined;
  return Boolean(error && typeof error === 'object' && typeof error.code === 'string' && typeof error.type === 'string');
}

/** One attempt's result. */
type NoAnswerReason = 'timeout' | 'connection_error' | 'response_unreadable' | 'aborted';
type Attempt =
  | { kind: 'ok'; status: number; data: unknown; headers: Headers }
  | { kind: 'api_error'; error: MonetizePayError }
  | { kind: 'no_answer'; reason: NoAnswerReason; status: number | null; requestId: string | null; retryAfter: number | null; cause: unknown };

class AbortedWhileWaiting extends Error {}

export class HttpClient {
  // Private: logging a client must never print the API key.
  readonly #config: HttpConfig;

  constructor(config: HttpConfig) {
    this.#config = config;
  }

  async request<T>(call: Call): Promise<Answer<T>> {
    const options = call.options ?? {};
    const maxRetries = options.maxRetries ?? this.#config.maxRetries;
    const timeoutMs = options.timeoutMs ?? this.#config.timeoutMs;
    checkRetries(maxRetries);
    checkTimeout(timeoutMs);
    const signal = options.signal;
    if (signal !== undefined && !(signal instanceof AbortSignal)) {
      throw new TypeError('signal must be an AbortSignal.');
    }

    let key: string | null = null;
    if (call.keyUse === 'keyed') {
      key = options.idempotencyKey ?? call.defaultKey ?? randomKey();
      // (A null idempotencyKey is treated as absent.)
      if (!KEY_PATTERN.test(key)) {
        throw invalid('idempotencyKey must be 1 to 255 visible ASCII characters.', 'Idempotency-Key');
      }
    } else if (options.idempotencyKey !== undefined) {
      throw invalid('This call takes no Idempotency-Key.', 'Idempotency-Key', 'parameter_unavailable');
    }
    if (options.account !== undefined && !ACCOUNT_PATTERN.test(options.account)) {
      throw invalid('account must be a merchant id (mch_...).', 'MonetizePay-Account');
    }

    const url = `${this.#config.baseUrl}${call.path}${encodeQuery(call.query)}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#config.apiKey}`,
      Accept: 'application/json',
      'User-Agent': `monetizepay-node/${VERSION} node/${process.version}`,
    };
    // Serialized once: every retry sends exactly these bytes.
    let body: string | undefined;
    if (call.body !== undefined) {
      body = JSON.stringify(call.body);
      headers['Content-Type'] = 'application/json';
    }
    // Card data never leaves this process: every value of what is actually sent (the serialized
    // body, so toJSON and boxed values are seen as sent, and the query) is checked.
    guardPayload(body === undefined ? undefined : JSON.parse(body));
    guardPayload(call.query);
    if (key) headers['Idempotency-Key'] = key;
    if (options.account) {
      // Both names, same value: a server that predates MonetizePay-Account still reads the old one.
      headers['MonetizePay-Account'] = options.account;
      headers['ZeroPoint-Account'] = options.account;
    }

    if (signal?.aborted) {
      throw new MonetizePayError({
        message: 'The request was aborted before it was sent. Nothing was sent.',
        type: 'aborted',
        code: 'aborted_before_send',
        idempotencyKey: key,
        cause: signal.reason,
      });
    }

    const isWrite = call.method !== 'GET' && !call.readOnly;
    const canRetry = call.keyUse !== 'unkeyed';
    const started = this.#config.now();
    let attempt = 0;
    let internalErrors = 0;
    for (;;) {
      const result = await this.#send(call.method, url, headers, body, timeoutMs, signal, key, call);
      if (result.kind === 'ok') {
        const lastResponse: LastResponse = {
          requestId: result.headers.get('request-id'),
          statusCode: result.status,
          idempotencyKey: key,
          idempotentReplayed: result.headers.get('idempotent-replayed') === 'true',
        };
        this.#checkShape(result.data, call, isWrite, lastResponse);
        return { data: result.data as T, lastResponse };
      }

      let retryable = false;
      let retryAfterMs = 0;
      if (canRetry && attempt < maxRetries) {
        if (result.kind === 'api_error') {
          const code = result.error.code;
          retryable = result.error.statusCode === 429 || RETRY_CODES.has(code);
          // errors guide: internal_error, "Retry once".
          if (code === 'internal_error' && internalErrors >= 1) retryable = false;
          retryAfterMs = (result.error.retryAfter ?? 0) * 1000;
        } else {
          // No answer, a 5xx without our envelope (a proxy), or a 2xx that could not be read.
          retryable = result.reason !== 'aborted' &&
            (result.status === null || result.status >= 500 || (result.status >= 200 && result.status < 300));
          retryAfterMs = (result.retryAfter ?? 0) * 1000;
        }
      }
      const wait = Math.max(BACKOFF_MS[attempt] ?? BACKOFF_MS[BACKOFF_MS.length - 1]!, retryAfterMs);
      const inWindow = this.#config.now() - started + wait <= RETRY_WINDOW_MS;
      if (!(retryable && wait <= this.#config.maxRetryWaitMs && inWindow)) {
        throw this.#final(result, isWrite, key, call);
      }
      if (result.kind === 'api_error' && result.error.code === 'internal_error') internalErrors++;
      attempt++;
      try {
        await this.#wait(wait, signal);
      } catch (error) {
        if (!(error instanceof AbortedWhileWaiting)) throw error;
        throw this.#final({ kind: 'no_answer', reason: 'aborted', status: null, requestId: null, retryAfter: null, cause: signal?.reason }, isWrite, key, call);
      }
    }
  }

  /** The retry wait, cut short by the caller's signal. */
  async #wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
    if (!signal) return this.#config.sleep(ms);
    if (signal.aborted) throw new AbortedWhileWaiting();
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new AbortedWhileWaiting());
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      await Promise.race([this.#config.sleep(ms, signal), aborted]);
    } finally {
      signal.removeEventListener('abort', onAbort!);
    }
    // A sleep that ended early on the abort counts as aborted, whichever promise settled first.
    if (signal.aborted) throw new AbortedWhileWaiting();
  }

  #checkShape(data: unknown, call: Call, isWrite: boolean, lastResponse: LastResponse): void {
    const object = data !== null && typeof data === 'object' && !Array.isArray(data)
      ? (data as { object?: unknown }).object : undefined;
    const fits = data !== null && typeof data === 'object' && !Array.isArray(data) &&
      (!call.expect || (typeof object === 'string' && call.expect.includes(object)));
    if (fits) return;
    const init: MonetizePayErrorInit = {
      message: `The answer is not what this call returns${call.expect ? ` (${call.expect.join(' or ')})` : ''}.`,
      type: 'response_invalid',
      code: 'response_invalid',
      statusCode: lastResponse.statusCode,
      requestId: lastResponse.requestId,
      idempotencyKey: lastResponse.idempotencyKey,
      platformReference: call.paymentCreate?.platformReference ?? null,
    };
    // A write answered with something unexpected may still have been acted on.
    throw isWrite ? new OutcomeUnknownError(init) : new MonetizePayError(init);
  }

  async #send(method: string, url: string, headers: Record<string, string>, body: string | undefined,
    timeoutMs: number, signal: AbortSignal | undefined, key: string | null, call: Call): Promise<Attempt> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    let response: Response;
    try {
      try {
        const init: RequestInit = { method, headers, redirect: 'error', signal: controller.signal };
        if (body !== undefined) init.body = body;
        response = await this.#config.fetch(url, init);
      } catch (cause) {
        const reason = timedOut ? 'timeout' : signal?.aborted ? 'aborted' : 'connection_error';
        return { kind: 'no_answer', reason, status: null, requestId: null, retryAfter: null, cause };
      }
      const requestId = response.headers.get('request-id');
      const retryAfter = retryAfterSeconds(response.headers.get('retry-after'));
      let data: unknown;
      try {
        data = await readBody(response);
      } catch (cause) {
        const reason = timedOut ? 'timeout' : signal?.aborted ? 'aborted' : 'response_unreadable';
        return { kind: 'no_answer', reason, status: response.status, requestId, retryAfter, cause };
      }
      if (response.status >= 200 && response.status < 300) {
        return { kind: 'ok', status: response.status, data, headers: response.headers };
      }
      if (!isErrorBody(data)) {
        return { kind: 'no_answer', reason: 'response_unreadable', status: response.status, requestId, retryAfter, cause: undefined };
      }
      const raw = data.error;
      const Cls = errorClassFor(raw.type, response.status);
      const create = call.paymentCreate;
      const status = response.status;
      return {
        kind: 'api_error',
        error: new Cls({
          message: typeof raw.message === 'string' ? raw.message : raw.code,
          type: raw.type,
          code: raw.code,
          param: typeof raw.param === 'string' ? raw.param : null,
          statusCode: status,
          requestId: requestId ?? (typeof raw.request_id === 'string' ? raw.request_id : null),
          retryAfter,
          idempotencyKey: key,
          headers: headerRecord(response.headers),
          raw,
          idempotentReplayed: response.headers.get('idempotent-replayed') === 'true',
          platformReference: create?.platformReference ?? null,
          paymentMayExist: Boolean(create) && (PAYMENT_MAY_EXIST_CODES.has(raw.code) || status === 408 ||
            (status === 409 && retryAfter !== null)),
          declinable: !create,
        }),
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  #final(result: Exclude<Attempt, { kind: 'ok' }>, isWrite: boolean, key: string | null, call: Call): MonetizePayError {
    const platformReference = call.paymentCreate?.platformReference ?? null;
    if (result.kind === 'api_error') {
      const error = result.error;
      const status = error.statusCode ?? 0;
      const unknown = isWrite && (UNKNOWN_CODES.has(error.code) || status === 408 ||
        (call.keyUse === 'keyed' && KEYED_UNKNOWN_CODES.has(error.code)) ||
        Boolean(call.unknownCodes?.includes(error.code)) ||
        (status >= 500 && !DEFINITE_5XX.has(error.code)));
      if (!unknown) return error;
      return new OutcomeUnknownError({
        message: `The outcome of this request is unknown (${error.code}): it may have been acted on. ` +
          'It is not a decline. Send the same request again with the same idempotency key, or read the object.',
        type: error.type,
        code: error.code,
        param: error.param,
        statusCode: error.statusCode,
        requestId: error.requestId,
        retryAfter: error.retryAfter,
        idempotencyKey: key,
        headers: error.headers,
        raw: error.raw,
        idempotentReplayed: error.idempotentReplayed,
        platformReference,
        declinable: false,
        cause: error,
      });
    }
    const what = {
      timeout: 'The request timed out',
      connection_error: 'The connection failed',
      response_unreadable: 'The answer could not be read',
      aborted: 'The request was aborted',
    }[result.reason];
    if (!isWrite) {
      return new ConnectionError({
        message: `${what}.`,
        type: 'connection_error',
        code: result.reason,
        statusCode: result.status,
        requestId: result.requestId,
        retryAfter: result.retryAfter,
        cause: result.cause,
      });
    }
    return new OutcomeUnknownError({
      message: `${what}, so the outcome of this request is unknown: it may have been acted on. ` +
        'It is not a decline. Send the same request again with the same idempotency key, or read the object.',
      type: 'outcome_unknown',
      code: result.reason,
      statusCode: result.status,
      requestId: result.requestId,
      retryAfter: result.retryAfter,
      idempotencyKey: key,
      platformReference,
      declinable: false,
      cause: result.cause,
    });
  }
}

/** @internal */
export function checkRetries(value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_RETRIES_LIMIT) {
    throw new TypeError(`maxRetries must be a whole number from 0 to ${MAX_RETRIES_LIMIT}.`);
  }
}

/** @internal */
export function checkTimeout(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > 600_000) {
    throw new TypeError('timeoutMs must be a whole number of milliseconds from 1 to 600000.');
  }
}
