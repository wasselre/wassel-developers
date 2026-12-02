// The app server for Google Cloud Run (docs/cloud-run.md). It does for one company's
// deployment what Vercel does today, so the same code runs on both:
//   1. middleware.ts runs first, for the paths its matcher names; its next() and rewrite()
//      (from @vercel/functions) are plain headers on the Response, read here;
//   2. /api/... goes to the route file that serves it: a Web handler (runtime 'edge')
//      gets a Request and returns a Response, a Node handler gets Node's request and response;
//   3. everything else is a file of dist/, or the single-page app's index.html (vercel.json).
// waitUntil() from @vercel/functions reads Vercel's request context; this server provides it,
// and on shutdown waits for the work still running. Nothing here is used on Vercel.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { Readable } from 'node:stream';

type Handler = (...args: any[]) => unknown;
export interface RouteModule { default: Handler; config?: { runtime?: string } }
/** `aliases`: other paths this route serves with the address unchanged, as a vercel.json rewrite does. */
export interface Route { path: string; load: () => Promise<RouteModule>; aliases?: string[] }
export interface Middleware { (request: Request): Response | Promise<Response>; }
export interface AppOptions {
  routes: Route[];
  middleware?: Middleware;
  /** middleware.ts's config.matcher: the paths it runs for. */
  matcher?: string[];
  /** The built app (vite build): dist/. */
  distDir: string;
  /** Behind Google's load balancer, which appends "<client>, <load balancer>" to X-Forwarded-For. */
  behindLoadBalancer?: boolean;
  /** Serve index.html for an unknown page (the app's vercel.json rewrite). Default true. */
  spaFallback?: boolean;
  /** Extra headers for every file served, as a vercel.json "headers" entry adds them. */
  fileHeaders?: (path: string) => Record<string, string>;
  /** A path Cloud Run and the load balancer may ask: 200 with this service's name and commit. Not /healthz: Cloud Run reserves addresses ending in z. */
  health?: { path: string; service: string };
}

const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');
const context = new AsyncLocalStorage<{ waitUntil(promise: Promise<unknown>): void }>();
const pending = new Set<Promise<unknown>>();

/** Work handed to waitUntil() that has not finished yet; awaited before the server exits. */
export async function settlePending(timeoutMs: number): Promise<void> {
  const all = Promise.allSettled([...pending]);
  await Promise.race([all, new Promise(resolve => setTimeout(resolve, timeoutMs).unref())]);
}

function track(promise: Promise<unknown>): void {
  const settled = Promise.resolve(promise).catch(error => console.error('waitUntil task failed', error)).finally(() => pending.delete(settled));
  pending.add(settled);
}

// @vercel/functions reads globalThis[Symbol.for('@vercel/request-context')].get().waitUntil.
(globalThis as Record<symbol, unknown>)[REQUEST_CONTEXT] = { get: () => context.getStore() ?? {} };

/** api/haberchat/files/[id].ts serves /api/haberchat/files/<anything but a slash>. */
export function routePattern(path: string): RegExp {
  const body = path.split('/').map(part => /^\[[^\]]+\]$/.test(part) ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('/');
  return new RegExp(`^${body}/?$`);
}

/** Static routes before dynamic ones, as Vercel matches them. */
export function routeTable(routes: Route[]): { route: Route; pattern: RegExp }[] {
  return routes.flatMap(route => [route.path, ...(route.aliases ?? [])].map(path => ({ route, path })))
    .sort((a, b) => Number(a.path.includes('[')) - Number(b.path.includes('[')))
    .map(({ route, path }) => ({ route, pattern: routePattern(path) }));
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.wasm': 'application/wasm', '.pdf': 'application/pdf', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

/** vercel.json "rewrites": every path but these is the single-page app. */
const SPA_EXCLUDED = /^\/(?:api\/|assets\/|fonts\/|manifest\.webmanifest$|sw\.js$)/;

function cacheControl(path: string): string {
  if (path === '/sw.js') return 'no-cache, no-store, must-revalidate';
  // Vite names these by their content, so a name never changes meaning.
  if (path.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  return 'public, max-age=0, must-revalidate';
}

/** A file of dist/, never outside it; null when there is none. */
function distFile(distDir: string, pathname: string): string | null {
  let decoded: string;
  try { decoded = decodeURIComponent(pathname); } catch { return null; /* A malformed address names no file. */ }
  if (decoded.includes('\0')) return null;
  const file = normalize(join(distDir, decoded));
  if (file !== distDir && !file.startsWith(distDir + sep)) return null;
  try { return statSync(file).isFile() ? file : null; } catch { return null; /* Not there. */ }
}

function sendFile(req: IncomingMessage, res: ServerResponse, file: string, urlPath: string, extra: Record<string, string> = {}): void {
  const stat = statSync(file);
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', cacheControl(urlPath));
  res.setHeader('ETag', etag);
  res.setHeader('Vary', 'Accept-Encoding');
  for (const [name, value] of Object.entries(extra)) res.setHeader(name, value);
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; res.end(); return; }
  // Text files are compressed once, when the image is built (server/precompress.mjs).
  const accepted = String(req.headers['accept-encoding'] ?? '');
  let body = file;
  for (const [encoding, suffix] of [['br', '.br'], ['gzip', '.gz']] as const) {
    if (new RegExp(`\\b${encoding}\\b`).test(accepted) && existsSync(file + suffix)) {
      body = file + suffix;
      res.setHeader('Content-Encoding', encoding);
      break;
    }
  }
  res.setHeader('Content-Length', statSync(body).size);
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(body).pipe(res);
}

/**
 * The caller's address, as Vercel gives it: X-Real-IP and X-Forwarded-For hold only the client.
 * Google's load balancer appends "<client>, <load balancer>", so anything before those two came
 * from the caller and is not trusted. Without the load balancer (local work), the socket's address.
 */
export function clientAddress(req: IncomingMessage, behindLoadBalancer: boolean): string {
  if (behindLoadBalancer) {
    const hops = String(req.headers['x-forwarded-for'] ?? '').split(',').map(part => part.trim()).filter(Boolean);
    if (hops.length >= 2) return hops[hops.length - 2] ?? '';
  }
  return req.socket.remoteAddress ?? '';
}

/** The request as a handler sees it on Vercel: platform headers set here, never taken from the caller. */
function platformHeaders(req: IncomingMessage, behindLoadBalancer: boolean): void {
  const client = clientAddress(req, behindLoadBalancer);
  const country = String(req.headers['x-client-region'] ?? '').trim();
  for (const name of Object.keys(req.headers)) {
    if (name.startsWith('x-vercel-') || name.startsWith('x-middleware-') || name === 'x-client-region') delete req.headers[name];
  }
  req.headers['x-real-ip'] = client;
  req.headers['x-forwarded-for'] = client;
  req.headers['x-forwarded-host'] = req.headers.host ?? '';
  // The load balancer's custom header X-Client-Region: {client_region} (a country code).
  if (/^[A-Za-z]{2}$/.test(country)) req.headers['x-vercel-ip-country'] = country.toUpperCase();
}

function webHeaders(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const one of value) headers.append(name, one);
    else if (value !== undefined) headers.set(name, value);
  }
  return headers;
}

async function sendResponse(req: IncomingMessage, res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  const cookies = response.headers.getSetCookie();
  response.headers.forEach((value, name) => { if (name !== 'set-cookie') res.setHeader(name, value); });
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  if (!response.body) { res.end(); return; }
  if (req.method === 'HEAD') { await response.body.cancel().catch(() => {}); res.end(); return; }
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  // When the client leaves, the handler's stream is cancelled (its read then ends). A client that left
  // before the handler returned has already had its 'close', so the response's own state is checked too.
  let left = false;
  const leave = () => { if (!left) { left = true; reader.cancel().catch(() => {}); } };
  const onClose = () => { if (!res.writableFinished) leave(); };
  res.once('close', onClose);
  try {
    for (;;) {
      if (res.destroyed) { leave(); break; }
      const { done, value } = await reader.read();
      if (done || left) break;
      if (!res.write(value)) {
        // Wait for room or for the client to leave; either way both listeners go, so a long body adds none.
        await new Promise<void>(resolve => {
          if (res.destroyed) { resolve(); return; }
          const settle = () => { res.off('drain', settle); res.off('close', settle); resolve(); };
          res.on('drain', settle);
          res.on('close', settle);
        });
      }
    }
    if (!left) res.end();
  } catch (error) {
    if (left) return;
    // The handler's body failed: logged, and answered 500 if nothing was sent yet, else the connection closes.
    console.error('Response body failed', error);
    if (!res.headersSent) {
      for (const name of res.getHeaderNames()) res.removeHeader(name);
      fail(res, 500, 'Internal error');
    } else res.destroy();
  } finally {
    res.off('close', onClose);
  }
}

/** Vercel refuses a request body above 4.5 MB before any function runs; so does this server. */
export const MAX_BODY_BYTES = 4_500_000;

/**
 * Answers 413 for a declared body above the limit, and counts the bytes of any other as they
 * arrive (a chunked body declares nothing): past the limit nothing more reaches the handler,
 * the client gets 413 and the connection closes. Returns false when the request is refused.
 */
function capBody(req: IncomingMessage, res: ServerResponse): boolean {
  const answer413 = (close: boolean, then?: () => void) => {
    if (res.headersSent) { then?.(); return; }
    res.statusCode = 413;
    res.setHeader('Content-Type', 'application/json');
    if (close) res.setHeader('Connection', 'close');
    res.end(JSON.stringify({ error: 'Request body too large' }), then);
  };
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    // No handler runs. The connection stays open so Node reads and drops the declared body
    // (never more than declared) and the client, still sending, receives the answer.
    answer413(false);
    req.resume();
    return false;
  }
  let total = 0;
  let refused = false;
  const push = req.push.bind(req);
  req.push = (chunk: unknown, encoding?: BufferEncoding) => {
    if (refused) return true; // dropped: the handler never sees more, nor an end that would look complete
    if (chunk) {
      total += (chunk as Buffer).length;
      if (total > MAX_BODY_BYTES) {
        refused = true;
        // The handler's read then fails instead of seeing a cut-off body as whole.
        answer413(true, () => req.destroy(Object.assign(new Error("Request body too large"), { status: 413 })));
        return true;
      }
    }
    return push(chunk, encoding);
  };
  return true;
}

function fail(res: ServerResponse, status: number, message: string): void {
  if (res.headersSent) { res.destroy(); return; }
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ error: message }));
}

export function createApp(options: AppOptions) {
  const distDir = normalize(options.distDir);
  const table = routeTable(options.routes);
  const matchers = (options.matcher ?? []).map(source => new RegExp(`^${source}$`));
  const loaded = new Map<string, Promise<RouteModule>>();
  const load = (route: Route) => {
    let module = loaded.get(route.path);
    if (!module) { module = route.load(); loaded.set(route.path, module); module.catch(() => loaded.delete(route.path)); }
    return module;
  };

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // A handler writing after a 413 or a closed client must not take the process down.
    res.on('error', () => {});
    try {
      platformHeaders(req, options.behindLoadBalancer === true);
      const proto = options.behindLoadBalancer && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
      // Vercel adds HSTS to every answer; behind Google's load balancer this server does.
      if (proto === 'https') res.setHeader('Strict-Transport-Security', 'max-age=63072000');
      // The address never names its own host: "//evil.example/x" is the path "/evil.example/x".
      req.url = `/${String(req.url ?? '/').replace(/^[/\\]+/, '')}`;
      let url = new URL(req.url, `${proto}://${req.headers.host ?? 'localhost'}`);
      const method = (req.method ?? 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD' && !capBody(req, res)) return;
      // When the client leaves, a Web handler's request is aborted, as on Vercel.
      const aborted = new AbortController();
      res.on('close', () => { if (!res.writableFinished) aborted.abort(); });
      if (options.health && url.pathname === options.health.path) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, service: options.health.service, commit: (process.env.APP_COMMIT_SHA ?? '').slice(0, 12) || 'unknown' }));
        return;
      }

      if (options.middleware && matchers.some(pattern => pattern.test(url.pathname))) {
        // The middleware reads the address and headers only, never the body.
        const answer = await options.middleware(new Request(url, { method, headers: webHeaders(req) }));
        const rewrite = answer.headers.get('x-middleware-rewrite');
        if (rewrite) {
          const target = new URL(rewrite, url);
          if (target.origin !== url.origin) return fail(res, 500, 'Rewrite to another origin');
          url = target;
          req.url = url.pathname + url.search;
        } else if (answer.headers.get('x-middleware-next') !== '1') {
          return await sendResponse(req, res, answer);
        }
      }

      const found = table.find(entry => entry.pattern.test(url.pathname));
      if (found || url.pathname.startsWith('/api/')) {
        if (!found) return fail(res, 404, 'Not found');
        const module = await load(found.route);
        const store = { waitUntil: track };
        await context.run(store, async () => {
          if (module.config?.runtime === 'edge') {
            const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(req) as unknown as BodyInit;
            const request = new Request(url, { method, headers: webHeaders(req), body, duplex: 'half', signal: aborted.signal } as RequestInit);
            const response = await module.default(request, store) as Response;
            await sendResponse(req, res, response);
          } else {
            await module.default(req, res);
          }
        });
        return;
      }

      if (method !== 'GET' && method !== 'HEAD') return fail(res, 405, 'Method not allowed');
      // A folder's address serves its index.html, as on Vercel.
      const file = distFile(distDir, url.pathname) ?? (url.pathname.endsWith('/') ? distFile(distDir, `${url.pathname}index.html`) : null);
      const extra = options.fileHeaders ?? (() => ({}));
      if (file) return sendFile(req, res, file, url.pathname, extra(url.pathname));
      if (options.spaFallback !== false && !SPA_EXCLUDED.test(url.pathname)) return sendFile(req, res, join(distDir, 'index.html'), '/index.html', extra('/index.html'));
      return fail(res, 404, 'Not found');
    } catch (error) {
      console.error('Request failed', error);
      fail(res, 500, 'Internal error');
    }
  };
}
