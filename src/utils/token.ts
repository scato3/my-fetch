import { callObserver } from "./validate";

/**
 * Runs at most one refresh at a time. Callers that hit 401 while a refresh is
 * in flight wait for the same result instead of starting another one.
 */
export class TokenManager {
  private pending: Promise<void> | null = null;

  handleRefresh(
    onRefreshToken?: () => unknown | Promise<unknown>,
    onRefreshTokenFailed?: (error: unknown) => void
  ): Promise<void> {
    if (this.pending) return this.pending;
    const run = (async () => {
      try {
        await onRefreshToken?.();
      } catch (error) {
        callObserver("onRefreshTokenFailed", onRefreshTokenFailed, error);
        throw error;
      }
    })().finally(() => {
      this.pending = null;
    });
    this.pending = run;
    return run;
  }
}
