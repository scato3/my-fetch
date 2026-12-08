/**
 * Runs the client against real HTTP servers (node:http) instead of a mocked fetch:
 * real sockets, real timing, real redirects and real multipart encoding.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Api, { HttpError, TimeoutError } from '../index';

type Route = (req: IncomingMessage, res: ServerResponse, body: string, url: URL) => void;

const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => resolve(data));
  });

const send = (res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) => {
  const isJson = body !== undefined && typeof body !== 'string';
  res.writeHead(status, { ...(isJson ? { 'content-type': 'application/json' } : {}), ...headers });
  res.end(body === undefined ? undefined : isJson ? JSON.stringify(body) : body);
};

const startServer = async (routes: Record<string, Route>) => {
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const body = await readBody(req);
    const route = routes[url.pathname];
    if (route) route(req, res, body, url);
    else send(res, 404, { message: 'no route' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${port}` };
};

let main: Awaited<ReturnType<typeof startServer>>;
let other: Awaited<ReturnType<typeof startServer>>;
const hits = new Map<string, number>();
const hit = (key: string) => {
  const n = (hits.get(key) ?? 0) + 1;
  hits.set(key, n);
  return n;
};
let validToken = 'new';

const echo: Route = (req, res, body) =>
  send(res, 200, { method: req.method, headers: req.headers, body });

beforeAll(async () => {
  other = await startServer({ '/echo': echo });
  main = await startServer({
    '/echo': echo,
    '/auth': (req, res) =>
      req.headers.authorization === `Bearer ${validToken}` ? send(res, 200, { ok: true }) : send(res, 401, { message: 'expired' }),
    '/slow': (_req, res, _b, url) => {
      const timer = setTimeout(() => send(res, 200, { ok: true }), Number(url.searchParams.get('ms')));
      res.on('close', () => clearTimeout(timer));
    },
    '/flaky': (_req, res, _b, url) =>
      hit(url.search) <= Number(url.searchParams.get('fail')) ? send(res, 503, { message: 'busy' }) : send(res, 200, { ok: true }),
    '/retry-after': (_req, res, _b, url) =>
      hit(url.search) === 1 ? send(res, 429, { message: 'slow down' }, { 'retry-after': '1' }) : send(res, 200, { ok: true }),
    '/no-content': (_req, res) => send(res, 204, undefined, { 'content-type': 'application/json' }),
    '/html-error': (_req, res) => send(res, 502, '<html>bad gateway</html>', { 'content-type': 'text/html' }),
    '/redirect-other': (_req, res) => send(res, 302, undefined, { location: `${other.origin}/echo` }),
  });
});

afterAll(async () => {
  await Promise.all([main, other].map(({ server }) => new Promise((r) => server.close(r))));
});

beforeEach(() => {
  hits.clear();
  validToken = 'new';
});

describe('integration (real HTTP)', () => {
  it('sends JSON and query strings', async () => {
    const api = new Api({ baseUrl: main.origin });
    const { data } = await api.post<{ method: string; headers: Record<string, string>; body: string }>({
      url: '/echo',
      query: { q: 'a b', tags: ['x', 'y'] },
      body: { name: 'John' },
    });
    expect(data.method).toBe('POST');
    expect(data.headers['content-type']).toBe('application/json');
    expect(JSON.parse(data.body)).toEqual({ name: 'John' });
  });

  it('uploads FormData as multipart with a boundary', async () => {
    const form = new FormData();
    form.append('file', new Blob(['hello'], { type: 'text/plain' }), 'a.txt');
    const { data } = await new Api({ baseUrl: main.origin }).post<{ headers: Record<string, string>; body: string }>({
      url: '/echo',
      body: form,
    });
    expect(data.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(data.body).toContain('hello');
  });

  it('refreshes an expired token and resends once', async () => {
    let token = 'old';
    const onRefreshToken = vi.fn(async () => {
      token = 'new';
    });
    const api = new Api({ baseUrl: main.origin, getToken: () => token, onRefreshToken });
    const results = await Promise.all([1, 2, 3].map(() => api.get({ url: '/auth' })));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(onRefreshToken).toHaveBeenCalledTimes(1);
  });

  it('gives up after one refresh when the token stays invalid', async () => {
    validToken = 'never';
    const onRefreshTokenFailed = vi.fn();
    const api = new Api({ baseUrl: main.origin, getToken: () => 't', onRefreshToken: async () => {}, onRefreshTokenFailed });
    const error = await api.get({ url: '/auth' }).catch((e) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error.status).toBe(401);
    expect(error.data).toEqual({ message: 'expired' });
    expect(onRefreshTokenFailed).toHaveBeenCalledTimes(1);
  });

  it('sends the token only to the baseUrl origin', async () => {
    const api = new Api({ baseUrl: main.origin, getToken: () => 'secret' });
    const own = await api.get<{ headers: Record<string, string> }>({ url: '/echo' });
    const foreign = await api.get<{ headers: Record<string, string> }>({ url: `${other.origin}/echo` });
    expect(own.data.headers.authorization).toBe('Bearer secret');
    expect(foreign.data.headers.authorization).toBeUndefined();
  });

  it('sends the token to an allowed origin', async () => {
    const api = new Api({ baseUrl: main.origin, getToken: () => 'secret', tokenOrigins: [other.origin] });
    const res = await api.get<{ headers: Record<string, string> }>({ url: `${other.origin}/echo` });
    expect(res.data.headers.authorization).toBe('Bearer secret');
  });

  it('does not leak the token through a cross-origin redirect', async () => {
    const api = new Api({ baseUrl: main.origin, getToken: () => 'secret' });
    const res = await api.get<{ headers: Record<string, string> }>({ url: '/redirect-other' });
    expect(res.data.headers.authorization).toBeUndefined();
  });

  it('times out a slow response', async () => {
    const error = await new Api({ baseUrl: main.origin }).get({ url: '/slow', query: { ms: 500 }, timeout: 50 }).catch((e) => e);
    expect(error).toBeInstanceOf(TimeoutError);
  });

  it('aborts an in-flight request', async () => {
    const controller = new AbortController();
    const promise = new Api({ baseUrl: main.origin }).get({ url: '/slow', query: { ms: 500 }, signal: controller.signal });
    setTimeout(() => controller.abort(), 20);
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('retries 503 and succeeds', async () => {
    const res = await new Api({ baseUrl: main.origin }).get({ url: '/flaky', query: { fail: 2, id: 'a' }, retryCount: 2, retryDelay: 10 });
    expect(res.data).toEqual({ ok: true });
    expect(hits.get('?fail=2&id=a')).toBe(3);
  });

  it('waits for Retry-After', async () => {
    const started = Date.now();
    const res = await new Api({ baseUrl: main.origin }).get({ url: '/retry-after', query: { id: 'b' }, retryCount: 1, retryDelay: 0 });
    expect(res.status).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(950);
  });

  it('returns null for 204 and keeps non-JSON error bodies', async () => {
    const api = new Api({ baseUrl: main.origin });
    await expect(api.delete({ url: '/no-content' })).resolves.toMatchObject({ status: 204, data: null });
    const error = await api.get({ url: '/html-error' }).catch((e) => e);
    expect(error.status).toBe(502);
    expect(error.data).toBe('<html>bad gateway</html>');
  });
});
