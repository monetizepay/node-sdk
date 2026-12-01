import { MonetizePayError } from '../errors.js';
import type { HttpClient, RequestOptions } from '../http.js';
import type { Deleted } from '../types.js';
import type {
  AdvanceAndWaitOptions,
  CardBlockLift,
  ChargeFailure,
  CheckoutConfirmParams,
  CheckoutSession,
  FailNextChargesParams,
  Invoice,
  TestClock,
  TestClockCreateParams,
  TestClockList,
} from '../types-billing.js';
import { Resource, opts, pathId, requireParams, type WithResponse } from './base.js';

export class TestHelperMerchants extends Resource {
  /**
   * Test mode only: settle the merchant's test sales now, so a refund can follow (in test mode a
   * refund of an unsettled sale answers `409 not_settled_use_void`).
   */
  async settle(merchantId: string, options?: RequestOptions): Promise<WithResponse<Record<string, unknown>>> {
    this.testOnly('The settle helper');
    return this.call<Record<string, unknown>>({ method: 'POST', path: `/v1/test_helpers/merchants/${pathId('merchantId', merchantId)}/settle`, keyUse: 'keyed', ...opts(options) });
  }
}

/** @internal */
export interface Timers {
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  now: () => number;
}

export class TestClocks extends Resource {
  readonly #timers: Timers;

  /** @internal */
  constructor(http: HttpClient, livemode: boolean, timers: Timers) {
    super(http, livemode);
    this.#timers = timers;
  }

  /** Test mode only. A customer created with `test_clock` lives on this clock's time. */
  async create(params: TestClockCreateParams, options?: RequestOptions): Promise<WithResponse<TestClock>> {
    this.testOnly('Test clocks');
    requireParams('params', params);
    return this.call<TestClock>({ method: 'POST', path: '/v1/test_helpers/test_clocks', body: params, keyUse: 'unkeyed', expect: ['test_helpers.test_clock'], ...opts(options) });
  }

  async retrieve(testClockId: string, options?: RequestOptions): Promise<WithResponse<TestClock>> {
    this.testOnly('Test clocks');
    return this.call<TestClock>({ method: 'GET', path: `/v1/test_helpers/test_clocks/${pathId('testClockId', testClockId)}`, keyUse: 'read', expect: ['test_helpers.test_clock'], ...opts(options) });
  }

  /** One list of the platform's clocks (at most 100 exist); it has no next_cursor. */
  async list(params: { limit?: number } = {}, options?: RequestOptions): Promise<WithResponse<TestClockList>> {
    this.testOnly('Test clocks');
    return this.call<TestClockList>({ method: 'GET', path: '/v1/test_helpers/test_clocks', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  /**
   * Start moving the clock to `frozenTime` (Unix seconds). Answers at once with
   * `status: advancing`; poll `retrieve` until `ready`, or use `advanceAndWait`.
   */
  async advance(testClockId: string, frozenTime: number, options?: RequestOptions): Promise<WithResponse<TestClock>> {
    this.testOnly('Test clocks');
    return this.call<TestClock>({ method: 'POST', path: `/v1/test_helpers/test_clocks/${pathId('testClockId', testClockId)}/advance`, body: { frozen_time: frozenTime }, keyUse: 'unkeyed', expect: ['test_helpers.test_clock'], ...opts(options) });
  }

  /**
   * Advance, then read the clock until it is `ready`, and return it. A `ready` clock short of
   * the target says why in `status_details.last_advance.stopped` (for example `invoice_held`:
   * resolve the hold, then advance again). `ready` means the billing work is done, not that your
   * webhook receiver has the events yet.
   *
   * Throws `MonetizePayError` with code `test_clock_internal_failure` when the clock failed (it
   * can never advance again: delete it), `test_clock_wait_timeout` when it is still advancing
   * at `timeoutMs` (read once more at the deadline), and `test_clock_wait_aborted` when the
   * signal fires while waiting between reads (the clock may still be advancing). An abort while
   * the advance itself is in flight throws `OutcomeUnknownError`, as any write does. `timeoutMs`
   * bounds the waiting between reads; each read has its own request timeout and retries.
   */
  async advanceAndWait(testClockId: string, frozenTime: number, options: AdvanceAndWaitOptions = {}, requestOptions?: RequestOptions): Promise<WithResponse<TestClock>> {
    this.testOnly('Test clocks');
    const timeoutMs = options.timeoutMs ?? 120_000;
    const pollMs = options.pollMs ?? 1_500;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3_600_000) {
      throw new TypeError('timeoutMs must be a whole number of milliseconds from 1 to 3600000.');
    }
    if (!Number.isInteger(pollMs) || pollMs < 500 || pollMs > 60_000) {
      throw new TypeError('pollMs must be a whole number of milliseconds from 500 to 60000.');
    }
    if (options.signal !== undefined && requestOptions?.signal !== undefined && options.signal !== requestOptions.signal) {
      throw new TypeError('Pass the signal once: in options or in requestOptions.');
    }
    const signal = options.signal ?? requestOptions?.signal;
    if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError('signal must be an AbortSignal.');
    const reqOpts = signal ? { ...requestOptions, signal } : requestOptions;
    const started = this.#timers.now();
    // Aborted before the advance is sent: the transport says nothing was sent.
    let clock = await this.advance(testClockId, frozenTime, reqOpts);
    const aborted = (cause?: unknown) => new MonetizePayError({
      message: 'Waiting for the test clock was aborted. The advance was sent: the clock may still be advancing.',
      type: 'aborted',
      code: 'test_clock_wait_aborted',
      cause: cause ?? signal?.reason,
    });
    let lastRead = false;
    for (;;) {
      if (clock.status === 'ready') return clock;
      if (clock.status === 'internal_failure') {
        throw new MonetizePayError({
          message: 'The test clock failed and can never advance again. Delete it and create a new one.',
          type: 'test_clock',
          code: 'test_clock_internal_failure',
        });
      }
      const left = timeoutMs - (this.#timers.now() - started);
      if (lastRead || left <= 0) {
        throw new MonetizePayError({
          message: `The test clock is still advancing after ${timeoutMs} ms. Read it again later.`,
          type: 'test_clock',
          code: 'test_clock_wait_timeout',
        });
      }
      const wait = Math.min(pollMs, left);
      lastRead = wait >= left;
      await this.#sleep(wait, signal, aborted);
      try {
        clock = await this.retrieve(testClockId, reqOpts);
      } catch (error) {
        if (signal?.aborted) throw aborted(error);
        throw error;
      }
    }
  }

  /** The wait between reads, cut short by the signal. */
  async #sleep(ms: number, signal: AbortSignal | undefined, aborted: (cause?: unknown) => MonetizePayError): Promise<void> {
    if (!signal) return this.#timers.sleep(ms);
    if (signal.aborted) throw aborted();
    let onAbort: (() => void) | undefined;
    const stop = new Promise<never>((_, reject) => {
      onAbort = () => reject(aborted());
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      await Promise.race([this.#timers.sleep(ms, signal), stop]);
    } finally {
      signal.removeEventListener('abort', onAbort!);
    }
    if (signal.aborted) throw aborted();
  }

  /** Cancels every subscription on the clock, deletes its customers where it can, then the clock. */
  async delete(testClockId: string, options?: RequestOptions): Promise<WithResponse<Deleted>> {
    this.testOnly('Test clocks');
    return this.call<Deleted>({ method: 'DELETE', path: `/v1/test_helpers/test_clocks/${pathId('testClockId', testClockId)}`, keyUse: 'unkeyed', expect: ['test_helpers.test_clock'], ...opts(options) });
  }
}

export class TestHelperCheckoutSessions extends Resource {
  /**
   * Test mode only: pay a checkout session with a test card token and no browser (the page's own
   * confirm: the same subscription, invoice, events and webhooks). Makes a sandbox charge.
   * `409 checkout_outcome_unknown` here means this charge's outcome is not known: it throws
   * `OutcomeUnknownError`, never a decline (rehearse it with `tok_unknownOutcome`).
   */
  async confirm(sessionId: string, params: CheckoutConfirmParams = {}, options?: RequestOptions): Promise<WithResponse<CheckoutSession>> {
    this.testOnly('The checkout confirm helper');
    requireParams('params', params);
    return this.call<CheckoutSession>({ method: 'POST', path: `/v1/test_helpers/checkout/sessions/${pathId('sessionId', sessionId)}/confirm`, body: params, keyUse: 'keyed', unknownCodes: ['checkout_outcome_unknown'], expect: ['checkout.session'], ...opts(options) });
  }
}

export class TestHelperInvoices extends Resource {
  /**
   * Test mode only: end an injected hold on an invoice of a test clock. The attempt ends as not
   * collected; then advance the clock again.
   */
  async resolveHold(invoiceId: string, options?: RequestOptions): Promise<WithResponse<Invoice>> {
    this.testOnly('The resolve hold helper');
    return this.call<Invoice>({ method: 'POST', path: `/v1/test_helpers/invoices/${pathId('invoiceId', invoiceId)}/resolve_hold`, keyUse: 'unkeyed', expect: ['invoice'], ...opts(options) });
  }
}

export class TestHelperPaymentMethods extends Resource {
  /** Test mode only: the card's next `count` billing charges end with `outcome`. */
  async failNextCharges(paymentMethodId: string, params: FailNextChargesParams, options?: RequestOptions): Promise<WithResponse<ChargeFailure>> {
    this.testOnly('Failure injection');
    requireParams('params', params);
    return this.call<ChargeFailure>({ method: 'POST', path: `/v1/test_helpers/payment_methods/${pathId('paymentMethodId', paymentMethodId)}/fail_next_charges`, body: params, keyUse: 'unkeyed', expect: ['test_helpers.charge_failure'], ...opts(options) });
  }

  /** Test mode only: lift every block of this test card at its merchant. Charges nothing. */
  async liftCardBlock(paymentMethodId: string, options?: RequestOptions): Promise<WithResponse<CardBlockLift>> {
    this.testOnly('The lift card block helper');
    return this.call<CardBlockLift>({ method: 'POST', path: `/v1/test_helpers/payment_methods/${pathId('paymentMethodId', paymentMethodId)}/lift_card_block`, keyUse: 'unkeyed', expect: ['test_helpers.card_block_lift'], ...opts(options) });
  }
}
