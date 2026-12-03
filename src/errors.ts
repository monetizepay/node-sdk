/**
 * Errors. Branch on `code`; messages are for people and may change.
 *
 * Every error the API answers has one envelope:
 *   { "error": { "type", "code", "message", "param", "request_id" } }
 * and maps to one subclass per `type`. Two classes are the SDK's own:
 * - OutcomeUnknownError: a write whose result is not known. It is never a decline.
 * - SignatureVerificationError: a webhook that did not verify.
 */

import type { MerchantActivityInFlight } from './types.js';

/** The error types the API documents (the errors guide, "Types"). */
export type ApiErrorType =
  | 'invalid_request'
  | 'authentication'
  | 'permission'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'payment_error'
  | 'upstream_error'
  | 'internal_error';

/** The raw `error` object of the API's envelope. */
export interface ApiErrorBody {
  type: string;
  code: string;
  message: string;
  param: string | null;
  request_id?: string | null;
  /** Present on `409 merchant_activity_in_flight`: ids of in-flight activity blocking disconnect. */
  in_flight?: MerchantActivityInFlight;
  [key: string]: unknown;
}

export interface MonetizePayErrorInit {
  message: string;
  type: string;
  code: string;
  param?: string | null;
  statusCode?: number | null;
  requestId?: string | null;
  retryAfter?: number | null;
  idempotencyKey?: string | null;
  headers?: Record<string, string>;
  raw?: ApiErrorBody | null;
  cause?: unknown;
  platformReference?: string | null;
  paymentMayExist?: boolean;
  idempotentReplayed?: boolean;
  /** False when the route can never answer a decline as an error (POST /v1/payments). */
  declinable?: boolean;
}

/** Base class of every error this library throws. */
export class MonetizePayError extends Error {
  /** The API's error type, or the SDK's own for errors that never reached the API. */
  readonly type: string;
  /** Stable code to branch on (the errors guide lists them). */
  readonly code: string;
  /** The field or header the error is about, when there is one. */
  readonly param: string | null;
  /** HTTP status, or null when no answer was read. */
  readonly statusCode: number | null;
  /** `Request-Id` of the answer (`req_...`). Quote it to support. */
  readonly requestId: string | null;
  /** Seconds from the `Retry-After` header, when the answer carried one. */
  readonly retryAfter: number | null;
  /** The Idempotency-Key the request was sent with, when it had one. */
  readonly idempotencyKey: string | null;
  /** True only on OutcomeUnknownError: the request may have been acted on. */
  readonly outcomeUnknown: boolean = false;
  /** Response headers (lowercase names), when an answer was read. */
  readonly headers: Readonly<Record<string, string>>;
  /** The API's `error` object as sent, when there was one. */
  readonly raw: ApiErrorBody | null;
  /** The `platform_reference` of a payment request, on every error from `payments.create`. */
  readonly platformReference: string | null;
  /**
   * True when a payment may already exist for this order although this answer does not say how
   * it ended: always on OutcomeUnknownError, and on `payments.create` for
   * `platform_reference_in_use`, `payment_resume_mismatch`, `idempotency_key_reused`, 408, and a
   * 409 with Retry-After. Read the payment by its reference (`payments.findByReference`) before
   * doing anything else, and never start a new payment for the same order on a guess.
   */
  readonly paymentMayExist: boolean;
  /**
   * True when this error is a stored answer replayed for the Idempotency-Key (header
   * `Idempotent-Replayed`). The service keeps refusals under their key for 24 hours: after fixing
   * the cause, send again with a new key (for a payment, the same `platform_reference`).
   */
  readonly idempotentReplayed: boolean;
  /** @internal */
  protected readonly declinable: boolean;

  constructor(init: MonetizePayErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = new.target.name;
    this.type = init.type;
    this.code = init.code;
    this.param = init.param ?? null;
    this.statusCode = init.statusCode ?? null;
    this.requestId = init.requestId ?? null;
    this.retryAfter = init.retryAfter ?? null;
    this.idempotencyKey = init.idempotencyKey ?? null;
    this.headers = Object.freeze({ ...(init.headers ?? {}) });
    this.raw = init.raw ?? null;
    this.platformReference = init.platformReference ?? null;
    this.paymentMayExist = init.paymentMayExist ?? false;
    this.idempotentReplayed = init.idempotentReplayed ?? false;
    this.declinable = init.declinable ?? true;
  }
}

/** 400, 405, 413, 422: malformed or missing input. Also refusals the SDK makes before sending. */
export class InvalidRequestError extends MonetizePayError {}
/** 401: missing, malformed or invalid API key. */
export class AuthenticationError extends MonetizePayError {}
/** 403: the key is valid but not allowed to do this. */
export class PermissionError extends MonetizePayError {}
/** 404: no such resource for this platform. */
export class NotFoundError extends MonetizePayError {}
/** 409: a state conflict. */
export class ConflictError extends MonetizePayError {}
/** 429: slow down; `retryAfter` says how long. */
export class RateLimitError extends MonetizePayError {}

/**
 * Codes that are a proven decline (the API conventions guide, "Stripe SDK callers": the only
 * codes ever answered as a card error). Every other 402, such as `terminal_offline`, is not.
 */
export const DECLINE_ERROR_CODES: ReadonlySet<string> = new Set([
  'card_declined',
  'processor_rejected',
  'card_not_saved',
  'nonce_invalid',
]);

/** 402: the request was refused with a payment error. `declined` says whether it is a decline. */
export class PaymentError extends MonetizePayError {
  /**
   * True only for a proven decline (DECLINE_ERROR_CODES), and never on `payments.create`, where a
   * decline is a `201` payment with `state: failed`. `terminal_offline` is not a decline.
   */
  get declined(): boolean {
    return this.declinable && DECLINE_ERROR_CODES.has(this.code);
  }
}
/** 502 or 503 from the payments network or a merchant's processor connection. */
export class UpstreamError extends MonetizePayError {}
/** 500 or 503 internal: retry with the same Idempotency-Key, quote `requestId`. */
export class InternalError extends MonetizePayError {}
/** No answer could be read for a request that changes nothing (a read). */
export class ConnectionError extends MonetizePayError {}

/**
 * The request may or may not have been acted on: a timeout, a lost connection, an answer that
 * could not be read, `502 processor_unavailable`, a 5xx on a write, or a money write still in
 * flight once the retries were used up.
 *
 * It is NOT a decline. Do not ask for another card and do not start a new payment for the same
 * order. Send the same request again with the same `idempotencyKey` (and the same body, nonce
 * included), or read the payment by its `platformReference`. The error never holds the request
 * body, so a nonce in it is never kept or logged here.
 */
export class OutcomeUnknownError extends MonetizePayError {
  override readonly outcomeUnknown = true;
  override readonly paymentMayExist = true;
}

/** A webhook whose signature, timestamp or body did not verify. Answer it with 401. */
export class SignatureVerificationError extends MonetizePayError {
  constructor(message: string, code = 'signature_invalid') {
    super({ message, type: 'signature_verification', code });
  }
}

const CLASS_BY_TYPE: Record<string, new (init: MonetizePayErrorInit) => MonetizePayError> = {
  invalid_request: InvalidRequestError,
  authentication: AuthenticationError,
  permission: PermissionError,
  not_found: NotFoundError,
  conflict: ConflictError,
  rate_limited: RateLimitError,
  payment_error: PaymentError,
  upstream_error: UpstreamError,
  internal_error: InternalError,
};

/** @internal The class for an API error type; an unknown type falls back on the HTTP status. */
export function errorClassFor(type: string, status: number): new (init: MonetizePayErrorInit) => MonetizePayError {
  const byType = CLASS_BY_TYPE[type];
  if (byType) return byType;
  if (status === 401) return AuthenticationError;
  if (status === 403) return PermissionError;
  if (status === 404) return NotFoundError;
  if (status === 409) return ConflictError;
  if (status === 429) return RateLimitError;
  if (status === 402) return PaymentError;
  if (status === 502 || status === 503) return UpstreamError;
  if (status >= 500) return InternalError;
  return InvalidRequestError;
}
