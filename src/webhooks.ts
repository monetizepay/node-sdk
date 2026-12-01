/**
 * Webhook signature verification. A port of the reviewed receiver's verify.mjs.
 *
 * The signed payload is `"{t}.{raw_body}"`, the digest is HMAC-SHA256 hex with the endpoint's
 * `whsec_` secret, and `t` must be within 5 minutes of now (the webhooks guide, section 3).
 * During a secret rotation a delivery carries two `v1=` values; pass both secrets.
 *
 * Server side only. Verify the raw request bytes, never a re-serialized object.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { SignatureVerificationError } from './errors.js';
import type { Event } from './types.js';

/** The largest body the API sends (1 MiB). */
export const MAX_WEBHOOK_BODY_BYTES = 1_048_576;
const MAX_HEADER_BYTES = 1024;
/** The documented tolerance: 5 minutes. A smaller one may be set, never a larger one. */
export const DEFAULT_TOLERANCE_SECONDS = 300;

export interface VerifyOptions {
  /** Seconds the timestamp may differ from now, 1 to 300. Default 300. */
  toleranceSec?: number;
  /** Clock in unix seconds, for tests. */
  now?: () => number;
}

export type RawBody = Buffer | Uint8Array | string;

function checkSecrets(secrets: string | readonly string[]): Buffer[] {
  const list = typeof secrets === 'string' ? [secrets] : secrets;
  if (!Array.isArray(list) || list.length < 1 || list.length > 2 ||
      list.some((s) => typeof s !== 'string' || Buffer.byteLength(s) < 16 ||
        Buffer.byteLength(s) > 512 || /\s/.test(s))) {
    // A configuration error, not an untrusted input: thrown as TypeError, never as a 401.
    throw new TypeError('Provide one or two webhook signing secrets (whsec_...).');
  }
  return list.map((s) => Buffer.from(s, 'utf8'));
}

function checkOptions(options: VerifyOptions): { tolerance: number; now: () => number } {
  const tolerance = options.toleranceSec ?? DEFAULT_TOLERANCE_SECONDS;
  if (!Number.isInteger(tolerance) || tolerance < 1 || tolerance > DEFAULT_TOLERANCE_SECONDS) {
    throw new TypeError('toleranceSec must be a whole number of seconds from 1 to 300.');
  }
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  if (typeof now !== 'function') throw new TypeError('now must be a function.');
  return { tolerance, now };
}

function toBuffer(body: unknown): Buffer | null {
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  return null;
}

/** Why a signature did not verify. */
type Failure = 'header_invalid' | 'body_invalid' | 'timestamp_outside_tolerance' | 'signature_mismatch';

function check(header: unknown, body: unknown, keys: Buffer[], tolerance: number, now: () => number): Failure | null {
  if (typeof header !== 'string' || !header || Buffer.byteLength(header) > MAX_HEADER_BYTES ||
      /[\r\n]/.test(header)) return 'header_invalid';
  const raw = toBuffer(body);
  if (!raw || raw.length > MAX_WEBHOOK_BODY_BYTES) return 'body_invalid';
  const parts = header.split(',');
  if (parts.length < 2 || parts.length > 5) return 'header_invalid';
  let timestamp: string | undefined;
  const digests: Buffer[] = [];
  for (const part of parts) {
    const match = /^(t|v1)=([^=]+)$/.exec(part.trim());
    if (!match) return 'header_invalid';
    if (match[1] === 't') {
      if (timestamp !== undefined || !/^(0|[1-9][0-9]{0,15})$/.test(match[2]!)) return 'header_invalid';
      timestamp = match[2];
    } else {
      if (!/^[a-fA-F0-9]{64}$/.test(match[2]!)) return 'header_invalid';
      digests.push(Buffer.from(match[2]!, 'hex'));
    }
  }
  if (timestamp === undefined || !digests.length) return 'header_invalid';
  const current = now();
  const ts = Number(timestamp);
  if (!Number.isSafeInteger(ts) || !Number.isSafeInteger(current) || current < 0 ||
      Math.abs(current - ts) > tolerance) return 'timestamp_outside_tolerance';
  let matched = false;
  // Every digest is compared against every key, in constant time, with no early exit.
  for (const key of keys) {
    const expected = createHmac('sha256', key).update(`${timestamp}.`, 'utf8').update(raw).digest();
    for (const digest of digests) matched = timingSafeEqual(expected, digest) || matched;
  }
  return matched ? null : 'signature_mismatch';
}

/**
 * True when `signatureHeader` (the `MonetizePay-Signature` header; deliveries
 * also carry the same value as `ZeroPoint-Signature`) signs `rawBody` with one of the
 * secrets, within the tolerance. Untrusted input never throws; a bad configuration does.
 */
export function verifyWebhookSignature(
  signatureHeader: string | null | undefined,
  rawBody: RawBody,
  secrets: string | readonly string[],
  options: VerifyOptions = {},
): boolean {
  const keys = checkSecrets(secrets);
  const { tolerance, now } = checkOptions(options);
  return check(signatureHeader, rawBody, keys, tolerance, now) === null;
}

/**
 * Verify a delivery and return its event. Throws SignatureVerificationError when it does not
 * verify: answer that with 401. Answer 2xx to an event id you already handled, and do nothing
 * else (store `event.id` under a unique constraint in the same transaction as the work).
 */
export function constructEvent(
  rawBody: RawBody,
  signatureHeader: string | null | undefined,
  secrets: string | readonly string[],
  options: VerifyOptions = {},
): Event {
  const keys = checkSecrets(secrets);
  const { tolerance, now } = checkOptions(options);
  const failure = check(signatureHeader, rawBody, keys, tolerance, now);
  if (failure === 'header_invalid') throw new SignatureVerificationError('The MonetizePay-Signature header is missing or malformed.', failure);
  if (failure === 'body_invalid') throw new SignatureVerificationError('The body must be the raw request bytes, at most 1 MiB.', failure);
  if (failure === 'timestamp_outside_tolerance') throw new SignatureVerificationError('The signature timestamp is outside the tolerance.', failure);
  if (failure) throw new SignatureVerificationError('No signature matches the body.', failure);
  let event: unknown;
  try {
    event = JSON.parse(toBuffer(rawBody)!.toString('utf8'));
  } catch {
    throw new SignatureVerificationError('The signed body is not JSON.', 'payload_invalid');
  }
  if (event === null || typeof event !== 'object' || (event as { object?: unknown }).object !== 'event' ||
      typeof (event as { id?: unknown }).id !== 'string' || typeof (event as { type?: unknown }).type !== 'string') {
    throw new SignatureVerificationError('The signed body is not an event.', 'payload_invalid');
  }
  return event as Event;
}

/**
 * True for a sample event (`data.sample`), sent by the test route. A sample proves parsing
 * only: never act on it.
 */
export function isSampleEvent(event: Pick<Event, 'data'> | null | undefined): boolean {
  return Boolean(event && event.data && (event.data as { sample?: unknown }).sample === true);
}
