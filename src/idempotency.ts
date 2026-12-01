/**
 * Default Idempotency-Keys for money writes, derived from what the write is about, the way the
 * service's own MCP tools derive theirs. A process that crashes and sends the same order again
 * gets the first answer replayed (or resumes the same pending payment) instead of a second
 * charge, with nothing to store.
 *
 * - A payment: its merchant and `platform_reference`. A new card for the same order is a new
 *   payment and needs a new `platform_reference` (the keyed guide's retry table), which gives it
 *   a new key by itself.
 * - A refund: the payment and the amount (or "remaining"). A second, equal partial refund of the
 *   same payment needs an explicit `idempotencyKey`.
 * - A void or a cancel: the payment.
 * - A saved card: a SHA-256 of the merchant, customer and nonce. The nonce is never in the key.
 *
 * The service keeps an answer for 24 hours. Expiry is not permission to repeat an uncertain
 * money action: read the payment or refund first.
 */
import { createHash } from 'node:crypto';

const KEY_PATTERN = /^[\x21-\x7e]{1,255}$/;

function sha256(parts: string[]): string {
  return createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex');
}

/** A readable key when it fits the header rules, else a hash of the same parts. */
function readable(kind: string, parts: string[]): string {
  const key = `sdk:${kind}:${parts.join(':')}`;
  return KEY_PATTERN.test(key) ? key : `sdk:${kind}:h:${sha256(parts)}`;
}

export function paymentKey(merchant: string | null | undefined, platformReference: string): string {
  return readable('payment', [merchant || '_', platformReference]);
}

export function refundKey(paymentId: string, amountCents: number | undefined): string {
  return readable('refund', [paymentId, amountCents === undefined ? 'remaining' : String(amountCents)]);
}

export function voidKey(paymentId: string): string {
  return readable('void', [paymentId]);
}

export function cancelKey(paymentId: string): string {
  return readable('cancel', [paymentId]);
}

export function paymentMethodKey(merchant: string | null | undefined, customer: string, nonce: string): string {
  return `sdk:payment_method:${sha256([merchant || '_', customer, nonce])}`;
}
