import { InvalidRequestError, MonetizePayError, OutcomeUnknownError, PermissionError } from '../errors.js';
import type { Call, HttpClient, LastResponse, RequestOptions } from '../http.js';
import type { ListPage } from '../types.js';

/** Every returned object carries this, not enumerable (it is not part of the object's JSON). */
export type WithResponse<T> = T & { readonly lastResponse: LastResponse };

const ID_PATTERN = /^[A-Za-z0-9_]{1,40}$/;

/** @internal An id that goes into a path: opaque, at most 40 letters, digits and underscores. */
export function pathId(param: string, value: unknown): string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new InvalidRequestError({
      message: `${param} must be an id (letters, digits and underscores, at most 40).`,
      type: 'invalid_request',
      code: 'parameter_invalid',
      param,
    });
  }
  return value;
}

/** @internal */
export function requireParams(param: string, value: unknown): void {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new InvalidRequestError({
      message: `${param} must be an object.`,
      type: 'invalid_request',
      code: 'parameter_invalid',
      param,
    });
  }
}

export abstract class Resource {
  readonly #http: HttpClient;
  readonly #livemode: boolean;

  /** @internal */
  constructor(http: HttpClient, livemode: boolean) {
    this.#http = http;
    this.#livemode = livemode;
  }

  /** @internal */
  protected async call<T>(call: Call): Promise<WithResponse<T>> {
    const { data, lastResponse } = await this.#http.request<T>(call);
    if (data === null || typeof data !== 'object') {
      const init = {
        message: 'The answer is not an object.',
        type: 'response_invalid',
        code: 'response_invalid',
        statusCode: lastResponse.statusCode,
        requestId: lastResponse.requestId,
        idempotencyKey: lastResponse.idempotencyKey,
      };
      // A write answered with something unreadable may still have been acted on.
      throw call.method === 'GET'
        ? new MonetizePayError(init)
        : new OutcomeUnknownError({ ...init, platformReference: call.platformReference ?? null });
    }
    Object.defineProperty(data, 'lastResponse', { value: lastResponse, enumerable: false });
    return data as WithResponse<T>;
  }

  /** @internal */
  protected async *paginate<T>(path: string, query: Record<string, unknown>, options?: RequestOptions): AsyncGenerator<T> {
    let cursor: unknown = query.cursor;
    let startingAfter: unknown = query.starting_after;
    for (;;) {
      const page = await this.call<ListPage<T>>({
        method: 'GET',
        path,
        query: { ...query, cursor, starting_after: startingAfter },
        keyUse: 'read',
        ...(options ? { options } : {}),
      });
      if (page.object !== 'list' || !Array.isArray(page.data)) {
        throw new MonetizePayError({ message: 'The answer is not a list.', type: 'response_invalid', code: 'response_invalid' });
      }
      for (const item of page.data) yield item;
      if (!page.has_more) return;
      if (typeof page.next_cursor !== 'string' || !page.next_cursor) {
        throw new MonetizePayError({
          message: 'The list says it has more but gives no next_cursor.',
          type: 'response_invalid',
          code: 'response_invalid',
        });
      }
      cursor = page.next_cursor;
      startingAfter = undefined;
    }
  }

  /** @internal Test-only routes refuse a live key before anything is sent. */
  protected testOnly(what: string): void {
    if (this.#livemode) {
      throw new PermissionError({
        message: `${what} works only with a test key (zp_test_...). Nothing was sent.`,
        type: 'permission',
        code: 'live_mode_unavailable',
      });
    }
  }
}

/** @internal Leave `options` out of a call when the caller gave none. */
export function opts(options: RequestOptions | undefined): { options?: RequestOptions } {
  return options ? { options } : {};
}
