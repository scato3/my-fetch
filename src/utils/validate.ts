// setTimeout overflows above this and fires immediately.
export const MAX_DELAY = 2_147_483_647;

export const assertNonNegative = (name: string, value: unknown, max = Number.MAX_SAFE_INTEGER): void => {
  if (value === undefined) return;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) {
    throw new TypeError(`hsc-fetch: ${name} must be a finite number between 0 and ${max}, got ${String(value)}`);
  }
};

export const assertInteger = (name: string, value: unknown, max: number): void => {
  assertNonNegative(name, value, max);
  if (value !== undefined && !Number.isInteger(value)) {
    throw new TypeError(`hsc-fetch: ${name} must be an integer, got ${String(value)}`);
  }
};

/**
 * Calls an observer callback (onSuccess, onError, onRefreshTokenFailed). Its exceptions,
 * sync or async, are logged and never change the outcome of the request.
 */
export const callObserver = <A extends unknown[]>(
  name: string,
  callback: ((...args: A) => unknown) | undefined,
  ...args: A
): void => {
  if (!callback) return;
  const report = (error: unknown) => console.error(`[hsc-fetch] ${name} callback threw:`, error);
  try {
    const result = callback(...args);
    if (result && typeof (result as Promise<unknown>).then === "function") {
      (result as Promise<unknown>).then(undefined, report);
    }
  } catch (error) {
    report(error);
  }
};
