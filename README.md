# hsc-fetch

A small, dependency-free HTTP client built on `fetch`, written in TypeScript.

- **Token refresh**: on `401` it calls your `onRefreshToken` once, even when many requests fail together, then resends the request once with the new token.
- **Token stays home**: the token is only sent to relative URLs, the `baseUrl` origin and origins you list in `tokenOrigins`.
- **Retries**: network errors, timeouts and `408/429/500/502/503/504` for idempotent methods, with `Retry-After` support. You can change the policy.
- **Timeouts and cancellation**: a per-attempt timeout that also covers `getToken` and hooks, plus your own `AbortSignal`.
- **Typed errors**: `HttpError` carries `status`, `data` and `headers`. `TimeoutError` and `RefreshTokenError` are separate classes.
- **Next.js**: `revalidate` and `tags` are passed to `fetch` as `next` options.
- Works in Node.js 18+ and modern browsers. Ships ESM and CJS, no polyfills.

## Installation

```bash
npm install hsc-fetch
```

## Usage

```ts
import Api, { HttpError } from "hsc-fetch";

const api = new Api({
  baseUrl: "https://api.example.com",
  getToken: () => localStorage.getItem("token"),
  onRefreshToken: async () => {
    const res = await fetch("/refresh-token", { method: "POST", credentials: "include" });
    if (!res.ok) throw new Error("refresh failed");
    const { token } = await res.json();
    localStorage.setItem("token", token);
  },
  onRefreshTokenFailed: () => {
    localStorage.removeItem("token");
    window.location.href = "/login";
  },
});

interface User { id: number; name: string }

try {
  const { data } = await api.get<User>({ url: "/users/1", query: { expand: ["team"] } });
  console.log(data.name);
} catch (error) {
  if (error instanceof HttpError && error.status === 404) {
    console.log("not found", error.data);
  }
}

await api.post<User, { name: string }>({ url: "/users", body: { name: "John" } });
```

CommonJS:

```js
const { Api } = require("hsc-fetch");
```

### Cancelling a request

```ts
const controller = new AbortController();
api.get({ url: "/search", query: { q }, signal: controller.signal });
controller.abort(); // rejects with an AbortError; aborted requests are never retried
```

### Uploading files

`FormData`, `Blob`, `ArrayBuffer`, `URLSearchParams`, `ReadableStream` and strings are sent as they are, and `fetch` sets the `Content-Type` (including the multipart boundary). Any other value is sent as JSON.

```ts
const form = new FormData();
form.append("file", file);
await api.post({ url: "/upload", body: form });
```

### Next.js

```ts
await api.get({ url: "/posts", revalidate: 60, tags: ["posts"] });
await api.get({ url: "/me", revalidate: 0 }); // no caching
```

## API

### `new Api(config?)`

```ts
interface ApiConfig {
  baseUrl?: string;
  headers?: HeadersInit;                       // sent with every request
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  onRefreshToken?: () => unknown;              // called on 401; throw to signal failure
  onRefreshTokenFailed?: (error: unknown) => void;
  tokenOrigins?: string[];                     // extra origins allowed to receive the token
  authorizationType?: "Bearer" | "Basic" | string | null; // default "Bearer"; null = raw token
  timeout?: number;                            // default 5000 ms
  fetchOptions?: Omit<RequestInit, "body" | "headers" | "method" | "signal">; // e.g. { credentials: "include" }
  beforeRequest?: (url, init) => void | Promise<void>;
  afterResponse?: (response) => void | Promise<void>;
  onError?: (error: Error) => void;
}
```

### Methods

`get`, `post`, `put`, `patch`, `delete`, `head`, `options` and `request` (any method). Each takes `FetchOptions` and returns `Promise<ApiResponse<T>>`.

```ts
interface FetchOptions<ResponseData, RequestBody> {
  url: string;                    // absolute URLs (https://, //cdn...) skip baseUrl
  method?: string;                // request() only
  body?: RequestBody;             // undefined/null = no body; see "Uploading files"
  query?: Record<string, string | number | boolean | Date | null | undefined | Array<...>>;
  headers?: HeadersInit;
  timeout?: number;               // per attempt; 0 disables (see "Timeouts")
  retryCount?: number;            // retries after the first attempt (default 0, max 100)
  retryDelay?: number | ((attempt: number) => number); // default 1000 ms
  retryOn?: (ctx: { attempt, method, error, response? }) => boolean;
  useToken?: boolean;             // default true; can only turn the token off
  signal?: AbortSignal;
  responseType?: "auto" | "json" | "text" | "blob" | "arrayBuffer"; // default "auto"
  revalidate?: number | false;    // Next.js
  tags?: string[];                // Next.js
  fetchOptions?: Omit<RequestInit, "body" | "headers" | "method" | "signal">; // credentials, cache, mode, ...
  beforeRequest?: (url, init) => void | Promise<void>;
  afterResponse?: (response: Response) => void | Promise<void>;
  onSuccess?: (response: ApiResponse<ResponseData>) => void;
  onError?: (error: Error) => void;
}

interface ApiResponse<T> {
  data: T;              // JSON, text, Blob, ArrayBuffer, or null for empty bodies
  status: number;
  statusText: string;
  headers: Headers;
  config: RequestInit;  // what was sent (headers as a lower-case plain object)
}
```

### Behaviour details

- **Where the token goes**: `Authorization` (from `getToken` or `config.headers`) is only sent to relative URLs, the `baseUrl` origin (or the page's origin when there is no `baseUrl`) and `tokenOrigins`. Origins compare scheme, host and port. A request to any other origin gets no token and never triggers a refresh, even with `useToken: true`. To authenticate such a request yourself, set `headers: { Authorization: ... }` on that request.
- **Timeouts**: `timeout` is the limit for one attempt, and covers `getToken`, `beforeRequest`, `fetch`, `afterResponse` and reading the body. A hook or `getToken` that never settles still ends in `TimeoutError`, and `signal` still aborts it. Waiting for a token refresh gets a new window of the same length. The refresh itself keeps running for other requests that share it. Retry delays are not counted.
- **Callbacks** (`onSuccess`, `onError`, `onRefreshTokenFailed`) only observe. If one throws or returns a rejected promise, the error is logged with `console.error` and the request still resolves or rejects with its own result. `onError` is called once, after the last attempt. Hooks (`beforeRequest`, `afterResponse`) are part of the request: if they throw, the request fails with that error.
- **Validation**: `timeout` and `retryDelay` must be finite numbers between 0 and 2147483647, and `retryCount` must be an integer between 0 and 100. Anything else throws a `TypeError` before a request is sent. An invalid `tokenOrigins` entry or instance `timeout` makes the constructor throw.

- **Headers** are merged case-insensitively in this order (later wins): `accept`, `content-type` for JSON bodies, `config.headers`, `authorization`, request `headers`. `Content-Type` is only set when there is a JSON body, so plain GETs do not trigger a CORS preflight.
- **Token refresh** happens at most once per request and does not count toward `retryCount`. If another request already changed the token while this one was in flight, the request is just resent without a new refresh. A second `401` calls `onRefreshTokenFailed` and rejects with the `HttpError`.
- **Retries**: by default only `GET`, `HEAD`, `OPTIONS`, `PUT` and `DELETE` are retried. Pass `retryOn: () => true` to retry a `POST` you know is safe to repeat. The delay is `max(retryDelay, Retry-After)`, with `Retry-After` capped at 60 s. Stream bodies are never resent.
- **Response body**: `204`/`205`/`304`, `HEAD` and empty bodies give `null`. `*/json` and `*+json` are parsed. An error body that can't be parsed is kept as text in `error.data`.

### Errors

| Class | When | Useful fields |
|---|---|---|
| `HttpError` | non-2xx response | `status`, `statusText`, `data`, `headers`, `response`, `config` |
| `TimeoutError` | an attempt exceeded `timeout` | `timeout` |
| `RefreshTokenError` | `onRefreshToken` threw | `cause` |
| `AbortError` (`name`) | your `signal` aborted | |
| `TypeError` | network failure (from `fetch`) | |

## Migrating from 1.x

1.1.x builds crash when imported; please upgrade.

- Errors are `HttpError` instead of a plain `Error`. The message is still the server's `message` field when there is one.
- The timeout error message is now `Request timed out after <ms>ms` (class `TimeoutError`).
- `POST` and `PATCH` are no longer retried by default, and neither are `4xx` responses. Use `retryOn` to opt back in.
- `onError` is called once per request, not once per attempt. `afterResponse` now runs for error responses too. Exceptions thrown by `onSuccess`/`onError` are logged instead of rejecting the request.
- The token is no longer sent to absolute URLs on other origins. Add them to `tokenOrigins` if they need it.
- `response.config.headers` uses lower-case keys.
- `Content-Type: application/json` is only sent with a JSON body.
- `body` values like `FormData` and strings are no longer passed through `JSON.stringify`. `0` and `false` are now sent.
- `get()` and the other method shortcuts ignore a `method` option.
- The polyfills (`core-js`, `whatwg-fetch`) were removed. Node.js 18+ is required.
- The ESM file is now `dist/index.js`. Import the package by name, not by path.

## License

MIT © Hyunsu Shin
