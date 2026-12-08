import { describe, it, expect, vi, afterEach } from 'vitest';
import Api, { HttpError, RefreshTokenError, TimeoutError } from '../index';
import { createUrl } from '../core/request/url';
import { parseRetryAfter } from '../core/request/response';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const status = (code: number, headers?: Record<string, string>) => new Response(null, { status: code, headers });

type Handler = (url: string, init: RequestInit & { headers: Record<string, string> }) => Response | Promise<Response>;
const mockFetch = (handler: Handler) => {
  const f = vi.fn(handler);
  vi.stubGlobal('fetch', f);
  return f;
};
const headerOf = (f: ReturnType<typeof mockFetch>, call: number, name: string) =>
  (f.mock.calls[call][1].headers as Record<string, string>)[name];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('token refresh', () => {
  it('calls onRefreshToken on 401 and retries once with the new token', async () => {
    let token = 'old';
    const onRefreshToken = vi.fn(async () => {
      token = 'new';
    });
    const f = mockFetch((_, init) => (init.headers.authorization === 'Bearer new' ? json({ ok: 1 }) : status(401)));
    const api = new Api({ baseUrl: 'https://a.com', getToken: () => token, onRefreshToken });

    const res = await api.get({ url: '/x' });

    expect(res.data).toEqual({ ok: 1 });
    expect(onRefreshToken).toHaveBeenCalledTimes(1);
    expect(f).toHaveBeenCalledTimes(2);
    expect(headerOf(f, 1, 'authorization')).toBe('Bearer new');
  });

  it('stops after one refresh when the server keeps answering 401', async () => {
    const onRefreshTokenFailed = vi.fn();
    const f = mockFetch(() => status(401));
    const api = new Api({ baseUrl: 'https://a.com', getToken: () => 't', onRefreshToken: async () => {}, onRefreshTokenFailed });

    const error = await api.get({ url: 'https://a.com/x', retryCount: 3, retryDelay: 0 }).catch((e) => e);

    expect(error).toBeInstanceOf(HttpError);
    expect(error.status).toBe(401);
    expect(f).toHaveBeenCalledTimes(2);
    expect(onRefreshTokenFailed).toHaveBeenCalledTimes(1);
  });

  it('throws RefreshTokenError and calls onRefreshTokenFailed when the refresh fails', async () => {
    const onRefreshTokenFailed = vi.fn();
    const cause = new Error('refresh endpoint down');
    mockFetch(() => status(401));
    const api = new Api({
      baseUrl: 'https://a.com',
      getToken: () => 't',
      onRefreshToken: async () => {
        throw cause;
      },
      onRefreshTokenFailed,
    });

    const error = await api.get({ url: 'https://a.com/x' }).catch((e) => e);

    expect(error).toBeInstanceOf(RefreshTokenError);
    expect(error.cause).toBe(cause);
    expect(onRefreshTokenFailed).toHaveBeenCalledWith(cause);
  });

  it('shares one refresh between concurrent 401s', async () => {
    let token = 'old';
    const onRefreshToken = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      token = 'new';
    });
    mockFetch((_, init) => (init.headers.authorization === 'Bearer new' ? json({ ok: 1 }) : status(401)));
    const api = new Api({ baseUrl: 'https://a.com', getToken: () => token, onRefreshToken });

    const results = await Promise.all([1, 2, 3].map(() => api.get({ url: 'https://a.com/x' })));

    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(onRefreshToken).toHaveBeenCalledTimes(1);
  });

  it('skips the refresh when the token already changed since the request was sent', async () => {
    let token = 'old';
    const onRefreshToken = vi.fn();
    mockFetch((_, init) => {
      if (init.headers.authorization === 'Bearer old') {
        token = 'new'; // refreshed elsewhere while this request was in flight
        return status(401);
      }
      return json({ ok: 1 });
    });
    const api = new Api({ baseUrl: 'https://a.com', getToken: () => token, onRefreshToken });

    await expect(api.get({ url: 'https://a.com/x' })).resolves.toMatchObject({ status: 200 });
    expect(onRefreshToken).not.toHaveBeenCalled();
  });

  it('does not refresh without onRefreshToken or with useToken: false', async () => {
    const f = mockFetch(() => status(401));
    await expect(new Api({ baseUrl: 'https://a.com', getToken: () => 't' }).get({ url: '/x' })).rejects.toBeInstanceOf(HttpError);
    const onRefreshToken = vi.fn();
    await expect(
      new Api({ baseUrl: 'https://a.com', getToken: () => 't', onRefreshToken }).get({ url: 'https://a.com/x', useToken: false })
    ).rejects.toBeInstanceOf(HttpError);
    expect(onRefreshToken).not.toHaveBeenCalled();
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe('timeout and abort', () => {
  it('retries after a timeout with a fresh AbortController', async () => {
    let calls = 0;
    mockFetch((_, init) => {
      calls++;
      if (calls === 1) return new Promise<Response>(() => {});
      return init.signal?.aborted ? Promise.reject(new Error('stale signal')) : json({ ok: 1 });
    });

    const res = await new Api().get({ url: 'https://a.com/x', timeout: 20, retryCount: 1, retryDelay: 0 });

    expect(res.data).toEqual({ ok: 1 });
    expect(calls).toBe(2);
  });

  it('throws TimeoutError when every attempt times out', async () => {
    mockFetch(() => new Promise<Response>(() => {}));
    const error = await new Api().get({ url: 'https://a.com/x', timeout: 10 }).catch((e) => e);
    expect(error).toBeInstanceOf(TimeoutError);
    expect(error.timeout).toBe(10);
  });

  it('clears the timer after success, so the signal is never aborted later', async () => {
    const f = mockFetch(() => json({}));
    await new Api().get({ url: 'https://a.com/x', timeout: 10 });
    await new Promise((r) => setTimeout(r, 30));
    expect(f.mock.calls[0][1].signal?.aborted).toBe(false);
  });

  it('timeout: 0 disables the timeout', async () => {
    mockFetch(() => new Promise((r) => setTimeout(() => r(json({ ok: 1 })), 30)));
    await expect(new Api({ timeout: 5 }).get({ url: 'https://a.com/x', timeout: 0 })).resolves.toMatchObject({ status: 200 });
  });

  it('uses the instance default timeout', async () => {
    mockFetch(() => new Promise<Response>(() => {}));
    await expect(new Api({ timeout: 10 }).get({ url: 'https://a.com/x' })).rejects.toBeInstanceOf(TimeoutError);
  });

  it('rejects with AbortError when the caller aborts, and does not retry', async () => {
    const f = mockFetch(() => new Promise<Response>(() => {}));
    const controller = new AbortController();
    const promise = new Api().get({ url: 'https://a.com/x', signal: controller.signal, retryCount: 3, timeout: 0 });
    controller.abort();
    const error = await promise.catch((e) => e);
    expect(error.name).toBe('AbortError');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('stops waiting for a retry when the caller aborts during the delay', async () => {
    const f = mockFetch(() => status(503));
    const controller = new AbortController();
    const promise = new Api().get({ url: 'https://a.com/x', signal: controller.signal, retryCount: 3, retryDelay: 10_000 });
    setTimeout(() => controller.abort(), 20);
    const error = await promise.catch((e) => e);
    expect(error.name).toBe('AbortError');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('does not call fetch with an already aborted signal', async () => {
    const f = mockFetch(() => json({}));
    await expect(new Api().get({ url: 'https://a.com/x', signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(f).not.toHaveBeenCalled();
  });
});

describe('response parsing', () => {
  it('keeps the status of an error whose body is not JSON', async () => {
    mockFetch(() => new Response('<html>502</html>', { status: 502, statusText: 'Bad Gateway', headers: { 'content-type': 'text/html' } }));
    const error = await new Api().get({ url: 'https://a.com/x' }).catch((e) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error.status).toBe(502);
    expect(error.data).toBe('<html>502</html>');
    expect(error.message).toBe('Request failed with status code 502');
  });

  it('falls back to text when an error body claims JSON but is not', async () => {
    mockFetch(() => new Response('oops', { status: 500, headers: { 'content-type': 'application/json' } }));
    const error = await new Api().post({ url: 'https://a.com/x' }).catch((e) => e);
    expect(error.status).toBe(500);
    expect(error.data).toBe('oops');
  });

  it('exposes JSON error bodies on HttpError', async () => {
    mockFetch(() => json({ message: 'Not found', code: 'E404' }, 404));
    const error = await new Api().get({ url: 'https://a.com/x' }).catch((e) => e);
    expect(error.message).toBe('Not found');
    expect(error.data).toEqual({ message: 'Not found', code: 'E404' });
    expect(error.headers.get('content-type')).toBe('application/json');
  });

  it('returns null for 204 even with a JSON content type', async () => {
    mockFetch(() => new Response(null, { status: 204, headers: { 'content-type': 'application/json' } }));
    await expect(new Api().delete({ url: 'https://a.com/x' })).resolves.toMatchObject({ status: 204, data: null });
  });

  it('returns null for an empty 200 JSON body', async () => {
    mockFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    await expect(new Api().get({ url: 'https://a.com/x' })).resolves.toMatchObject({ data: null });
  });

  it('parses +json content types', async () => {
    mockFetch(() => new Response('{"title":"x"}', { status: 200, headers: { 'content-type': 'application/problem+json' } }));
    await expect(new Api().get({ url: 'https://a.com/x' })).resolves.toMatchObject({ data: { title: 'x' } });
  });

  it('supports responseType blob and text', async () => {
    mockFetch(() => new Response('abc', { headers: { 'content-type': 'application/json' } }));
    const blob = await new Api().get<Blob>({ url: 'https://a.com/x', responseType: 'blob' });
    expect(await blob.data.text()).toBe('abc');
    const text = await new Api().get({ url: 'https://a.com/x', responseType: 'text' });
    expect(text.data).toBe('abc');
  });
});

describe('retry policy', () => {
  it('does not retry 4xx', async () => {
    const f = mockFetch(() => json({ message: 'nf' }, 404));
    await expect(new Api().get({ url: 'https://a.com/x', retryCount: 3, retryDelay: 0 })).rejects.toThrow('nf');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('retries 503 for GET', async () => {
    let n = 0;
    const f = mockFetch(() => (++n < 3 ? status(503) : json({ ok: 1 })));
    await expect(new Api().get({ url: 'https://a.com/x', retryCount: 3, retryDelay: 0 })).resolves.toMatchObject({ data: { ok: 1 } });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('retries network errors for GET', async () => {
    let n = 0;
    mockFetch(() => (++n < 2 ? Promise.reject(new TypeError('fetch failed')) : json({ ok: 1 })));
    await expect(new Api().get({ url: 'https://a.com/x', retryCount: 1, retryDelay: 0 })).resolves.toMatchObject({ status: 200 });
  });

  it('does not retry POST by default, but retryOn can opt in', async () => {
    const f = mockFetch(() => status(503));
    await expect(new Api().post({ url: 'https://a.com/x', retryCount: 2, retryDelay: 0 })).rejects.toBeInstanceOf(HttpError);
    expect(f).toHaveBeenCalledTimes(1);

    await expect(
      new Api().post({ url: 'https://a.com/x', retryCount: 2, retryDelay: 0, retryOn: () => true })
    ).rejects.toBeInstanceOf(HttpError);
    expect(f).toHaveBeenCalledTimes(4);
  });

  it('calls onError once, after the last attempt', async () => {
    mockFetch(() => status(500));
    const onError = vi.fn();
    await new Api().get({ url: 'https://a.com/x', retryCount: 2, retryDelay: 0, onError }).catch(() => {});
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('passes the attempt number to a retryDelay function', async () => {
    mockFetch(() => status(500));
    const retryDelay = vi.fn(() => 0);
    await new Api().get({ url: 'https://a.com/x', retryCount: 2, retryDelay }).catch(() => {});
    expect(retryDelay.mock.calls).toEqual([[1], [2]]);
  });

  it('parses Retry-After', () => {
    expect(parseRetryAfter('2')).toBe(2000);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('nonsense')).toBeUndefined();
    expect(parseRetryAfter(new Date(Date.now() + 60_000).toUTCString())).toBeGreaterThan(50_000);
  });
});

describe('callbacks', () => {
  it('a throwing onSuccess is logged and does not change the result or resend', async () => {
    const f = mockFetch(() => json({ ok: 1 }));
    const onError = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      new Api().put({
        url: 'https://a.com/x',
        retryCount: 2,
        onError,
        onSuccess: () => {
          throw new Error('ui bug');
        },
      })
    ).resolves.toMatchObject({ data: { ok: 1 } });
    expect(f).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('[hsc-fetch] onSuccess callback threw:', expect.any(Error));
    log.mockRestore();
  });

  it('a throwing onError does not hide the request error', async () => {
    mockFetch(() => status(500));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = await new Api({ onError: () => Promise.reject(new Error('async bug')) })
      .get({
        url: 'https://a.com/x',
        onError: () => {
          throw new Error('callback bug');
        },
      })
      .catch((e) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error.status).toBe(500);
    await Promise.resolve();
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it('a throwing onRefreshTokenFailed does not hide the refresh error', async () => {
    mockFetch(() => status(401));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cause = new Error('refresh down');
    const api = new Api({
      baseUrl: 'https://a.com',
      getToken: () => 't',
      onRefreshToken: () => Promise.reject(cause),
      onRefreshTokenFailed: () => {
        throw new Error('redirect bug');
      },
    });
    const error = await api.get({ url: '/x' }).catch((e) => e);
    expect(error).toBeInstanceOf(RefreshTokenError);
    expect(error.cause).toBe(cause);
    log.mockRestore();
  });

  it('runs instance-level hooks, headers, fetchOptions and onError', async () => {
    const f = mockFetch(() => status(500));
    const beforeRequest = vi.fn((_: string, init: { headers: Record<string, string> }) => {
      init.headers['x-trace'] = 'abc';
    });
    const afterResponse = vi.fn();
    const onError = vi.fn();
    const api = new Api({
      headers: { 'X-App': 'web' },
      fetchOptions: { credentials: 'include' },
      beforeRequest,
      afterResponse,
      onError,
    });

    await api.get({ url: 'https://a.com/x' }).catch(() => {});

    const init = f.mock.calls[0][1];
    expect(init.headers).toMatchObject({ 'x-app': 'web', 'x-trace': 'abc' });
    expect(init.credentials).toBe('include');
    expect(afterResponse).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe('request building', () => {
  it('sends FormData as-is and lets fetch set the content type', async () => {
    const f = mockFetch(() => json({}));
    const fd = new FormData();
    fd.append('a', '1');
    await new Api().post({ url: 'https://a.com/x', body: fd });
    expect(f.mock.calls[0][1].body).toBe(fd);
    expect(headerOf(f, 0, 'content-type')).toBeUndefined();
  });

  it('sends falsy JSON bodies and omits null/undefined', async () => {
    const f = mockFetch(() => json({}));
    const api = new Api();
    await api.post({ url: 'https://a.com/x', body: 0 });
    await api.post({ url: 'https://a.com/x', body: false });
    await api.post({ url: 'https://a.com/x', body: null });
    expect(f.mock.calls.map((c) => c[1].body)).toEqual(['0', 'false', undefined]);
    expect(headerOf(f, 0, 'content-type')).toBe('application/json');
  });

  it('does not send Content-Type on GET', async () => {
    const f = mockFetch(() => json({}));
    await new Api().get({ url: 'https://a.com/x' });
    expect(headerOf(f, 0, 'content-type')).toBeUndefined();
  });

  it('merges headers case-insensitively', async () => {
    const f = mockFetch(() => json({}));
    await new Api({ getToken: () => 't' }).post({
      url: 'https://a.com/x',
      body: {},
      headers: { 'content-type': 'text/plain', Authorization: 'Custom x' },
    });
    expect(f.mock.calls[0][1].headers).toEqual({
      accept: 'application/json, text/plain, */*',
      'content-type': 'text/plain',
      authorization: 'Custom x',
    });
  });

  it('keeps revalidate: 0 and revalidate: false', async () => {
    const f = mockFetch(() => json({}));
    await new Api().get({ url: 'https://a.com/x', revalidate: 0 });
    await new Api().get({ url: 'https://a.com/x', revalidate: false, tags: ['t'] });
    expect((f.mock.calls[0][1] as { next?: unknown }).next).toEqual({ revalidate: 0 });
    expect((f.mock.calls[1][1] as { next?: unknown }).next).toEqual({ revalidate: false, tags: ['t'] });
  });

  it('cannot turn get() into another method', async () => {
    const f = mockFetch(() => json({}));
    // @ts-expect-error method is not an option of get()
    await new Api().get({ url: 'https://a.com/x', method: 'POST' });
    expect(f.mock.calls[0][1].method).toBe('GET');
  });
});

describe('createUrl edge cases', () => {
  const base = 'https://a.com';
  it.each([
    ['httpbin/get', undefined, 'https://a.com/httpbin/get'],
    ['/x?a=1', { b: 2 }, 'https://a.com/x?a=1&b=2'],
    ['/x', {}, 'https://a.com/x'],
    ['/x', { a: undefined, b: null, c: '' }, 'https://a.com/x'],
    ['//cdn.com/x', undefined, '//cdn.com/x'],
    ['/x#frag', { a: 1 }, 'https://a.com/x?a=1#frag'],
    ['/x?', { a: 1 }, 'https://a.com/x?a=1'],
    ['/x', { d: new Date(0) }, 'https://a.com/x?d=1970-01-01T00%3A00%3A00.000Z'],
  ])('%s + %j', (url, query, expected) => {
    expect(createUrl(url, query as never, base)).toBe(expected);
  });

  it('leaves relative URLs alone without a baseUrl', () => {
    expect(createUrl('/x', undefined, '')).toBe('/x');
  });
});

describe('token origin policy', () => {
  const api = (extra = {}) => new Api({ baseUrl: 'https://trusted.example/api', getToken: () => 'secret', ...extra });

  it.each([
    ['/x', 'Bearer secret'],
    ['https://trusted.example/other', 'Bearer secret'],
    ['https://other.example/x', undefined],
    ['//other.example/x', undefined],
    ['http://trusted.example/x', undefined], // other scheme
    ['https://trusted.example:8443/x', undefined], // other port
    ['https://trusted.example.evil.com/x', undefined],
  ])('%s -> %s', async (url, expected) => {
    const f = mockFetch(() => json({}));
    await api().get({ url });
    expect(headerOf(f, 0, 'authorization')).toBe(expected);
  });

  it('sends the token to tokenOrigins', async () => {
    const f = mockFetch(() => json({}));
    await api({ tokenOrigins: ['https://auth.example/'] }).get({ url: 'https://auth.example/me' });
    expect(headerOf(f, 0, 'authorization')).toBe('Bearer secret');
  });

  it('drops a config-level Authorization header for other origins', async () => {
    const f = mockFetch(() => json({}));
    await new Api({ baseUrl: 'https://trusted.example', headers: { Authorization: 'Basic abc' } }).get({ url: 'https://other.example/x' });
    expect(headerOf(f, 0, 'authorization')).toBeUndefined();
  });

  it('does not refresh on a 401 from another origin', async () => {
    mockFetch(() => status(401));
    const onRefreshToken = vi.fn();
    await expect(api({ onRefreshToken }).get({ url: 'https://other.example/x' })).rejects.toBeInstanceOf(HttpError);
    expect(onRefreshToken).not.toHaveBeenCalled();
  });

  it('sends no token to absolute URLs without a baseUrl', async () => {
    const f = mockFetch(() => json({}));
    await new Api({ getToken: () => 'secret' }).get({ url: 'https://any.example/x' });
    expect(headerOf(f, 0, 'authorization')).toBeUndefined();
  });

  it('rejects invalid tokenOrigins', () => {
    expect(() => new Api({ tokenOrigins: ['auth.example'] })).toThrow(TypeError);
  });
});

describe('timeout covers the whole attempt', () => {
  const never = () => new Promise<never>(() => {});

  it.each([
    ['config.beforeRequest', { beforeRequest: never }, {}],
    ['options.beforeRequest', {}, { beforeRequest: never }],
    ['config.afterResponse', { afterResponse: never }, {}],
    ['options.afterResponse', {}, { afterResponse: never }],
    ['getToken', { getToken: never }, {}],
  ])('%s that never settles', async (_, config, options) => {
    mockFetch(() => json({}));
    await expect(new Api(config).get({ url: '/x', timeout: 10, ...options })).rejects.toBeInstanceOf(TimeoutError);
  });

  it('a hung hook still honours abort', async () => {
    mockFetch(() => json({}));
    const controller = new AbortController();
    const promise = new Api({ beforeRequest: never }).get({ url: '/x', timeout: 0, signal: controller.signal });
    setTimeout(() => controller.abort(), 10);
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('stops waiting for a refresh that never finishes', async () => {
    mockFetch(() => status(401));
    const api = new Api({ baseUrl: 'https://a.com', getToken: () => 't', onRefreshToken: never });
    await expect(api.get({ url: '/x', timeout: 20 })).rejects.toBeInstanceOf(TimeoutError);
  });
});

describe('option validation', () => {
  it.each([
    [{ retryCount: Infinity }],
    [{ retryCount: -1 }],
    [{ retryCount: 1.5 }],
    [{ retryCount: 101 }],
    [{ timeout: NaN }],
    [{ timeout: -1 }],
    [{ timeout: 2 ** 31 }],
    [{ retryDelay: -5 }],
    [{ retryDelay: Infinity }],
  ])('%j is rejected before any request', async (options) => {
    const f = mockFetch(() => json({}));
    await expect(new Api().get({ url: '/x', ...options })).rejects.toBeInstanceOf(TypeError);
    expect(f).not.toHaveBeenCalled();
  });

  it('rejects an invalid retryDelay function result', async () => {
    const f = mockFetch(() => status(503));
    await expect(new Api().get({ url: '/x', retryCount: 1, retryDelay: () => NaN })).rejects.toBeInstanceOf(TypeError);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('rejects an invalid instance timeout', () => {
    expect(() => new Api({ timeout: -1 })).toThrow(TypeError);
  });
});
