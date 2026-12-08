/** Next.js fetch extension (ISR / on-demand revalidation). */
export interface NextFetchOptions {
  revalidate?: number | false;
  tags?: string[];
}

export type QueryValue = string | number | boolean | null | undefined | Date;
export type Query = Record<string, QueryValue | QueryValue[]>;

/** How to read the response body. "auto" picks JSON or text from Content-Type. */
export type ResponseType = "auto" | "json" | "text" | "blob" | "arrayBuffer";

/** The fetch init actually sent (headers normalised to a plain object). */
export type RequestInitWithNext = Omit<RequestInit, "headers"> & {
  headers: Record<string, string>;
  next?: NextFetchOptions;
};

export interface ApiResponse<T = unknown> {
  data: T;
  status: number;
  statusText: string;
  headers: Headers;
  config: RequestInitWithNext;
}

export interface RetryContext {
  /** 1-based number of the attempt that just failed. */
  attempt: number;
  method: string;
  error: unknown;
  /** Present when the server answered (HttpError). */
  response?: Response;
}

export interface RequestHooks {
  /** Runs before every attempt. May mutate init (e.g. add headers). */
  beforeRequest?: (url: string, init: RequestInitWithNext) => void | Promise<void>;
  /** Runs for every response received, successful or not. */
  afterResponse?: (response: Response) => void | Promise<void>;
}

export interface FetchOptions<ResponseData = unknown, RequestBody = unknown>
  extends RequestHooks {
  url: string;
  method?: string;
  /**
   * undefined and null send no body. FormData, Blob, ArrayBuffer(View), URLSearchParams,
   * ReadableStream and strings are sent as-is. Anything else is sent as JSON.
   */
  body?: RequestBody;
  query?: Query;
  headers?: HeadersInit;
  /**
   * Time limit in ms for each attempt (default 5000, 0 = none). It covers getToken, the hooks,
   * fetch and reading the body; waiting for a token refresh gets its own window of the same length.
   * Retry delays are not included.
   */
  timeout?: number;
  /** Number of retries after the first attempt (default 0, at most 100). */
  retryCount?: number;
  /** Delay before a retry in ms, or a function of the attempt number. Retry-After is honoured when larger. */
  retryDelay?: number | ((attempt: number) => number);
  /**
   * Decide whether to retry. Default: network errors, timeouts and 408/429/500/502/503/504,
   * only for idempotent methods (GET, HEAD, OPTIONS, PUT, DELETE).
   */
  retryOn?: (context: RetryContext) => boolean;
  /**
   * Send the Authorization header and refresh on 401 (default true). Only applies to relative
   * URLs, the baseUrl origin and tokenOrigins; other origins never get the token.
   */
  useToken?: boolean;
  /** Cancel the request. Aborting never triggers a retry. */
  signal?: AbortSignal;
  responseType?: ResponseType;
  revalidate?: number | false;
  tags?: string[];
  /** Extra fetch init (credentials, cache, mode, ...). */
  fetchOptions?: Omit<RequestInit, "body" | "headers" | "method" | "signal">;
  /** Observer: exceptions it throws are logged and do not change the result. */
  onSuccess?: (response: ApiResponse<ResponseData>) => void;
  /** Observer: called once, after the last attempt. Exceptions it throws are logged; the request error is still thrown. */
  onError?: (error: Error) => void;
}

export interface ApiConfig extends RequestHooks {
  baseUrl?: string;
  /** Headers sent with every request. */
  headers?: HeadersInit;
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /**
   * Other origins that may receive the token, e.g. ["https://auth.example.com"].
   * The baseUrl origin is always allowed.
   */
  tokenOrigins?: string[];
  /** Called once on 401 (concurrent 401s share one call). The request is then retried once with a fresh token. */
  onRefreshToken?: () => unknown | Promise<unknown>;
  /** Observer: called when onRefreshToken throws or the retried request is still 401. */
  onRefreshTokenFailed?: (error: unknown) => void;
  /** Prefix for the token, e.g. "Bearer". null sends the raw token. Default "Bearer". */
  authorizationType?: "Bearer" | "Basic" | (string & {}) | null;
  /** Default timeout in ms (default 5000). */
  timeout?: number;
  /** Default extra fetch init for every request. */
  fetchOptions?: Omit<RequestInit, "body" | "headers" | "method" | "signal">;
  /** Called for every failed request. */
  onError?: (error: Error) => void;
}
