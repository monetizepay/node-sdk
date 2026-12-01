/**
 * Default Idempotency-Keys for the money writes that can happen only once, derived from the
 * payment, so the same request sent again (even from a restarted process) is the same request:
 *
 * - A full refund (no amount): the payment. Its balance can be refunded in full only once.
 * - A void or a cancel: the payment.
 * - A saved card: a SHA-256 of the merchant, customer and nonce. The nonce is never in the key.
 *
 * Everything else gets a random key per call (reused for that call's retries), and a partial
 * refund needs the caller's own key: the SDK cannot tell a retry from a second, equal refund.
 * A payment is kept from being charged twice by its `platform_reference`, not by its key.
 *
 * The service keeps an answer, refusals included, under its key for 24 hours. Expiry is not
 * permission to repeat an uncertain money action: read the payment or refund first.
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

export function fullRefundKey(paymentId: string): string {
  return readable('refund', [paymentId, 'remaining']);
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
