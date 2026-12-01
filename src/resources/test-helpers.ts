import type { RequestOptions } from '../http.js';
import { Resource, opts, pathId, type WithResponse } from './base.js';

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
