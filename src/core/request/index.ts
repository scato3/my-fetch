import { HttpError, RefreshTokenError } from "../../errors";
import type {
  ApiConfig,
  ApiResponse,
  FetchOptions,
  NextFetchOptions,
  RequestInitWithNext,
} from "../../types";
import { createAuthorization, mergeHeaders } from "../../utils/headers";
import { isTokenAllowed, normalizeOrigins } from "../../utils/origin";
import type { TokenManager } from "../../utils/token";
import { MAX_DELAY, assertInteger, assertNonNegative, callObserver } from "../../utils/validate";
import { isStream, serializeBody, type SerializedBody } from "./body";
import { withDeadline } from "./deadline";
import { errorMessage, parseRetryAfter, readBody } from "./response";
import { abortError, defaultRetryOn, sleep } from "./retry";
import { createUrl } from "./url";

const DEFAULT_TIMEOUT = 5000;
const DEFAULT_RETRY_DELAY = 1000;
const MAX_RETRY_AFTER = 60_000;
const MAX_RETRY_COUNT = 100;
const DEFAULT_ACCEPT = "application/json, text/plain, */*";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyOptions = FetchOptions<any>;

/** Checks the numeric instance options; throws TypeError. */
export const validateConfig = (config: ApiConfig): string[] => {
  assertNonNegative("timeout", config.timeout, MAX_DELAY);
  return normalizeOrigins(config.tokenOrigins);
};

export class RequestHandler {
  private readonly tokenOrigins: string[];

  constructor(
    private readonly tokenManager: TokenManager,
    private readonly config: ApiConfig
  ) {
    this.tokenOrigins = validateConfig(config);
  }

  async execute<T>(options: FetchOptions<T>): Promise<ApiResponse<T>> {
    const { config } = this;
    let result: ApiResponse<T>;
    try {
      result = await this.run<T>(options);
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      // Observers can't replace the request's error with their own.
      callObserver("onError", options.onError, err);
      callObserver("onError", config.onError, err);
      throw err;
    }
    callObserver("onSuccess", options.onSuccess, result);
    return result;
  }

  private async run<T>(options: FetchOptions<T>): Promise<ApiResponse<T>> {
    const { config } = this;
    assertNonNegative("timeout", options.timeout, MAX_DELAY);
    assertInteger("retryCount", options.retryCount, MAX_RETRY_COUNT);
    if (typeof options.retryDelay !== "function") assertNonNegative("retryDelay", options.retryDelay, MAX_DELAY);

    const method = (options.method ?? "GET").toUpperCase();
    const url = createUrl(options.url, options.query, config.baseUrl);
    // Never send the token to an origin the user didn't trust, whatever useToken says.
    const useToken = (options.useToken ?? true) && isTokenAllowed(url, config.baseUrl, this.tokenOrigins);
    const timeout = options.timeout ?? config.timeout ?? DEFAULT_TIMEOUT;
    const retryCount = options.retryCount ?? 0;
    const retryOn = options.retryOn ?? defaultRetryOn;
    const { signal } = options;
    const serialized = serializeBody(options.body);
    // A stream can only be read once, so it can't be resent.
    const replayable = !isStream(serialized.body);

    let refreshed = false;
    let failures = 0;

    for (;;) {
      if (signal?.aborted) throw abortError(signal);
      const sent: { token?: string | null } = {};

      try {
        return await withDeadline(timeout, signal, (attemptSignal) =>
          this.attempt<T>(url, method, options, useToken, serialized, attemptSignal, sent)
        );
      } catch (error) {
        if (signal?.aborted) throw abortError(signal);

        const unauthorized = error instanceof HttpError && error.status === 401;
        if (unauthorized && useToken && config.onRefreshToken) {
          if (refreshed || !replayable) {
            if (refreshed) callObserver("onRefreshTokenFailed", config.onRefreshTokenFailed, error);
            throw error;
          }
          refreshed = true;
          // The refresh is shared, so it keeps running for other requests; this
          // request only stops waiting for it at its own timeout or abort.
          await withDeadline(timeout, signal, () => this.refresh(sent.token));
          continue; // the refresh retry does not use up retryCount
        }

        failures++;
        const context = {
          attempt: failures,
          method,
          error,
          response: error instanceof HttpError ? error.response : undefined,
        };
        if (failures > retryCount || !replayable || !retryOn(context)) throw error;

        await sleep(this.retryDelay(options, failures, error), signal);
      }
    }
  }

  /** One attempt: token, hooks, fetch and body, all inside the attempt's deadline. */
  private async attempt<T>(
    url: string,
    method: string,
    options: FetchOptions<T>,
    useToken: boolean,
    serialized: SerializedBody,
    signal: AbortSignal,
    sent: { token?: string | null }
  ): Promise<ApiResponse<T>> {
    const { config } = this;
    const token = useToken && config.getToken ? await config.getToken() : null;
    sent.token = token;
    const init = this.buildInit(method, options, useToken, token, serialized);
    init.signal = signal;

    await config.beforeRequest?.(url, init);
    await options.beforeRequest?.(url, init);

    const response = await fetch(url, init as RequestInit);

    await config.afterResponse?.(response);
    await options.afterResponse?.(response);

    const data = await readBody(response, method, options.responseType ?? "auto", response.ok);

    if (!response.ok) {
      throw new HttpError(errorMessage(data, response.status), response.status, response.statusText, data, response, init);
    }

    return {
      data: data as T,
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      config: init,
    };
  }

  private buildInit(
    method: string,
    options: AnyOptions,
    useToken: boolean,
    token: string | null | undefined,
    serialized: SerializedBody
  ): RequestInitWithNext {
    const { config } = this;
    const authorization = useToken
      ? createAuthorization(token, config.authorizationType === undefined ? "Bearer" : config.authorizationType)
      : undefined;

    const headers = mergeHeaders(
      { accept: DEFAULT_ACCEPT },
      serialized.contentType ? { "content-type": serialized.contentType } : undefined,
      config.headers,
      authorization ? { authorization } : undefined,
      options.headers
    );
    // No token for this request: drop an Authorization from config.headers too,
    // unless the request sets one itself.
    if (!useToken && !("authorization" in mergeHeaders(options.headers))) delete headers.authorization;

    const next: NextFetchOptions = {};
    if (options.revalidate !== undefined) next.revalidate = options.revalidate;
    if (options.tags) next.tags = options.tags;

    return {
      ...config.fetchOptions,
      ...options.fetchOptions,
      method,
      headers,
      ...(serialized.body !== undefined ? { body: serialized.body } : {}),
      ...(isStream(serialized.body) ? { duplex: "half" } : {}),
      ...(Object.keys(next).length ? { next } : {}),
    };
  }

  private async refresh(usedToken: string | null | undefined): Promise<void> {
    const { config } = this;
    // Another request may already have refreshed while this one was in flight.
    if (config.getToken) {
      const current = await config.getToken();
      if (current && current !== usedToken) return;
    }
    try {
      await this.tokenManager.handleRefresh(config.onRefreshToken, config.onRefreshTokenFailed);
    } catch (error) {
      throw new RefreshTokenError("Token refresh failed", error);
    }
  }

  private retryDelay(options: AnyOptions, attempt: number, error: unknown): number {
    const { retryDelay = DEFAULT_RETRY_DELAY } = options;
    const base = typeof retryDelay === "function" ? retryDelay(attempt) : retryDelay;
    assertNonNegative("retryDelay", base, MAX_DELAY);
    const retryAfter =
      error instanceof HttpError ? parseRetryAfter(error.headers.get("retry-after")) : undefined;
    return Math.max(base, Math.min(retryAfter ?? 0, MAX_RETRY_AFTER));
  }
}
