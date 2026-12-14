/**
 * Billing types (0.2.0): catalog, hosted checkout, subscriptions, invoices, the customer portal,
 * billing settings and test clocks. Written from the API's OpenAPI document and the billing
 * guides. Amounts are integer cents; times are Unix seconds. The objects use Stripe's field
 * names; the API adds a few of its own (`merchant_id`, `payment_hold`, `scheduled_change`,
 * `collection_status`...). Fields the API may add later are allowed by the index signatures on
 * the larger objects.
 */
import type { ListParams, Metadata } from './types.js';

// ---------------------------------------------------------------- catalog

export interface Product {
  object: 'product';
  id: string;
  created: number;
  updated: number;
  livemode: boolean;
  merchant_id: string;
  name: string;
  description: string | null;
  active: boolean;
  default_price: string | null;
  metadata: Metadata;
  stripe_id: string | null;
}

export interface ProductCreateParams {
  merchant_id?: string | null;
  name: string;
  description?: string | null;
  active?: boolean;
  metadata?: Metadata;
  /** The Stripe id this product came from. Unique per merchant (`409 stripe_id_in_use`). */
  stripe_id?: string | null;
}

export interface ProductUpdateParams {
  name?: string | null;
  description?: string | null;
  active?: boolean | null;
  default_price?: string | null;
  /** Merged per key; `''` for a key removes it. */
  metadata?: Record<string, string> | '' | null;
  stripe_id?: string | null;
}

export interface ProductListParams extends ListParams {
  merchant_id?: string;
  active?: boolean;
  ids?: string[];
  stripe_id?: string;
}

export type BillingInterval = 'week' | 'month' | 'year';

export interface Recurring {
  interval: BillingInterval;
  /** Always 1 in this release. */
  interval_count: number;
}

export interface Price {
  object: 'price';
  id: string;
  created: number;
  livemode: boolean;
  merchant_id: string;
  product: string;
  active: boolean;
  type: 'one_time' | 'recurring';
  billing_scheme?: string;
  currency: string;
  unit_amount: number;
  recurring: Recurring | null;
  lookup_key: string | null;
  nickname: string | null;
  metadata: Metadata;
  stripe_id: string | null;
}

export interface PriceCreateParams {
  merchant_id?: string | null;
  product: string;
  /** Integer cents. A price never changes: to change an amount, create a new price. */
  unit_amount: number;
  currency?: string;
  type?: 'one_time' | 'recurring' | null;
  recurring?:
    | { interval: 'week'; interval_count?: 1 | 2 }
    | { interval: 'month'; interval_count?: 1 | 3 | 6 }
    | { interval: 'year'; interval_count?: 1 }
    | null;
  active?: boolean;
  lookup_key?: string | null;
  /** Move `lookup_key` from the price that holds it to this one, in the same call. */
  transfer_lookup_key?: boolean;
  nickname?: string | null;
  metadata?: Metadata;
  stripe_id?: string | null;
}

/** Amount, currency, interval, type and product never change (`400 parameter_immutable`). */
export interface PriceUpdateParams {
  /** `false` archives the price: subscribers keep it, new buyers cannot pick it. */
  active?: boolean | null;
  lookup_key?: string | null;
  transfer_lookup_key?: boolean | null;
  nickname?: string | null;
  metadata?: Record<string, string> | '' | null;
  stripe_id?: string | null;
}

export interface PriceListParams extends ListParams {
  merchant_id?: string;
  active?: boolean;
  product?: string;
  type?: 'one_time' | 'recurring';
  'recurring.interval'?: BillingInterval;
  /** Find prices by lookup key; name the merchant too when you have more than one. */
  lookup_keys?: string[];
  currency?: string;
  stripe_id?: string;
}

export interface DiscountPreviewParams {
  merchant_id?: string | null;
  /** The code as the shopper typed it. */
  promotion_code: string;
  customer?: string | null;
  email?: string | null;
  quantity?: number;
}

export interface DiscountPreview {
  object: 'discount_preview';
  livemode: boolean;
  merchant_id: string;
  price: string;
  product: string;
  currency: string;
  quantity: number;
  subtotal: number;
  discount_amount: number;
  total: number;
  coupon: string | null;
  promotion_code: string | null;
  duration: CouponDuration | null;
  duration_in_months: number | null;
  /** Set when the code does not apply; the message is safe to show the shopper. */
  refusal:
    | 'promotion_code_invalid'
    | 'promotion_code_not_applicable'
    | 'promotion_code_exhausted'
    | 'promotion_code_already_redeemed'
    | null;
  refusal_message: string | null;
}

export type CouponDuration = 'once' | 'repeating' | 'forever';

export interface Coupon {
  object: 'coupon';
  id: string;
  created: number;
  livemode: boolean;
  merchant_id: string;
  name: string | null;
  percent_off: number | null;
  amount_off: number | null;
  currency: string | null;
  duration: CouponDuration;
  duration_in_months: number | null;
  max_redemptions: number | null;
  redeem_by: number | null;
  times_redeemed: number;
  valid: boolean;
  applies_to: { products: string[] } | null;
  metadata: Metadata;
  stripe_id: string | null;
}

export interface CouponCreateParams {
  merchant_id?: string | null;
  name?: string | null;
  /** Send `percent_off` or `amount_off` (with `currency`), not both. */
  percent_off?: number;
  amount_off?: number | null;
  currency?: string | null;
  duration: CouponDuration;
  duration_in_months?: number | null;
  max_redemptions?: number | null;
  redeem_by?: number | null;
  applies_to?: { products: string[] } | null;
  metadata?: Metadata;
  stripe_id?: string | null;
}

/** Only the name, metadata and stripe_id change; the discount itself is fixed. */
export interface CouponUpdateParams {
  name?: string | null;
  metadata?: Record<string, string> | '' | null;
  stripe_id?: string | null;
}

export interface CouponListParams extends ListParams {
  merchant_id?: string;
  stripe_id?: string;
}

export interface PromotionCode {
  object: 'promotion_code';
  id: string;
  created: number;
  livemode: boolean;
  merchant_id: string;
  code: string;
  promotion: { type?: string; coupon: string };
  coupon: string;
  active: boolean;
  customer: string | null;
  expires_at: number | null;
  max_redemptions: number | null;
  times_redeemed: number;
  restrictions: {
    minimum_amount: number | null;
    minimum_amount_currency: string | null;
    once_per_customer: boolean;
  };
  metadata: Metadata;
  stripe_id: string | null;
}

export interface PromotionCodeCreateParams {
  merchant_id?: string | null;
  /** The coupon (`coupon` or `promotion.coupon`). */
  coupon?: string | null;
  promotion?: { type?: 'coupon'; coupon: string } | null;
  /** Left out, a code is generated. */
  code?: string | null;
  active?: boolean;
  customer?: string | null;
  expires_at?: number | null;
  max_redemptions?: number | null;
  restrictions?: {
    minimum_amount?: number | null;
    minimum_amount_currency?: string | null;
    once_per_customer?: boolean | null;
  } | null;
  metadata?: Metadata;
  stripe_id?: string | null;
}

export interface PromotionCodeUpdateParams {
  active?: boolean | null;
  metadata?: Record<string, string> | '' | null;
  stripe_id?: string | null;
}

export interface PromotionCodeListParams extends ListParams {
  merchant_id?: string;
  code?: string;
  coupon?: string;
  customer?: string;
  active?: boolean;
  stripe_id?: string;
}

// ---------------------------------------------------------------- hosted checkout

export interface CheckoutLineItemParams {
  /** A catalog price of this merchant. Send `price` or `price_data`. */
  price?: string | null;
  /** Payment mode only: an inline one-time price. */
  price_data?: {
    currency: string;
    unit_amount: number;
    product_data: { name: string; description?: string | null };
  } | null;
  /** Subscription mode: always 1. */
  quantity?: number | null;
}

export interface CheckoutSessionCreateParams {
  merchant_id?: string | null;
  /** https (http only for localhost in test mode). `{CHECKOUT_SESSION_ID}` is filled in. */
  success_url: string;
  cancel_url?: string | null;
  /** Payment mode: 1 to 100 lines. Subscription mode: exactly one recurring price, quantity 1. */
  line_items: CheckoutLineItemParams[];
  mode?: 'payment' | 'subscription';
  /** 30 minutes to 24 hours ahead. Default 24 hours. */
  expires_at?: number | null;
  /** Your user or order id. In subscription mode, one stable value per buyer. */
  client_reference_id?: string | null;
  /** Only an address your app has verified. */
  customer_email?: string | null;
  customer?: string | null;
  allow_promotion_codes?: boolean | null;
  discounts?: Array<{ promotion_code?: string; coupon?: string }> | null;
  metadata?: Metadata | null;
  payment_intent_data?: { metadata?: Metadata | null } | null;
  subscription_data?: { metadata?: Metadata | null } | null;
  currency?: string | null;
}

export interface CheckoutSessionRetrieveParams {
  /** Sent as `expand[]`. */
  expand?: string[];
}

export interface CheckoutSessionListParams extends ListParams {
  merchant_id?: string;
  status?: 'open' | 'complete' | 'expired';
  client_reference_id?: string;
  payment?: string;
  payment_intent?: string;
  customer?: string;
  subscription?: string;
  /** Sent as `expand[]`. */
  expand?: string[];
}

export interface CheckoutLineItemListParams extends ListParams {
  /** Sent as `expand[]`. */
  expand?: string[];
}

export interface CheckoutLineItem {
  object?: 'item';
  id: string;
  description: string;
  product_description: string | null;
  quantity: number;
  price: Omit<Price, 'id' | 'object' | 'product'> & { object?: 'price'; id: string | null; product: string | null };
  currency: string;
  amount_subtotal: number;
  amount_discount: number;
  amount_tax: number;
  amount_total: number;
}

export interface CheckoutSession {
  object: 'checkout.session';
  id: string;
  livemode: boolean;
  created: number;
  expires_at: number;
  merchant_id: string;
  mode: 'payment' | 'subscription';
  status: 'open' | 'complete' | 'expired';
  /** `processing`: an attempt is in flight or its outcome is being confirmed (the session is held). */
  payment_status: 'unpaid' | 'processing' | 'paid' | 'no_payment_required';
  /**
   * The payment page link, only while `open`. A secret: do not store it longer than the
   * purchase needs, and never log it.
   */
  url: string | null;
  success_url: string;
  cancel_url: string | null;
  currency: string;
  line_items: { object?: 'list'; data: CheckoutLineItem[]; has_more: boolean; url: string };
  amount_subtotal: number;
  amount_total: number;
  total_details: { amount_discount: number; amount_tax: number; amount_shipping: number };
  discounts: Array<{ coupon: string | null; promotion_code: string | null }>;
  allow_promotion_codes: boolean;
  customer: string | Record<string, unknown> | null;
  customer_email: string | null;
  client_reference_id: string | null;
  payment: string | null;
  payment_intent: string | null;
  payment_method: string | null;
  subscription: string | null;
  invoice: string | null;
  metadata: Metadata;
  /** Why the last Pay was refused (subscription mode); only your key reads it. */
  duplicate_refusal?: string | null;
  [key: string]: unknown;
}

export interface CheckoutConfirmParams {
  /** A test card token, for example `tok_visa`. */
  card?: string;
  /** The address the buyer would type; needed when the session names no email. */
  email?: string | null;
}

// ---------------------------------------------------------------- subscriptions

export type SubscriptionStatus =
  | 'incomplete'
  | 'incomplete_expired'
  | 'active'
  | 'past_due'
  | 'unpaid'
  | 'canceled';

export interface SubscriptionItem {
  object: 'subscription_item';
  id: string;
  quantity: number;
  current_period_start?: number;
  current_period_end?: number;
  /** A short form of the price: only these fields (retrieve the price for the rest). */
  price: Pick<Price, 'id' | 'product' | 'lookup_key' | 'unit_amount' | 'currency' | 'recurring'> & { object: 'price' };
}

export interface Subscription {
  object: 'subscription';
  id: string;
  livemode: boolean;
  merchant_id: string;
  /** An object when retrieved with `expand: ['customer']`. */
  customer: string | Record<string, unknown>;
  /** Gate access on this, never on `current_period_end`. */
  status: SubscriptionStatus;
  created: number;
  start_date: number;
  billing_cycle_anchor: number | null;
  /** Moves forward only when a renewal is proven paid. */
  current_period_start?: number;
  current_period_end?: number;
  cancel_at_period_end: boolean;
  cancel_at: number | null;
  canceled_at: number | null;
  ended_at: number | null;
  default_payment_method: string | Record<string, unknown> | null;
  /** An object when retrieved with `expand: ['latest_invoice']`. */
  latest_invoice: string | Invoice | null;
  /** Compare `end` with now before showing a discount as active. */
  discounts: Array<{ coupon: string | null; promotion_code: string | null; start: number | null; end: number | null; [key: string]: unknown }>;
  /** An upgrade waiting for its payment to be proven captured. */
  pending_update: { price: string; invoice: string | null; expires_at: number } | null;
  /** A downgrade or lateral change applied at `effective_at`. */
  scheduled_change: { price: string; effective_at: number; blocked_by: unknown } | null;
  /** Set while a charge's outcome is unknown. Do nothing; the hold clears by itself. */
  payment_hold: { invoice: string; since: number } | null;
  test_clock: string | null;
  metadata: Metadata;
  currency: string;
  items: { object: 'list'; has_more: boolean; url: string; data: SubscriptionItem[] };
  stripe_id: string | null;
  [key: string]: unknown;
}

export type SubscriptionCreateParams = SubscriptionCreateFields & (
  | { default_payment_method: string }
  | { trial_period_days: number; default_payment_method?: string | null }
);

interface SubscriptionCreateFields {
  merchant_id?: string | null;
  customer: string;
  items: Array<{ price: string; quantity?: number | null }>;
  /** A trial can omit the saved card when cardless trials are enabled. */
  default_payment_method?: string | null;
  trial_period_days?: number | null;
  trial_settings?: {
    end_behavior: { missing_payment_method: 'create_invoice' | 'cancel' | 'pause' };
  } | null;
  promotion_code?: string | null;
  metadata?: Metadata;
  /** `allow_incomplete` (default): a declined first payment answers the subscription `incomplete`. */
  payment_behavior?: 'allow_incomplete' | 'error_if_incomplete';
}

type SubscriptionItemChange = { id: string } & (
  | { price: string; quantity?: number | null }
  | { price?: string | null; quantity: number }
);

type DiscountChange = [{ promotion_code: string }] | '' | null;

export interface SubscriptionUpdateParams {
  promotion_code?: string | null;
  discounts?: DiscountChange;
  /** A plan change: send items on their own. */
  items?: SubscriptionItemChange[] | null;
  change_timing?: 'period_end' | 'now' | null;
  /** `always_invoice`, required for a change charged now; no other value is accepted. */
  proration_behavior?: 'always_invoice' | null;
  /** Unix seconds pinned from a preview, at most 1 hour old. */
  proration_date?: number | null;
  payment_behavior?: 'pending_if_incomplete' | null;
  /** Merged per key; a key sent as `''` is removed, and `''` removes every key. Never null (the API refuses it). */
  metadata?: Record<string, string> | '';
  default_payment_method?: string;
  cancel_at_period_end?: boolean;
}

export interface SubscriptionRetrieveParams {
  /** Sent as `expand[]`: `latest_invoice`, `customer`, `default_payment_method`... */
  expand?: string[];
}

export interface SubscriptionListParams extends ListParams {
  merchant_id?: string;
  customer?: string;
  status?: SubscriptionStatus | 'all';
  price?: string;
}

// ---------------------------------------------------------------- invoices

export interface InvoiceLine {
  object: 'line_item';
  id?: string;
  amount: number;
  currency: string;
  description: string | null;
  quantity: number;
  period: { start: number; end: number };
  proration: boolean;
  price: unknown;
  [key: string]: unknown;
}

export interface Invoice {
  object: 'invoice';
  /** Absent on a preview (an upcoming invoice is not stored). */
  id?: string;
  number?: string | null;
  livemode: boolean;
  merchant_id: string;
  customer: string;
  /** `draft` only for a held missed month (missed periods are off by default). */
  status?: 'draft' | 'open' | 'paid' | 'void' | 'uncollectible';
  billing_reason: 'subscription_create' | 'subscription_cycle' | 'subscription_update' | string;
  currency: string;
  subtotal: number;
  total: number;
  amount_due: number;
  amount_paid: number;
  amount_remaining: number;
  attempt_count: number;
  attempted: boolean;
  next_payment_attempt: number | null;
  period_start: number;
  period_end: number;
  created?: number;
  payment?: string | null;
  payment_intent?: string | null;
  /** `reconciling` while a charge's outcome is unknown. */
  collection_status?: string;
  last_payment_error?: Record<string, unknown> | null;
  discounts: unknown[];
  lines: { object: 'list'; has_more: boolean; url?: string; data: InvoiceLine[] };
  metadata: Metadata;
  [key: string]: unknown;
}

/** `invoices.createPreview` answer: an upcoming invoice plus what the plan change would do. */
export interface InvoicePreview extends Invoice {
  /** Send back as `proration_date` to charge the same amount. */
  subscription_proration_date?: number | null;
  plan_change?: {
    price: string;
    kind: string;
    timing: string;
    effective_at: number | null;
    amount_due_now: number;
    carried_to_next_invoice: number;
    credit_not_kept: number;
  };
  next_invoice?: Invoice | null;
}

export interface InvoicePayParams {
  /** Another saved card of the invoice's customer; the subscription's default stays as it is. */
  payment_method?: string | null;
  /** `true` (default): the customer is not present. */
  off_session?: boolean;
}

export interface InvoicePreviewParams {
  discounts?: DiscountChange;
  subscription: string;
  subscription_details?: {
    items: SubscriptionItemChange[];
    proration_behavior?: 'always_invoice' | null;
    proration_date?: number | null;
  } | null;
}

export interface InvoiceListParams extends ListParams {
  customer?: string;
  subscription?: string;
  status?: 'draft' | 'open' | 'paid' | 'void' | 'uncollectible';
}

// ---------------------------------------------------------------- portal and settings

export interface BillingPortalSession {
  object: 'billing_portal.session';
  id: string;
  created: number;
  customer: string;
  livemode: boolean;
  return_url: string | null;
  /** Works once, for 5 minutes. Redirect at once; never email, store or show it. */
  url: string;
  expires_at: number;
  [key: string]: unknown;
}

export interface BillingPortalSessionCreateParams {
  flow_data?:
    | { type: 'subscription_cancel'; subscription_cancel: { subscription: string } }
    | { type: 'payment_method_update'; payment_method_update?: Record<string, unknown> | null }
    | null;
  customer: string;
  return_url?: string | null;
}

export type SubscriptionGuard = 'off' | 'price' | 'product' | 'customer';

export interface BillingSettings {
  object: 'billing_settings';
  merchant_id: string;
  livemode: boolean;
  /** IANA name. Renewal dates are days in this zone. Default `UTC`. */
  timezone: string;
  subscription_guard: SubscriptionGuard;
  upcoming_days: number;
  retry_offsets_s: number[];
  final_action: string;
  min_retry_gap_s: number;
  portal: Record<string, boolean>;
  renewals_paused: boolean;
  [key: string]: unknown;
}

/** Fields left out stay as they are. */
export interface BillingSettingsUpdateParams {
  customer_emails?: Record<string, boolean | number | string | null> | null;
  late_renewal?: 'charge' | 'hold' | null;
  cardless_trials?: 'off' | 'on' | null;
  merchant_id?: string | null;
  timezone?: string | null;
  retry_offsets_s?: number[] | null;
  final_action?: string | null;
  upcoming_days?: number | null;
  portal?: Record<string, boolean> | null;
  min_retry_gap_s?: number | null;
  subscription_guard?: SubscriptionGuard | null;
}

// ---------------------------------------------------------------- test clocks and helpers

export type TestClockStatus = 'ready' | 'advancing' | 'internal_failure';

export interface TestClock {
  object: 'test_helpers.test_clock';
  id: string;
  created: number;
  deletes_after: number;
  frozen_time: number;
  livemode: false;
  name: string | null;
  status: TestClockStatus;
  status_details: {
    advancing?: { target_frozen_time: number };
    /** Why the last advance stopped short of its target. */
    last_advance?: {
      stopped: 'attempt_in_flight' | 'invoice_held' | 'billing_paused' | 'error' | string | null;
      detail: string | null;
      target_frozen_time: number | null;
      failed_items: number;
    };
  };
}

/** The test clock list: one list, no cursor. */
export interface TestClockList {
  object: 'list';
  data: TestClock[];
  has_more: boolean;
  url?: string;
}

export interface TestClockCreateParams {
  /** Unix seconds. Start at the current time or close to it. */
  frozen_time: number;
  name?: string | null;
}

export interface AdvanceAndWaitOptions {
  /** Give up after this long, in milliseconds. Default 120000. */
  timeoutMs?: number;
  /** Time between reads, in milliseconds. Default 1500. */
  pollMs?: number;
  signal?: AbortSignal;
}

export type InjectedOutcome =
  | 'card_declined'
  | 'duplicate_transaction'
  | 'processor_unavailable'
  | 'lost_card'
  | 'stolen_card'
  | 'revocation_of_authorization'
  | 'stop_payment_order'
  | 'transaction_not_allowed';

export interface FailNextChargesParams {
  outcome: InjectedOutcome;
  /** 1 to 10. */
  count?: number;
}

export interface ChargeFailure {
  object: 'test_helpers.charge_failure';
  payment_method: string;
  outcome: InjectedOutcome;
  [key: string]: unknown;
}

export interface CardBlockLift {
  object: 'test_helpers.card_block_lift';
  payment_method: string;
  lifted: unknown[];
  lifted_count: number;
  [key: string]: unknown;
}

// ---------------------------------------------------------------- billing events

/** The billing event types (opt-in on an endpoint: name them or use `['*']`). */
export type BillingEventType =
  | 'checkout.session.completed'
  | 'checkout.session.expired'
  | 'customer.created'
  | 'customer.updated'
  | 'customer.deleted'
  | 'customer.subscription.created'
  | 'customer.subscription.updated'
  | 'customer.subscription.deleted'
  | 'invoice.upcoming'
  | 'invoice.paid'
  | 'invoice.payment_succeeded'
  | 'invoice.payment_failed'
  | 'invoice.voided'
  | 'invoice.marked_uncollectible'
  | 'payment_method.attached'
  | 'payment_method.detached';
