import type { RequestOptions } from '../http.js';
import type { Deleted, ListPage } from '../types.js';
import type {
  Coupon,
  CouponCreateParams,
  CouponListParams,
  CouponUpdateParams,
  DiscountPreview,
  DiscountPreviewParams,
  Price,
  PriceCreateParams,
  PriceListParams,
  PriceUpdateParams,
  Product,
  ProductCreateParams,
  ProductListParams,
  ProductUpdateParams,
  PromotionCode,
  PromotionCodeCreateParams,
  PromotionCodeListParams,
  PromotionCodeUpdateParams,
} from '../types-billing.js';
import { Resource, opts, pathId, requireParams, type WithResponse } from './base.js';

/*
 * Catalog creates take an optional Idempotency-Key in the API. The SDK always sends one (the
 * caller's, or a random one reused on every retry of the call), so a retry never makes a second
 * object. Updates are PATCH and take no key.
 */

export class Products extends Resource {
  async create(params: ProductCreateParams, options?: RequestOptions): Promise<WithResponse<Product>> {
    requireParams('params', params);
    return this.call<Product>({ method: 'POST', path: '/v1/products', body: params, keyUse: 'keyed', expect: ['product'], ...opts(options) });
  }

  async retrieve(productId: string, options?: RequestOptions): Promise<WithResponse<Product>> {
    return this.call<Product>({ method: 'GET', path: `/v1/products/${pathId('productId', productId)}`, keyUse: 'read', expect: ['product'], ...opts(options) });
  }

  async update(productId: string, params: ProductUpdateParams, options?: RequestOptions): Promise<WithResponse<Product>> {
    requireParams('params', params);
    return this.call<Product>({ method: 'PATCH', path: `/v1/products/${pathId('productId', productId)}`, body: params, keyUse: 'unkeyed', expect: ['product'], ...opts(options) });
  }

  /** Only a product with no prices; else `409 product_has_prices`: archive it (`active: false`). */
  async delete(productId: string, options?: RequestOptions): Promise<WithResponse<Deleted>> {
    return this.call<Deleted>({ method: 'DELETE', path: `/v1/products/${pathId('productId', productId)}`, keyUse: 'unkeyed', expect: ['product'], ...opts(options) });
  }

  async list(params: ProductListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Product>>> {
    return this.call<ListPage<Product>>({ method: 'GET', path: '/v1/products', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(params: ProductListParams = {}, options?: RequestOptions): AsyncGenerator<Product> {
    return this.paginate<Product>('/v1/products', { ...params }, options);
  }
}

export class Prices extends Resource {
  /** A price never changes. To change what a plan costs, create a new price and archive the old one. */
  async create(params: PriceCreateParams, options?: RequestOptions): Promise<WithResponse<Price>> {
    requireParams('params', params);
    return this.call<Price>({ method: 'POST', path: '/v1/prices', body: params, keyUse: 'keyed', expect: ['price'], ...opts(options) });
  }

  async retrieve(priceId: string, options?: RequestOptions): Promise<WithResponse<Price>> {
    return this.call<Price>({ method: 'GET', path: `/v1/prices/${pathId('priceId', priceId)}`, keyUse: 'read', expect: ['price'], ...opts(options) });
  }

  /** `{ active: false }` archives the price. Prices have no delete. */
  async update(priceId: string, params: PriceUpdateParams, options?: RequestOptions): Promise<WithResponse<Price>> {
    requireParams('params', params);
    return this.call<Price>({ method: 'PATCH', path: `/v1/prices/${pathId('priceId', priceId)}`, body: params, keyUse: 'unkeyed', expect: ['price'], ...opts(options) });
  }

  async list(params: PriceListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Price>>> {
    return this.call<ListPage<Price>>({ method: 'GET', path: '/v1/prices', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(params: PriceListParams = {}, options?: RequestOptions): AsyncGenerator<Price> {
    return this.paginate<Price>('/v1/prices', { ...params }, options);
  }

  /** What a promotion code would take off this price. Charges nothing, redeems nothing. */
  async previewDiscount(priceId: string, params: DiscountPreviewParams, options?: RequestOptions): Promise<WithResponse<DiscountPreview>> {
    requireParams('params', params);
    return this.call<DiscountPreview>({ method: 'POST', path: `/v1/prices/${pathId('priceId', priceId)}/discount_preview`, body: params, keyUse: 'unkeyed', readOnly: true, expect: ['discount_preview'], ...opts(options) });
  }
}

export class Coupons extends Resource {
  async create(params: CouponCreateParams, options?: RequestOptions): Promise<WithResponse<Coupon>> {
    requireParams('params', params);
    return this.call<Coupon>({ method: 'POST', path: '/v1/coupons', body: params, keyUse: 'keyed', expect: ['coupon'], ...opts(options) });
  }

  async retrieve(couponId: string, options?: RequestOptions): Promise<WithResponse<Coupon>> {
    return this.call<Coupon>({ method: 'GET', path: `/v1/coupons/${pathId('couponId', couponId)}`, keyUse: 'read', expect: ['coupon'], ...opts(options) });
  }

  async update(couponId: string, params: CouponUpdateParams, options?: RequestOptions): Promise<WithResponse<Coupon>> {
    requireParams('params', params);
    return this.call<Coupon>({ method: 'PATCH', path: `/v1/coupons/${pathId('couponId', couponId)}`, body: params, keyUse: 'unkeyed', expect: ['coupon'], ...opts(options) });
  }

  /** Stops new uses of the coupon and all its codes. */
  async delete(couponId: string, options?: RequestOptions): Promise<WithResponse<Deleted>> {
    return this.call<Deleted>({ method: 'DELETE', path: `/v1/coupons/${pathId('couponId', couponId)}`, keyUse: 'unkeyed', expect: ['coupon'], ...opts(options) });
  }

  async list(params: CouponListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<Coupon>>> {
    return this.call<ListPage<Coupon>>({ method: 'GET', path: '/v1/coupons', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(params: CouponListParams = {}, options?: RequestOptions): AsyncGenerator<Coupon> {
    return this.paginate<Coupon>('/v1/coupons', { ...params }, options);
  }
}

export class PromotionCodes extends Resource {
  async create(params: PromotionCodeCreateParams, options?: RequestOptions): Promise<WithResponse<PromotionCode>> {
    requireParams('params', params);
    return this.call<PromotionCode>({ method: 'POST', path: '/v1/promotion_codes', body: params, keyUse: 'keyed', expect: ['promotion_code'], ...opts(options) });
  }

  async retrieve(promotionCodeId: string, options?: RequestOptions): Promise<WithResponse<PromotionCode>> {
    return this.call<PromotionCode>({ method: 'GET', path: `/v1/promotion_codes/${pathId('promotionCodeId', promotionCodeId)}`, keyUse: 'read', expect: ['promotion_code'], ...opts(options) });
  }

  /** Only `active` and `metadata` change. Promotion codes have no delete. */
  async update(promotionCodeId: string, params: PromotionCodeUpdateParams, options?: RequestOptions): Promise<WithResponse<PromotionCode>> {
    requireParams('params', params);
    return this.call<PromotionCode>({ method: 'PATCH', path: `/v1/promotion_codes/${pathId('promotionCodeId', promotionCodeId)}`, body: params, keyUse: 'unkeyed', expect: ['promotion_code'], ...opts(options) });
  }

  async list(params: PromotionCodeListParams = {}, options?: RequestOptions): Promise<WithResponse<ListPage<PromotionCode>>> {
    return this.call<ListPage<PromotionCode>>({ method: 'GET', path: '/v1/promotion_codes', query: { ...params }, keyUse: 'read', expect: ['list'], ...opts(options) });
  }

  listAll(params: PromotionCodeListParams = {}, options?: RequestOptions): AsyncGenerator<PromotionCode> {
    return this.paginate<PromotionCode>('/v1/promotion_codes', { ...params }, options);
  }
}
