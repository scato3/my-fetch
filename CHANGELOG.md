# hsc-fetch

## 2.0.0

### Major Changes

- b0f1c32: Rewrite of the request pipeline. 1.1.x builds crashed on import, so upgrade from 1.1.x as soon as you can. See "Migrating from 1.x" in the README.

  - Fix: the published bundle threw `Cannot read properties of undefined (reading 'globalThis')` on import. Polyfills were removed and the build moved to tsup (about 14 KB instead of 200 KB).
  - Fix: `onRefreshToken` was never called on 401, and the retry reused the old token. A request that kept getting 401 recursed forever. Now there is one shared refresh, one retry with the new token, and `onRefreshTokenFailed` is called on failure.
  - Fix: retries after a timeout failed at once because they reused an aborted controller. Timers are now cleared.
  - Fix: non-JSON or empty error bodies, 204 responses with a JSON content type, FormData/Blob bodies, falsy bodies (`0`, `false`), `revalidate: 0`, duplicated lower/upper-case headers, `?` handling in URLs and `http`-prefixed relative paths.
  - Security: the token is only sent to relative URLs, the `baseUrl` origin and `tokenOrigins`. 1.x sent it to any absolute URL. Requests to other origins never trigger a refresh.
  - Fix: `timeout` now covers the whole attempt (`getToken`, hooks, fetch, body), so a hook that hangs can no longer hang the request. Waiting for a refresh is bounded too.
  - Fix: exceptions from `onSuccess`, `onError` and `onRefreshTokenFailed` are logged and no longer replace the request's result or error.
  - Fix: `timeout`, `retryDelay` and `retryCount` are validated (`retryCount: Infinity` used to retry forever, and timeouts above 2^31-1 ms fired immediately).
  - New: `tokenOrigins`, `HttpError`, `TimeoutError`, `RefreshTokenError`, `signal`, `retryOn`, `retryDelay` as a function, `Retry-After`, `responseType`, `fetchOptions`, instance-level `headers`/`timeout`/hooks/`onError`, `head`/`options`/`request`, named `Api` export and exported types.
  - Breaking: no token to other origins without `tokenOrigins`; errors are `HttpError`; POST/PATCH and 4xx are not retried by default; `onError` is called once per request; header keys in `config` are lower-case; Node.js 18+ is required.

## 1.1.4

### Patch Changes

- 45fa1d0: add changset
