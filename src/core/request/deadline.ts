import { TimeoutError } from "../../errors";
import { abortError, isAbortError } from "./retry";

/**
 * Runs task with a signal that aborts after timeout ms (0 = never) or when the
 * caller's signal aborts. Rejects at that moment even if task ignores the signal
 * (a hook or getToken that never settles), so nothing can outlive the deadline.
 */
export const withDeadline = async <R>(
  timeout: number,
  callerSignal: AbortSignal | undefined,
  task: (signal: AbortSignal) => Promise<R>
): Promise<R> => {
  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => controller.abort();
  if (callerSignal?.aborted) controller.abort();
  callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

  const timer =
    timeout > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeout)
      : undefined;

  const aborted = new Promise<never>((_, reject) => {
    const fail = () =>
      reject(timedOut ? new TimeoutError(timeout) : abortError(callerSignal ?? controller.signal));
    if (controller.signal.aborted) fail();
    else controller.signal.addEventListener("abort", fail, { once: true });
  });

  try {
    return await Promise.race([task(controller.signal), aborted]);
  } catch (error) {
    if (timedOut && (isAbortError(error) || error instanceof TimeoutError)) throw new TimeoutError(timeout);
    throw error;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
};
