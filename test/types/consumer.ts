// Compiled (never run) by `npm run typecheck`: the published types as a user sees them.
import MonetizePayDefault, {
  MonetizePay, OutcomeUnknownError, PaymentError, ConflictError, readPaymentOutcome, constructEvent,
  type CaptureTimeSettings, type CaptureTimeUpdateParams, type PaymentCaptureParams,
  type SquareDisputePage, type StripeDispute, type ProcessorKind,
  type Payment, type PaymentOutcome, type Event, type WithResponse, type RequestOptions,
  type Merchant, type MerchantUpdateParams, type MerchantDisconnectParams, type MerchantStateChangedData, type MerchantActivityInFlight,
  type Subscription, type Invoice, type TestClock, type CheckoutSession, type BillingEventType,
} from '@monetizepay/node';

const mp: MonetizePay = new MonetizePayDefault('zp_test_x');
const options: RequestOptions = { idempotencyKey: 'k', account: 'mch_1', maxRetries: 0 };

async function main(nonce: string): Promise<void> {
  const payment: WithResponse<Payment> = await mp.payments.create({
    merchant_id: 'mch_1', amount_cents: 100, currency: 'usd', platform_reference: 'ord_1', method: 'keyed', nonce, capture_method: 'manual', store_id: 'store_1',
  }, options);
  const processor: ProcessorKind = 'square';
  const merchant = await mp.merchants.create({ display_name: 'Gym', processor_kind: processor });
  const connection = await mp.merchants.connect(merchant.id, { processor_kind: 'stripe' });
  const url: string | null = connection.connect_url;
  const account: string | null | undefined = connection.connected_account_id;
  // @ts-expect-error only the backend processor identifiers are accepted
  await mp.merchants.connect(merchant.id, { processor_kind: 'other' });
  if (payment.state === 'authorized') {
    const capture: PaymentCaptureParams = { amount_cents: payment.authorized_cents ?? 100 };
    const capturedAt: number | null | undefined = payment.captured;
  }
  const scheduled: CaptureTimeSettings = {
    object: 'capture_time_settings', merchant_id: merchant.id, capture_time_local: '18:30',
    timezone: 'America/Chicago', authorization_window_hours: 168, uses_default_batch: true,
  };
  const immediate: CaptureTimeUpdateParams = { capture_time_local: null };
  // @ts-expect-error omitting the time does not clear a schedule
  const missingTime: CaptureTimeUpdateParams = { timezone: 'America/Chicago' };
  const square: SquareDisputePage = { disputes: [{ id: 'd_1', state: 'WON' }], cursor: 'next' };
  const stripe: StripeDispute = {
    id: 'dp_1', payment_id: payment.id, status: 'won', updated_at: '2026-12-14T00:00:00Z',
  };
  await mp.subscriptions.create({
    customer: 'cus_1', items: [{ price: 'price_1', quantity: 2 }], trial_period_days: 7,
    trial_settings: { end_behavior: { missing_payment_method: 'pause' } },
  });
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
  const session: CheckoutSession = await mp.checkout.sessions.create({
    mode: 'subscription', line_items: [{ price: 'price_1', quantity: 1 }], client_reference_id: 'u_1', success_url: 'https://a.example.com',
  });
  const sub: Subscription = await mp.subscriptions.create({ customer: 'cus_1', items: [{ price: 'price_1' }], default_payment_method: 'pm_1' });
  // @ts-expect-error a subscription needs a saved card
  await mp.subscriptions.create({ customer: 'cus_1', items: [{ price: 'price_1' }] });
  // @ts-expect-error only always_invoice exists
  await mp.subscriptions.update(sub.id, { proration_behavior: 'none' });
  await mp.subscriptions.update(sub.id, { metadata: '' });
  await mp.subscriptions.update(sub.id, { metadata: { a: '' } });
  const paid: Invoice = await mp.invoices.pay('in_1', { payment_method: 'pm_2' }, { idempotencyKey: 'pay-in_1-2' });
  const clock: TestClock = await mp.testHelpers.testClocks.advanceAndWait('clock_1', 2, { timeoutMs: 60_000 });
  const type: BillingEventType = 'invoice.payment_failed';
  const renamed: WithResponse<Merchant> = await mp.merchants.update('mch_1', { display_name: 'Corner Gym East' });
  const updateParams: MerchantUpdateParams = { display_name: 'Corner Gym East' };
  const inFlight: MerchantActivityInFlight = { payments: ['pay_1'], refunds: [], checkout_sessions: [], voids_owed: [] };
  const disconnected: WithResponse<Merchant> = await mp.merchants.disconnect('mch_1', { reason: 'Closed' });
  const disconnectNoBody: WithResponse<Merchant> = await mp.merchants.disconnect('mch_1');
  const disconnectParams: MerchantDisconnectParams = { reason: null };
  const stateChanged: MerchantStateChangedData = {
    object: disconnected,
    previous_state: 'active',
    processor_disconnected: true,
    disconnect_reason: 'requested',
    disconnected_via: 'api',
  };
  await mp.refunds.create({ payment_intent: 'pay_1' });
  await mp.refunds.list({ payment_intent: 'pay_1', ending_before: 'rfd_0' });
  await mp.customers.list({ stripe_id: 'cus_s_1', ending_before: 'cus_0' });
  await mp.paymentMethods.list({ type: 'card' });
  await mp.checkout.sessions.list({ expand: ['line_items'] });
  await mp.checkout.sessions.listLineItems('cs_1', { expand: ['data.price'] });
  void ConflictError;
  void outcome; void replayed; void event; void session; void paid; void clock; void type;
  void renamed; void updateParams; void inFlight; void disconnectNoBody; void disconnectParams; void stateChanged;
}
void main;
