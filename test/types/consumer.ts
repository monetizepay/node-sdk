// Compiled (never run) by `npm run typecheck`: the published types as a user sees them.
import MonetizePayDefault, {
  MonetizePay, OutcomeUnknownError, PaymentError, readPaymentOutcome, constructEvent,
  type Payment, type PaymentOutcome, type Event, type WithResponse, type RequestOptions,
} from '@monetizepay/node';

const mp: MonetizePay = new MonetizePayDefault('zp_test_x');
const options: RequestOptions = { idempotencyKey: 'k', account: 'mch_1', maxRetries: 0 };

async function main(nonce: string): Promise<void> {
  const payment: WithResponse<Payment> = await mp.payments.create({
    merchant_id: 'mch_1', amount_cents: 100, currency: 'usd', platform_reference: 'ord_1', method: 'keyed', nonce,
  }, options);
  const outcome: PaymentOutcome = readPaymentOutcome(payment);
  const replayed: boolean = payment.lastResponse.idempotentReplayed;
  // @ts-expect-error a keyed payment needs a nonce
  await mp.payments.create({ merchant_id: 'mch_1', amount_cents: 100, platform_reference: 'r', method: 'keyed' });
  // @ts-expect-error a saved-card charge needs initiated_by
  await mp.payments.create({ amount_cents: 100, platform_reference: 'r', method: 'card_on_file', payment_method: 'pm_1' });
  // @ts-expect-error there is no card number field
  await mp.payments.create({ merchant_id: 'mch_1', amount_cents: 100, platform_reference: 'r', method: 'keyed', nonce, card_number: '4242' });
  try { await mp.payments.refund(payment.id, { amount_cents: 50 }); } catch (e) {
    if (e instanceof OutcomeUnknownError) { const k: string | null = e.idempotencyKey; void k; }
    if (e instanceof PaymentError) { const d: boolean = e.declined; void d; }
  }
  const event: Event = constructEvent(Buffer.from('{}'), 't=1,v1=00', ['whsec_0123456789abcdef']);
  for await (const p of mp.payments.listAll({ merchant_id: 'mch_1' })) { const id: string = p.id; void id; }
  void outcome; void replayed; void event;
}
void main;
