import type { RequestInitWithNext } from "./types";

/** The server answered with a non-2xx status. */
export class HttpError<T = unknown> extends Error {
  readonly name = "HttpError";
  constructor(
    message: string,
    readonly status: number,
    readonly statusText: string,
    readonly data: T,
    readonly response: Response,
    readonly config: RequestInitWithNext
  ) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
  }

  get headers(): Headers {
    return this.response.headers;
  }
}

/** The attempt took longer than `timeout`. */
export class TimeoutError extends Error {
  readonly name = "TimeoutError";
  constructor(readonly timeout: number) {
    super(`Request timed out after ${timeout}ms`);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** onRefreshToken threw, or the request was still unauthorized after refreshing. */
export class RefreshTokenError extends Error {
  readonly name = "RefreshTokenError";
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export const isHttpError = (e: unknown): e is HttpError => e instanceof HttpError;
