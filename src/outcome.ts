/**
 * Reading a payment as paid, declined or unknown (accept-a-keyed-payment, "Read the answer as
 * paid, declined or unknown"; handle-every-payment-state).
 *
 * Unknown is not a decline: the card may have been charged. Anything this function does not
 * recognize is `unknown`, never `declined`.
 */
import type { Payment } from './types.js';

export type PaymentOutcome =
  /** Paid, nothing refunded. Mark the order paid. */
  | 'paid'
  /**
   * It succeeded, but some or all of it has been refunded or voided since. Check
   * `amount_refunded_cents` against the order before you act on it.
   */
  | 'paid_refunded'
  /** Decided, and nothing is left charged. Another card is a new payment (new nonce, key and reference). */
  | 'declined'
  /**
   * A partial approval whose void is not confirmed (`partial_approval.reversed: false`). Treat it
   * as a decline, but do not charge the same card for this order again until
   * `payment.reversed_late` arrives or the payment reads `reversed: true`.
   */
  | 'declined_hold_standing'
  /** The Processor's duplicate screen. Not a card decline, no money moved. Do not ask for another card. */
  | 'duplicate'
  /** Still running (`pending` or `processing`). Wait for the webhook or read the payment again. */
  | 'pending'
  /** Canceled before a sale. A late tap is voided and announced by `payment.reversed_late`. */
  | 'canceled'
  /** Nothing happened before `expires`. Review any attention event before another attempt. */
  | 'expired'
  /**
   * Unknown: `processor_unverified`, `amount_mismatch`, a terminal failure that is not proof, or
   * a code this library does not know. Take no other payment for this order and do not tell the
   * customer it was declined. Send the payment id and request id to your Monetize.Pay contact.
   */
  | 'unknown';

/** Failure codes that decide a sale with nothing charged. */
export const DECIDED_FAILURE_CODES: ReadonlySet<string> = new Set([
  'card_declined',
  'nonce_invalid',
  'processor_rejected',
  'card_not_saved',
]);

/**
 * Read a payment. Pass the payment as the API returned it: a succeeded payment reads `paid` only
 * when `amount_refunded_cents` is 0. A replayed answer (`lastResponse.idempotentReplayed`) is
 * historical: re-read the payment for its current state.
 */
export function readPaymentOutcome(
  payment: Pick<Payment, 'state' | 'failure_code' | 'partial_approval' | 'amount_refunded_cents'>,
): PaymentOutcome {
  switch (payment.state) {
    case 'succeeded': {
      const refunded = payment.amount_refunded_cents;
      if (refunded === 0) return 'paid';
      // Refunded, or a balance this library cannot read: never plainly paid.
      return typeof refunded === 'number' && refunded > 0 ? 'paid_refunded' : 'unknown';
    }
    case 'pending':
    case 'processing':
      return 'pending';
    case 'canceled':
      return 'canceled';
    case 'expired':
      return 'expired';
    case 'failed': {
      const code = payment.failure_code;
      if (typeof code === 'string' && DECIDED_FAILURE_CODES.has(code)) return 'declined';
      if (code === 'duplicate_transaction') return 'duplicate';
      if (code === 'partial_approval') {
        return payment.partial_approval?.reversed === true ? 'declined' : 'declined_hold_standing';
      }
      return 'unknown';
    }
    default:
      return 'unknown';
  }
}
