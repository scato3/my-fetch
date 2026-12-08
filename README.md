# hsc-fetch

A small, dependency-free HTTP client for TypeScript, built on `fetch`.

[![npm](https://img.shields.io/npm/v/hsc-fetch)](https://www.npmjs.com/package/hsc-fetch)

- **Token refresh**: on `401` it calls your `onRefreshToken` once, even when many requests fail together, and resends each request once with the new token.
- **The token only goes where you send it**: relative URLs, the `baseUrl` origin and origins you list in `tokenOrigins`.
- **Retries**: network errors, timeouts and `408/429/500/502/503/504` for idempotent methods, honouring `Retry-After`. You can change the policy.
- **Timeouts and cancellation**: a per-attempt timeout that also covers `getToken` and hooks, plus your own `AbortSignal`.
- **Typed errors**: `HttpError` carries `status`, `data` and `headers`. `TimeoutError` and `RefreshTokenError` are their own classes.
- **Next.js**: `revalidate` and `tags` are passed to `fetch` as `next` options.
- Node.js 18+ and modern browsers. ESM and CJS builds with type declarations, no polyfills, no dependencies.

## Contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [Guides](#guides): authentication, other origins, errors, retries, timeouts, uploads, Next.js, hooks
- [API reference](#api-reference)
- [Errors](#errors)
- [Migrating from 1.x](#migrating-from-1x)

## Installation

```bash
npm install hsc-fetch
```

## Quick start

```ts
import Api from "hsc-fetch";

const api = new Api({ baseUrl: "https://api.example.com" });

interface User {
  id: number;
  name: string;
}

const { data, status } = await api.get<User>({ url: "/users/1" });

await api.post<User, { name: string }>({
  url: "/users",
  body: { name: "John" }, // sent as JSON
});
```

CommonJS:

```js
const { Api } = require("hsc-fetch");
```

## Guides

### Authentication and token refresh

```ts
const api = new Api({
  baseUrl: "https://api.example.com",
  getToken: () => localStorage.getItem("token"),
  onRefreshToken: async () => {
    const res = await fetch("/auth/refresh", { method: "POST", credentials: "include" });
    if (!res.ok) throw new Error("refresh failed"); // throw to signal failure
    const { token } = await res.json();
    localStorage.setItem("token", token);
  },
  onRefreshTokenFailed: () => {
    localStorage.removeItem("token");
    window.location.href = "/login";
  },
});
```

- `getToken` is called before every attempt, so a resent request always uses the latest token.
- When requests get `401`, `onRefreshToken` runs once and they all wait for it. Each request is then resent once. This resend does not count toward `retryCount`.
- If `onRefreshToken` throws, the request rejects with `RefreshTokenError`. If the resent request is still `401`, it rejects with the `HttpError`. Both cases call `onRefreshTokenFailed`.
- `authorizationType` sets the prefix (`"Bearer"` by default). Use `null` to send the raw token.
- Pass `useToken: false` to skip the token for one request.

### Calling other origins

The token is sent only to:

1. relative URLs (`/users`),
2. the `baseUrl` origin, or the page's origin when there is no `baseUrl`,
3. origins listed in `tokenOrigins`.

An origin is scheme + host + port, so `http://api.example.com` and `https://api.example.com:8443` both count as other origins. A request to any other origin goes out without `Authorization`, even with `useToken: true` or an `Authorization` in `config.headers`. A `401` from such an origin never triggers a refresh.

```ts
const api = new Api({
  baseUrl: "https://api.example.com",
  getToken,
  tokenOrigins: ["https://files.example.com"], // also gets the token
});

await api.get({ url: "https://files.example.com/me" }); // token sent
await api.get({ url: "https://maps.thirdparty.com/geo" }); // no token

// Other credentials for a third party: set them on that request.
await api.get({
  url: "https://maps.thirdparty.com/geo",
  headers: { Authorization: `Key ${mapsKey}` },
});
```

### Handling errors

```ts
import { HttpError, TimeoutError } from "hsc-fetch";

try {
  await api.get({ url: "/users/1" });
} catch (error) {
  if (error instanceof HttpError) {
    error.status; // 404
    error.data; // parsed error body (JSON, or text if it isn't JSON)
    error.headers.get("x-request-id");
  } else if (error instanceof TimeoutError) {
    error.timeout; // ms
  } else if (error instanceof Error && error.name === "AbortError") {
    // cancelled by your signal
  }
}
```

`error.message` is the server's `message` (or `error`) field when the body has one. Otherwise it is `Request failed with status code <status>`.

### Retries

```ts
await api.get({
  url: "/reports",
  retryCount: 3,
  retryDelay: (attempt) => 2 ** attempt * 200, // 400, 800, 1600 ms
});

// POST is not retried by default. Opt in when repeating it is safe:
await api.post({
  url: "/orders",
  body: order,
  headers: { "Idempotency-Key": key },
  retryCount: 2,
  retryOn: ({ error }) => error instanceof HttpError && error.status === 503,
});
```

- By default, `GET`, `HEAD`, `OPTIONS`, `PUT` and `DELETE` are retried on network errors, timeouts and `408/429/500/502/503/504`. `4xx` responses are never retried by default.
- The wait is `max(retryDelay, Retry-After)`. `Retry-After` is capped at 60 s.
- Aborted requests and `ReadableStream` bodies are never retried.

### Timeouts and cancellation

```ts
const api = new Api({ baseUrl, timeout: 10_000 }); // default for every request (5000 if unset)

await api.get({ url: "/slow", timeout: 30_000 }); // per request; 0 disables it

const controller = new AbortController();
const pending = api.get({ url: "/search", query: { q }, signal: controller.signal });
controller.abort(); // pending rejects with an AbortError
```

`timeout` limits one attempt. It covers `getToken`, `beforeRequest`, `fetch`, `afterResponse` and reading the body, so a hook that hangs still ends in a `TimeoutError`. Waiting for a token refresh gets its own window of the same length, and retry delays are not counted.

### Request and response bodies

```ts
// FormData, Blob, ArrayBuffer, URLSearchParams, ReadableStream and strings are sent as-is,
// and fetch sets Content-Type (including the multipart boundary).
const form = new FormData();
form.append("file", file);
await api.post({ url: "/upload", body: form });

// Anything else is sent as JSON. undefined and null send no body.
await api.patch({ url: "/settings", body: { theme: "dark" } });

// Downloads
const { data: blob } = await api.get<Blob>({ url: "/report.pdf", responseType: "blob" });
```

With `responseType: "auto"` (the default), `*/json` and `*+json` bodies are parsed and other bodies are returned as text. `204`, `205`, `304`, `HEAD` and empty bodies give `null`.

### Next.js

```ts
await api.get({ url: "/posts", revalidate: 60, tags: ["posts"] });
await api.get({ url: "/me", revalidate: 0 }); // never cached
await api.get({ url: "/config", fetchOptions: { cache: "force-cache" } });
```

### Hooks and shared settings

```ts
const api = new Api({
  baseUrl,
  headers: { "X-Client": "web" }, // every request
  fetchOptions: { credentials: "include" }, // every request
  beforeRequest: (url, init) => {
    init.headers["x-request-id"] = crypto.randomUUID();
  },
  afterResponse: (response) => {
    if (response.status >= 500) reportToMonitoring(response);
  },
  onError: (error) => logger.warn(error), // once per failed request
});
```

There are two kinds of callbacks:

- **Hooks** (`beforeRequest`, `afterResponse`) run on every attempt and are part of the request. If one throws, the request fails with that error.
- **Observers** (`onSuccess`, `onError`, `onRefreshTokenFailed`) only watch. If one throws, the error is logged with `console.error` and the request still resolves or rejects with its own result. `onError` runs once, after the last attempt.

Instance hooks run before per-request hooks.

## API reference

### `new Api(config?)`

| Option | Type | Default | |
|---|---|---|---|
| `baseUrl` | `string` | | Prefix for relative URLs |
| `headers` | `HeadersInit` | | Sent with every request |
| `getToken` | `() => string \| null \| undefined \| Promise<…>` | | Called before every attempt |
| `authorizationType` | `string \| null` | `"Bearer"` | `null` sends the raw token |
| `tokenOrigins` | `string[]` | `[]` | Extra origins that receive the token |
| `onRefreshToken` | `() => unknown` | | Called on `401`; throw to fail |
| `onRefreshTokenFailed` | `(error) => void` | | Observer |
| `timeout` | `number` (ms) | `5000` | Default per-attempt timeout |
| `fetchOptions` | `RequestInit` without `body/headers/method/signal` | | e.g. `credentials`, `cache`, `mode` |
| `beforeRequest` | `(url, init) => void \| Promise<void>` | | Hook |
| `afterResponse` | `(response) => void \| Promise<void>` | | Hook |
| `onError` | `(error) => void` | | Observer |

The constructor throws a `TypeError` if `timeout` or a `tokenOrigins` entry is invalid.

### Methods

`get`, `post`, `put`, `patch`, `delete`, `head`, `options`, and `request` (takes a `method`, default `GET`). All return `Promise<ApiResponse<ResponseData>>`. Their type parameters are `<ResponseData, RequestBody>`. `getConfig()` returns a copy of the configuration.

### Request options

| Option | Type | Default | |
|---|---|---|---|
| `url` | `string` | required | Absolute URLs (`https://…`, `//…`) ignore `baseUrl` |
| `method` | `string` | `"GET"` | `request()` only |
| `body` | `RequestBody` | | See [bodies](#request-and-response-bodies) |
| `query` | `Record<string, string \| number \| boolean \| Date \| null \| undefined \| array>` | | `null`, `undefined` and `""` are skipped, arrays repeat the key, dates use ISO strings |
| `headers` | `HeadersInit` | | Overrides everything else |
| `timeout` | `number` (ms) | instance `timeout` | `0` disables |
| `retryCount` | `number` | `0` | Integer, 0–100 |
| `retryDelay` | `number \| (attempt) => number` | `1000` | |
| `retryOn` | `({ attempt, method, error, response }) => boolean` | see [retries](#retries) | |
| `useToken` | `boolean` | `true` | Can only turn the token off |
| `signal` | `AbortSignal` | | |
| `responseType` | `"auto" \| "json" \| "text" \| "blob" \| "arrayBuffer"` | `"auto"` | |
| `revalidate` | `number \| false` | | Next.js |
| `tags` | `string[]` | | Next.js |
| `fetchOptions` | `RequestInit` without `body/headers/method/signal` | | Merged over the instance's |
| `beforeRequest`, `afterResponse` | | | Hooks |
| `onSuccess`, `onError` | | | Observers |

`timeout` and `retryDelay` must be finite numbers from 0 to 2147483647. Invalid options reject with a `TypeError` before anything is sent.

### Response

```ts
interface ApiResponse<T> {
  data: T; // see "Request and response bodies"
  status: number;
  statusText: string;
  headers: Headers;
  config: RequestInitWithNext; // what was sent; headers as a plain object with lower-case keys
}
```

### Headers

Headers are merged case-insensitively, later sources winning:

1. `accept: application/json, text/plain, */*`
2. `content-type: application/json`, only when the body is sent as JSON
3. `config.headers`
4. `authorization` from `getToken`
5. the request's `headers`

Plain `GET` requests carry no `Content-Type`, so they don't trigger a CORS preflight.

## Errors

| Error | When | Fields |
|---|---|---|
| `HttpError` | The response status is not 2xx | `status`, `statusText`, `data`, `headers`, `response`, `config` |
| `TimeoutError` | An attempt, or the wait for a refresh, ran past `timeout` | `timeout` |
| `RefreshTokenError` | `onRefreshToken` threw | `cause` |
| `Error` named `AbortError` | Your `signal` aborted (or `signal.reason` if it is an `Error`) | |
| `TypeError` | Network failure (from `fetch`), or an invalid option | |

`isHttpError(error)` is a type guard for `HttpError`.

## Migrating from 1.x

The 1.1.x builds throw when imported, so please upgrade.

- **The token is only sent to relative URLs, the `baseUrl` origin and `tokenOrigins`.** 1.x sent it to every absolute URL.
- Errors are `HttpError`, `TimeoutError` and `RefreshTokenError` instead of plain `Error`. `HttpError.message` is still the server's `message` when there is one. The timeout message is now `Request timed out after <ms>ms`.
- `POST`, `PATCH` and `4xx` responses are no longer retried by default. Use `retryOn` to opt in.
- `onError` runs once per request instead of once per attempt. `afterResponse` also runs for error responses. Exceptions from `onSuccess` and `onError` are logged instead of rejecting the request.
- `Content-Type: application/json` is only sent with a JSON body. `FormData`, strings and other `BodyInit` values are no longer passed through `JSON.stringify`. `0` and `false` are sent.
- `response.config.headers` uses lower-case keys.
- `get()` and the other shortcuts ignore a `method` option.
- `timeout`, `retryCount` and `retryDelay` are validated.
- The polyfills (`core-js`, `whatwg-fetch`) are gone, and Node.js 18+ is required. The ESM file is now `dist/index.js`, so import the package by name, not by file path.

## License

MIT © Hyunsu Shin
