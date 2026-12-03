import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { next, rewrite, waitUntil } from '@vercel/functions';
import { clientAddress, createApp, MAX_BODY_BYTES, routePattern, routeTable, settlePending, type Route } from './app';
import { request as httpRequest } from 'node:http';
import { routeFiles, routePath, routesSource } from './build.mjs';

const dist = mkdtempSync(join(tmpdir(), 'wassel-dist-'));
mkdirSync(join(dist, 'assets'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>app</title>');
writeFileSync(join(dist, 'assets', 'index-abc.js'), 'console.log(1)');
writeFileSync(join(dist, 'assets', 'index-abc.js.gz'), gzipSync('console.log(1)'));
writeFileSync(join(dist, 'sw.js'), 'self');
writeFileSync(join(dist, '..', 'secret.txt'), 'outside dist');

let finished = false;
const edge = (body: (req: Request) => Response | Promise<Response>) => async () => ({ default: body, config: { runtime: 'edge' } });
const routes: Route[] = [
  { path: '/api/echo', load: edge(async req => Response.json({ method: req.method, body: await req.text(), ip: req.headers.get('x-real-ip'), country: req.headers.get('x-vercel-ip-country') })) },
  { path: '/api/files/[id]', load: edge(req => Response.json({ dynamic: new URL(req.url).pathname })) },
  { path: '/api/files/list', load: edge(() => Response.json({ static: true })) },
  { path: '/api/site', load: edge(req => Response.json({ site: new URL(req.url).searchParams.get('path') })) },
  { path: '/api/later', load: edge(() => { waitUntil(new Promise(resolve => setTimeout(() => { finished = true; resolve(null); }, 30))); return new Response('sent'); }) },
  { path: '/api/cookies', load: edge(() => { const headers = new Headers(); headers.append('Set-Cookie', 'a=1'); headers.append('Set-Cookie', 'b=2'); return new Response(null, { status: 204, headers }); }) },
  { path: '/api/node', load: async () => ({ default: (req: IncomingMessage, res: ServerResponse) => { res.setHeader('Content-Type', 'text/plain'); res.end(`node ${req.url}`); } }) },
  { path: '/api/broken', load: async () => { throw new Error('missing module'); } },
  { path: '/api/body-fails', load: edge(() => new Response(new ReadableStream({ pull() { throw new Error('body failed'); } }), { headers: { 'Content-Length': '99' } })) },
];
function middleware(request: Request): Response {
  const url = new URL(request.url);
  if (url.pathname === '/blocked') return new Response('no', { status: 451 });
  if (url.pathname.startsWith('/page/')) return rewrite(new URL(`/api/site?path=${url.pathname.slice(6)}`, url));
  if (url.pathname === '/elsewhere') return rewrite('https://evil.example/api/echo');
  return next();
}

let server: Server;
let base = '';
beforeAll(async () => {
  const app = createApp({ routes, middleware, matcher: ['/((?!assets/).*)'], distDir: dist, behindLoadBalancer: true });
  server = createServer((req, res) => { void app(req, res); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => { server.close(); rmSync(dist, { recursive: true, force: true }); rmSync(join(dist, '..', 'secret.txt'), { force: true }); });

describe('the Cloud Run app server', () => {
  it('matches routes as Vercel does: a fixed name before a [segment]', () => {
    expect(routePattern('/api/files/[id]').test('/api/files/abc')).toBe(true);
    expect(routePattern('/api/files/[id]').test('/api/files/abc/more')).toBe(false);
    expect(routePattern('/api/version').test('/api/version/')).toBe(true);
    expect(routeTable(routes).findIndex(r => r.route.path === '/api/files/list')).toBeLessThan(routeTable(routes).findIndex(r => r.route.path === '/api/files/[id]'));
  });

  it('runs Web and Node handlers, with dynamic segments and a body', async () => {
    expect(await (await fetch(`${base}/api/files/list`)).json()).toEqual({ static: true });
    expect(await (await fetch(`${base}/api/files/x1`)).json()).toEqual({ dynamic: '/api/files/x1' });
    expect(await (await fetch(`${base}/api/echo`, { method: 'POST', body: 'hello' })).json()).toMatchObject({ method: 'POST', body: 'hello' });
    expect(await (await fetch(`${base}/api/node?x=1`)).text()).toBe('node /api/node?x=1');
  });

  it('follows the middleware: its answer, next() and a same-origin rewrite only', async () => {
    expect((await fetch(`${base}/blocked`)).status).toBe(451);
    expect(await (await fetch(`${base}/page/about`)).json()).toEqual({ site: 'about' });
    expect((await fetch(`${base}/elsewhere`)).status).toBe(500);
  });

  it('takes the caller\'s address and country from the load balancer only', async () => {
    const answer = await (await fetch(`${base}/api/echo`, { headers: { 'x-forwarded-for': '6.6.6.6, 1.2.3.4, 35.0.0.1', 'x-client-region': 'sa', 'x-vercel-ip-country': 'US' } })).json();
    expect(answer).toMatchObject({ ip: '1.2.3.4', country: 'SA' });
    const spoofed = await (await fetch(`${base}/api/echo`, { headers: { 'x-vercel-ip-country': 'US', 'x-real-ip': '6.6.6.6' } })).json();
    expect(spoofed.country).toBeNull();
    expect(spoofed.ip).not.toBe('6.6.6.6');
    expect(clientAddress({ headers: {}, socket: { remoteAddress: '10.0.0.9' } } as unknown as IncomingMessage, false)).toBe('10.0.0.9');
  });

  it('keeps every cookie and finishes waitUntil work after answering', async () => {
    const res = await fetch(`${base}/api/cookies`);
    expect(res.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
    finished = false;
    expect(await (await fetch(`${base}/api/later`)).text()).toBe('sent');
    await settlePending(1000);
    expect(finished).toBe(true);
  });

  it('serves the built files, the single-page app, and nothing outside dist', async () => {
    const asset = await fetch(`${base}/assets/index-abc.js`, { headers: { 'accept-encoding': 'gzip' } });
    expect(asset.headers.get('cache-control')).toContain('immutable');
    expect(await asset.text()).toBe('console.log(1)');
    expect((await fetch(`${base}/sw.js`)).headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate');
    expect(await (await fetch(`${base}/settings/plan`)).text()).toContain('<title>app</title>');
    expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
    expect((await fetch(`${base}/api/unknown`)).status).toBe(404);
    expect(await (await fetch(`${base}/..%2fsecret.txt`)).text()).not.toContain('outside dist');
    expect((await fetch(`${base}/api/broken`)).status).toBe(500);
    // A body that fails before any byte is logged and answered 500, never a silent reset.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await fetch(`${base}/api/body-fails`);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: 'Internal error' });
    expect(logged).toHaveBeenCalledWith('Response body failed', expect.any(Error));
    logged.mockRestore();
  });

  it('serves a route at its aliases with the address unchanged, extra file headers, a health address and folder index pages', async () => {
    const relay = createApp({
      routes: [{ path: '/api/index', aliases: ['/callback/[platform]'], load: edge(req => Response.json({ seen: new URL(req.url).pathname })) }],
      distDir: dist, spaFallback: false, fileHeaders: () => ({ 'X-Frame-Options': 'DENY' }), health: { path: '/health', service: 'relay' },
    });
    const other = createServer((req, res) => { void relay(req, res); });
    await new Promise<void>(resolve => other.listen(0, '127.0.0.1', resolve));
    const at = `http://127.0.0.1:${(other.address() as { port: number }).port}`;
    try {
      expect(await (await fetch(`${at}/callback/meta?state=x`)).json()).toEqual({ seen: '/callback/meta' });
      expect(await (await fetch(`${at}/health`)).json()).toMatchObject({ ok: true, service: 'relay' });
      const index = await fetch(`${at}/`);
      expect(index.status).toBe(200);
      expect(index.headers.get('x-frame-options')).toBe('DENY');
      expect((await fetch(`${at}/settings/plan`)).status).toBe(404);
    } finally { other.close(); }
  });

  it('refuses a body above 4.5 MB, declared or chunked, as Vercel does', async () => {
    const big = Buffer.alloc(MAX_BODY_BYTES + 10, 97);
    expect((await fetch(`${base}/api/echo`, { method: 'POST', body: big })).status).toBe(413);
    const chunked = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(`${base}/api/echo`, { method: 'POST', headers: { 'transfer-encoding': 'chunked' } }, res => { res.resume(); resolve(res.statusCode ?? 0); });
      req.on('error', () => resolve(-1)); // the server may close first
      const piece = Buffer.alloc(512 * 1024, 98);
      let sent = 0;
      const write = () => { while (sent < MAX_BODY_BYTES + piece.length) { sent += piece.length; if (!req.write(piece)) { req.once('drain', write); return; } } req.end(); };
      write();
      setTimeout(() => reject(new Error('no answer')), 10_000).unref();
    });
    expect([413, -1]).toContain(chunked);
    expect(await (await fetch(`${base}/api/echo`, { method: 'POST', body: 'small' })).json()).toMatchObject({ body: 'small' });
  });

  it('never lets the address name its own host, and sends HSTS behind the load balancer', async () => {
    const answer = await new Promise<{ status: number; seen: string; hsts?: string }>((resolve, reject) => {
      const req = httpRequest(`${base}//evil.example/api/files/x1`, { headers: { 'x-forwarded-proto': 'https' } }, res => {
        let body = ''; res.on('data', c => { body += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, seen: body, hsts: res.headers['strict-transport-security'] as string | undefined }));
      });
      req.on('error', reject);
      req.end();
    });
    expect(answer.seen).not.toContain('evil.example/api');
    expect(answer.hsts).toBe('max-age=63072000');
    expect((await fetch(`${base}/api/version-none`)).headers.get('strict-transport-security')).toBeNull(); // plain http: none
  });

  it('cancels the handler\'s stream when the client leaves, even before the handler returns, and adds no listener per wait', async () => {
    let cancelled = 0;
    let started!: () => void;
    const handlerStarted = new Promise<void>(resolve => { started = resolve; });
    let release!: () => void;
    const returned = new Promise<void>(resolve => { release = resolve; });
    const chunk = new Uint8Array(64 * 1024);
    const endless = () => new ReadableStream<Uint8Array>({ pull(c) { c.enqueue(chunk); }, cancel() { cancelled++; } });
    let sent = 0;
    const long = () => new ReadableStream<Uint8Array>({ pull(c) { if (sent++ < 300) c.enqueue(chunk); else c.close(); } });
    const app = createApp({
      distDir: dist,
      routes: [
        { path: '/api/late', load: edge(async () => { started(); await returned; return new Response(endless()); }) },
        { path: '/api/long', load: edge(() => new Response(long())) },
      ],
    });
    let mostCloseListeners = 0;
    const handled: Promise<void>[] = [];
    const serverClosed: Promise<void>[] = [];
    const local = createServer((req, res) => {
      res.on('newListener', event => { if (event === 'close') mostCloseListeners = Math.max(mostCloseListeners, res.listenerCount('close') + 1); });
      serverClosed.push(new Promise(resolve => res.once('close', () => resolve())));
      handled.push(app(req, res));
    });
    await new Promise<void>(resolve => local.listen(0, '127.0.0.1', resolve));
    const port = (local.address() as { port: number }).port;
    const warnings: string[] = [];
    const onWarning = (warning: Error) => warnings.push(warning.name);
    process.on('warning', onWarning);
    const settled = (promise: Promise<void>) => Promise.race([promise.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 2000))]);
    try {
      // The client leaves while the handler is still working; the handler then returns an endless body.
      const early = httpRequest({ host: '127.0.0.1', port, path: '/api/late' });
      early.on('error', () => {});
      early.end();
      await handlerStarted;
      early.destroy();
      await serverClosed[0];
      release();
      expect(await settled(handled[0])).toBe(true);
      expect(cancelled).toBe(1);

      // A slow reader of a long body: many waits for room, never a pile of listeners or a leak warning.
      mostCloseListeners = 0;
      const bytes = await new Promise<number>((resolve, reject) => {
        httpRequest({ host: '127.0.0.1', port, path: '/api/long' }, async response => {
          let total = 0;
          for await (const part of response) { total += (part as Buffer).length; await new Promise(r => setTimeout(r, 1)); }
          resolve(total);
        }).on('error', reject).end();
      });
      expect(bytes).toBe(300 * chunk.length);
      expect(await settled(handled[1])).toBe(true);
      expect(mostCloseListeners).toBeLessThanOrEqual(5);
      expect(warnings).not.toContain('MaxListenersExceededWarning');
    } finally {
      process.off('warning', onWarning);
      release();
      local.close();
    }
  });

  it('builds one entry per route file, never a helper or a test', () => {
    const files = routeFiles();
    expect(files.length).toBeGreaterThan(70);
    expect(files.some(file => /[\\/]_lib[\\/]|\.test\.ts$/.test(file))).toBe(false);
    expect(files.map(routePath)).toContain('/api/haberchat/files/[id]');
    expect(routesSource([files[0]])).toContain(`load: () => import("../..${routePath(files[0])}.ts")`);
  });
});
