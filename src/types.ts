/**
 * Object and parameter types, written from the API's OpenAPI document
 * (https://api.monetize.pay/openapi.json; scripts/check-openapi.mjs checks them against a
 * snapshot). There is no card number, security code or expiry field anywhere: card entry
 * happens in the hosted card form or on a terminal, and the API takes a one-time `nonce`.
 */

export type Metadata = Record<string, string>;

/** One page of a list, newest first. Pass `next_cursor` as `cursor` for the next page. */
export interface ListPage<T> {
  object: 'list';
  data: T[];
  has_more: boolean;
  next_cursor: string | null;
  url?: string | null;
}

export interface ListParams {
  /** 1 to 100. Default 20. */
  limit?: number;
  cursor?: string;
  /** The id of the last object of the page you have. Send this or `cursor`, not both. */
  starting_after?: string;
  /** The id of the first object of the page you have, to page backward. */
  ending_before?: string;
}

export interface Deleted {
  object: string;
  id: string;
  deleted?: boolean;
}

// ---------------------------------------------------------------- platform

export interface Platform {
  object: 'platform';
  id: string;
  name: string;
  created: number;
  livemode: boolean;
  key_id: string;
}

// ---------------------------------------------------------------- merchants

export type MerchantState = 'invited' | 'boarded' | 'active' | 'read_only';

export interface Merchant {
  object: 'merchant';
  id: string;
  created: number;
  livemode: boolean;
  display_name: string;
  state: MerchantState;
  processor_connected: boolean;
  metadata: Metadata;
  processor_connected_at?: number | null;
  processor_business_name?: string | null;
  processor_currency?: string | null;
  processor_country?: string | null;
  card_payments_held?: boolean | null;
  card_payments_hold_code?: string | null;
  signup_url?: string | null;
}

// PENDING OWNER APPROVAL. The API omits processor selection from public OpenAPI.
export type ProcessorKind = 'poynt' | 'square' | 'stripe';

export interface MerchantCreateParams {
  /** Sandbox only, subject to the platform's processor settings. */
  processor_kind?: ProcessorKind | null;
  display_name: string;
  metadata?: Metadata;
}

export interface MerchantUpdateParams {
  /** Business name shown on receipts, 1 to 120 characters (surrounding spaces are trimmed). Omit to change nothing; null is refused. */
  display_name?: string;
}

export interface MerchantConnectParams {
  processor_kind?: ProcessorKind | null;
  /** https only (http://localhost while developing), no credentials or fragment. */
  return_url?: string | null;
}

export interface MerchantDisconnectParams {
  /** Why, in your own words (optional, up to 500 characters). Kept on Monetize.Pay's record; never sent to the merchant or in an event. */
  reason?: string | null;
}

/** `error.raw.in_flight` on `409 merchant_activity_in_flight` from `merchants.disconnect`. */
export interface MerchantActivityInFlight {
  payments: string[];
  refunds: string[];
  checkout_sessions: string[];
  voids_owed: string[];
}

export type MerchantDisconnectReason = 'requested' | 'processor_refused' | 'transferred';
export type MerchantDisconnectedVia = 'api' | 'mcp' | 'console' | 'operator' | 'processor';

/** `event.data` shape for `merchant.state_changed` events. */
export interface MerchantStateChangedData {
  object: Merchant;
  previous_state: MerchantState;
  processor_connected?: boolean;
  processor_disconnected?: boolean;
  disconnect_reason?: MerchantDisconnectReason;
  disconnected_via?: MerchantDisconnectedVia;
  reason?: string;
  sample?: boolean;
  object_version?: number;
  [key: string]: unknown;
}

export interface ProcessorConnection {
  object: string;
  merchant_id: string;
  connect_url: string | null;
  expires_at: number | null;
  status?: 'pending' | 'connected';
  connected_account_id?: string | null;
  signup_url?: string | null;
}

/**
 * PENDING OWNER APPROVAL. Preview shapes from the processor implementations.
 * These are type exports only. They do not imply an enabled endpoint.
 */
export interface CaptureTimeSettings {
  object: 'capture_time_settings';
  merchant_id: string;
  capture_time_local: string | null;
  timezone: string | null;
  authorization_window_hours: number;
  uses_default_batch?: boolean;
}

export interface CaptureTimeUpdateParams {
  /** Merchant-local HH:MM. Send null to restore immediate capture. */
  capture_time_local: string | null;
  timezone?: string | null;
}

/** Square compatibility responses in test mode. */
export interface SquareDispute {
  id: string;
  dispute_id?: string;
  amount_money?: { amount: number; currency: string };
  reason?: string;
  state?: string;
  due_at?: string;
  location_id?: string;
  evidence_ids?: string[];
  [key: string]: unknown;
}

export interface SquareDisputePage {
  disputes: SquareDispute[];
  cursor?: string;
}

/** Stripe dispute summary from the merchant settlements view. */
export interface StripeDispute {
  id: string;
  payment_id: string;
  status: string;
  updated_at: string;
}

export interface TestCard {
  brand: string;
  number: string;
  expiry: string;
  cvv: string;
  outcome: string;
}

export interface WalletCapabilities {
  apple_pay?: boolean;
  google_pay?: boolean;
  card_on_file_supported?: false;
}

export interface CollectConfig {
  wallets?: WalletCapabilities | null;
  object: 'collect_config';
  merchant_id: string;
  form_url: string;
  save_form_url: string;
  sandbox_form_url: string | null;
  /** Published sandbox test cards, for typing into the test card form. Test mode only. */
  test_cards: TestCard[];
}

// ---------------------------------------------------------------- terminals

export type TerminalKind = 'physical' | 'simulated';
export type SimBehavior = 'manual' | 'auto_approve' | 'auto_decline';

export interface Terminal {
  object: 'terminal';
  id: string;
  created: number;
  livemode: boolean;
  merchant_id: string;
  kind: TerminalKind;
  label: string;
  status: 'online' | 'offline' | 'unknown';
  device_id: string | null;
  serial: string | null;
  model: string | null;
  store_id: string | null;
  last_seen: number | null;
  sim_behavior: SimBehavior | null;
  sim_delay_s: number;
}

export interface TerminalCreateParams {
  kind: TerminalKind;
  label: string;
  sim_behavior?: SimBehavior;
  sim_delay_s?: number;
  device_id?: string | null;
  serial?: string | null;
  model?: string | null;
}

export interface TerminalUpdateParams {
  label?: string | null;
  sim_behavior?: SimBehavior | null;
  sim_delay_s?: number | null;
}

export interface DiscoveredDevice {
  object: string;
  device_id: string;
  serial: string | null;
  store_id: string;
  store_name: string;
  registered_terminal_id: string | null;
}

// ---------------------------------------------------------------- payments

export type PaymentState = 'pending' | 'processing' | 'authorized' | 'succeeded' | 'failed' | 'canceled' | 'expired';
export type CaptureMethod = 'automatic' | 'manual';
export type PaymentMethodKind = 'terminal' | 'keyed' | 'card_on_file';

/** Documented `failure_code` values. Treat any other string as unknown, never as a decline. */
export type PaymentFailureCode =
  | 'card_declined'
  | 'nonce_invalid'
  | 'duplicate_transaction'
  | 'card_not_saved'
  | 'processor_rejected'
  | 'processor_unverified'
  | 'canceled_on_terminal'
  | 'canceled_by_platform'
  | 'expired'
  | 'terminal_error'
  | 'transaction_not_found'
  | 'partial_approval'
  | 'amount_mismatch'
  | 'payment_method_blocked';

export interface TerminalOptions {
  tip?: boolean;
  receipt_screen?: boolean;
}

/**
 * Present only when the card approved part of the amount. Monetize.Pay never accepts a partial
 * approval: the payment failed and the partial sale is voided. `reversed` turns true once the
 * void is confirmed and never goes back.
 */
export interface PartialApproval {
  processor_transaction_id: string | null;
  approved_amount_cents: number | null;
  requested_amount_cents: number;
  reversed: boolean;
  reversed_at: number | null;
}

export interface Payment {
  object: 'payment';
  id: string;
  created: number;
  updated: number;
  livemode: boolean;
  merchant_id: string;
  terminal_id: string | null;
  platform_reference: string;
  amount_cents: number;
  amount_refunded_cents: number;
  tip_cents: number;
  currency: string;
  method: PaymentMethodKind;
  payment_method?: string | null;
  initiated_by?: 'customer' | 'merchant' | null;
  description: string | null;
  metadata: Metadata;
  terminal_options: TerminalOptions | null;
  state: PaymentState;
  capture_method?: CaptureMethod;
  authorized_cents?: number | null;
  captured_cents?: number | null;
  /** Unix seconds when the authorization was captured. */
  captured?: number | null;
  store_id?: string | null;
  failure_code: PaymentFailureCode | (string & {}) | null;
  expires: number | null;
  card_last4: string | null;
  card_brand: string | null;
  processor_transaction_id: string | null;
  receipt_url: string | null;
  partial_approval: PartialApproval | null;
  invoice: string | null;
  checkout_session?: string | null;
}

export interface Consent {
  /** Unix seconds when the cardholder agreed to have the card saved. */
  agreed_at: number;
  reference?: string | null;
}

export interface SavePaymentMethodParams {
  customer: string;
  consent: Consent;
  metadata?: Metadata;
}

export interface PaymentCaptureParams {
  amount_cents?: number | null;
  tip_cents?: number | null;
}

interface PaymentCreateBase {
  capture_method?: CaptureMethod | null;
  store_id?: string | null;
  amount_cents: number;
  /** Lowercase ISO 4217. Only `usd` today. */
  currency?: string;
  /**
   * Your own id for this payment, unique per merchant. Not starting with `zp:`. Use opaque
   * application identifiers, never an all-digit 16-digit value.
   */
  platform_reference: string;
  description?: string | null;
  metadata?: Metadata;
}

/** A card-present payment on a terminal. The answer is `202` with the payment pending. */
export interface TerminalPaymentCreateParams extends PaymentCreateBase {
  method: 'terminal';
  merchant_id: string;
  terminal_id: string;
  terminal_options?: TerminalOptions | null;
}

/** A keyed payment: the one-time `nonce` from the hosted card form. Never a card number. */
export interface KeyedPaymentCreateParams extends PaymentCreateBase {
  method: 'keyed';
  merchant_id: string;
  /** Single use; expires within minutes. Never store it, never log it. */
  nonce: string;
  /** Save the card as well as charging it (a one-step save). */
  save_payment_method?: SavePaymentMethodParams | null;
}

/** A charge of a saved card (`pm_...`). */
export interface CardOnFilePaymentCreateParams extends PaymentCreateBase {
  method: 'card_on_file';
  /** Optional: else the `account` request option, else the platform's only merchant. */
  merchant_id?: string | null;
  payment_method: string;
  initiated_by: 'customer' | 'merchant';
}

export type PaymentCreateParams =
  | TerminalPaymentCreateParams
  | KeyedPaymentCreateParams
  | CardOnFilePaymentCreateParams;

export interface PaymentListParams extends ListParams {
  merchant_id?: string;
  platform_reference?: string;
  state?: PaymentState;
  payment_method?: string;
}

export interface PaymentRefundParams {
  /** Leave out to refund the whole remaining balance. */
  amount_cents?: number;
}

export interface Receipt {
  object: string;
  payment_id: string;
  url: string;
}

export interface SimulateParams {
  payment_id: string;
  outcome: 'approve' | 'decline' | 'cancel' | 'timeout';
}

// ---------------------------------------------------------------- refunds

export type RefundFailureCode =
  | 'processor_unverified'
  | 'processor_rejected'
  | 'not_settled'
  | 'processor_not_connected'
  | 'operator_confirmed_not_processed';

export interface Refund {
  object: 'refund';
  id: string;
  created: number;
  livemode: boolean;
  payment_id: string;
  kind: 'refund' | 'void';
  origin: 'api' | 'external';
  amount_cents: number;
  state: 'pending' | 'succeeded' | 'failed';
  /** `processor_unverified` is NOT a refusal: the refund may still land. */
  failure_code: RefundFailureCode | (string & {}) | null;
  processor_transaction_id: string | null;
  amount: number;
  status: 'pending' | 'succeeded' | 'failed';
  payment_intent: string;
  currency: string;
}

export interface RefundListParams extends ListParams {
  /** Filter refunds and voids to one payment (`pay_...`). */
  payment_intent?: string;
}

export interface RefundCreateParams {
  /** The payment to refund (`pay_...`). Send `payment_intent` or `payment`. */
  payment_intent?: string;
  /** Alias for `payment_intent` (`pay_...`). */
  payment?: string;
  /** Amount in cents; omit to refund the remaining balance. Partial refunds require `options.idempotencyKey`. */
  amount?: number;
  /** Optional reason (echoed only). */
  reason?: 'duplicate' | 'fraudulent' | 'requested_by_customer';
}

// ---------------------------------------------------------------- customers and saved cards

export interface Customer {
  object: 'customer';
  id: string;
  created: number;
  updated: number;
  livemode: boolean;
  merchant_id: string;
  email: string | null;
  name: string | null;
  phone?: string | null;
  description?: string | null;
  metadata: Metadata;
  test_clock?: string | null;
  stripe_id?: string | null;
}

export interface CustomerCreateParams {
  merchant_id?: string | null;
  email?: string | null;
  name?: string | null;
  phone?: string | null;
  description?: string | null;
  metadata?: Metadata;
  /** Test mode only: put the customer (and its subscriptions) on a test clock (`clock_...`). */
  test_clock?: string | null;
  /** The Stripe customer id this customer came from. Unique per merchant (`409 stripe_id_in_use`). */
  stripe_id?: string | null;
}

export interface CustomerUpdateParams {
  email?: string | null;
  name?: string | null;
  phone?: string | null;
  description?: string | null;
  /** Merges key by key: `""` removes a key; `""` for the whole field removes every key. */
  metadata?: Metadata | '' | null;
  stripe_id?: string | null;
}

export interface CustomerListParams extends ListParams {
  merchant_id?: string;
  email?: string;
  stripe_id?: string;
  include_deleted?: boolean;
}

export interface PaymentMethodCard {
  brand: string | null;
  last4: string | null;
  exp_month: number | null;
  exp_year: number | null;
}

export interface PaymentMethod {
  object: 'payment_method';
  id: string;
  created: number;
  livemode: boolean;
  merchant_id: string;
  customer: string | null;
  type?: string;
  card: PaymentMethodCard;
  status: 'active' | 'unusable' | 'deleted';
  status_reason: 'processor_disconnected' | 'processor_account_changed' | 'application_changed' | 'token_erased' | null;
  consent: { agreed_at: number; reference: string | null };
  metadata: Metadata;
}

export interface PaymentMethodCreateParams {
  merchant_id?: string | null;
  customer: string;
  /** The one-time nonce from the hosted save form. Never a card number. */
  nonce: string;
  consent: Consent;
  metadata?: Metadata;
}

export interface PaymentMethodListParams extends ListParams {
  merchant_id?: string;
  customer?: string;
  include_deleted?: boolean;
  /** Every saved method is a card; accepted for Stripe-compatible callers. */
  type?: 'card';
}

// ---------------------------------------------------------------- webhooks and events

export interface WebhookEndpoint {
  object: 'webhook_endpoint';
  id: string;
  created: number;
  livemode: boolean;
  url: string;
  description: string | null;
  event_types: string[];
  active: boolean;
  /** Also send `Stripe-Signature` (same value as `MonetizePay-Signature`). */
  stripe_signature_header?: boolean;
  /** Deliver Stripe-shaped event payloads (changes every delivery to this endpoint). */
  stripe_compatible_payload?: boolean;
  api_version?: string | null;
}

/** Returned by create and rotate-secret only: `secret` is shown exactly once. */
export interface WebhookEndpointWithSecret extends WebhookEndpoint {
  secret: string;
}

export interface WebhookEndpointCreateParams {
  /** https on a public host, the full path of your receiver. */
  url: string;
  /**
   * Leave out for every payment event. Billing events are opt-in: name them or use `['*']`.
   */
  event_types?: string[];
  description?: string | null;
  /** Also send `Stripe-Signature`. Leave off for a URL that still receives real Stripe deliveries. */
  stripe_signature_header?: boolean | null;
  /** Deliver Stripe-shaped payloads. An endpoint serves every merchant of the platform. */
  stripe_compatible_payload?: boolean | null;
  api_version?: string | null;
}

export interface WebhookEndpointUpdateParams {
  url?: string | null;
  event_types?: string[] | null;
  description?: string | null;
  active?: boolean | null;
  stripe_signature_header?: boolean | null;
  stripe_compatible_payload?: boolean | null;
  api_version?: string | null;
}

export interface WebhookTestParams {
  /** Test mode only: a billing event type to send a sample of, instead of `webhook.test`. */
  event_type?: string;
  merchant_id?: string;
}

export type DeliveryStatus = 'pending' | 'delivered' | 'failed' | 'dead';

export interface Delivery {
  object: 'webhook_delivery';
  id: string;
  created: number;
  livemode: boolean;
  endpoint_id: string;
  event_id: string;
  event_type: string;
  attempt: number;
  status: DeliveryStatus;
  response_status: number | null;
  next_attempt: number | null;
  last_error: string | null;
  delivered: number | null;
}

export interface WebhookScorecard {
  object: string;
  webhook_id: string;
  livemode: boolean;
  passed: boolean;
  checks: Array<{
    id: 'signed_event_delivered' | 'responds_fast' | 'replay_accepted' | 'bad_signature_rejected';
    passed: boolean;
    detail: string;
  }>;
  delivery_id: string;
  replay_delivery_id: string | null;
}

export interface Event<T = Record<string, unknown>> {
  object: 'event';
  id: string;
  created: number;
  livemode: boolean;
  type: string;
  merchant_id: string | null;
  /** `data.object` is the object as it looked when the event fired. */
  data: { object: T; sample?: boolean; object_version?: number; [key: string]: unknown };
  api_version: string;
}

export interface EventListParams extends ListParams {
  merchant_id?: string;
  /** One type. Cannot be combined with `types`. */
  type?: string;
  /** Up to 50 types. */
  types?: string[];
  /** Unix seconds: events created at or after. Poll with the newest handled `created` minus 300. */
  since?: number;
}
