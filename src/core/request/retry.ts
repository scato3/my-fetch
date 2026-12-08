import { HttpError, TimeoutError } from "../../errors";
import type { RetryContext } from "../../types";

const IDEMPOTENT_METHODS = ["GET", "HEAD", "OPTIONS", "PUT", "DELETE"];
const RETRYABLE_STATUS = [408, 429, 500, 502, 503, 504];

export const isAbortError = (error: unknown): boolean =>
  error instanceof Error && error.name === "AbortError";

/** fetch rejects with a TypeError when the network fails. */
const isNetworkError = (error: unknown): boolean =>
  error instanceof TypeError && !isAbortError(error);

export const defaultRetryOn = ({ method, error }: RetryContext): boolean => {
  if (!IDEMPOTENT_METHODS.includes(method)) return false;
  if (error instanceof HttpError) return RETRYABLE_STATUS.includes(error.status);
  return error instanceof TimeoutError || isNetworkError(error);
};

export const abortError = (signal: AbortSignal): Error => {
  const reason: unknown = (signal as AbortSignal & { reason?: unknown }).reason;
  if (reason instanceof Error) return reason;
  const error = new Error("The request was aborted");
  error.name = "AbortError";
  return error;
};

/** setTimeout that rejects as soon as signal aborts. */
export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError(signal!));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
