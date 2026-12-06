import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { proxyWaha } from './proxy.mjs';
import { createTenantLogger, createTokenBucket, legacyTenant, tenantForKey, validateTenantTable } from './tenancy.mjs';

// The app sends files as URLs (WAHA fetches them), never in the body: 1 MB covers any text or session call.
const limit = 1024 * 1024;
const apiKey = process.env.APP_WAHA_API_KEY;

function tenantConfiguration() {
  if (process.env.GATEWAY_TENANTS_FILE) return validateTenantTable(JSON.parse(readFileSync(process.env.GATEWAY_TENANTS_FILE, 'utf8')));
  if (process.env.GATEWAY_TENANTS) return validateTenantTable(JSON.parse(process.env.GATEWAY_TENANTS));
  return legacyTenant(process.env.APP_WHATSAPP_PROXY_SECRET, {
    maxSessions: Number(process.env.GATEWAY_LEGACY_MAX_SESSIONS ?? 1),
    ratePerMinute: Number(process.env.GATEWAY_LEGACY_RATE_PER_MINUTE ?? 60),
  });
}

if (!apiKey) throw new Error('Independent gateway API key is required');
const tenants = tenantConfiguration();
const rateLimiter = createTokenBucket();
const onEvent = createTenantLogger();
const server = createServer(async (incoming, outgoing) => {
  try {
    if (incoming.url === '/healthz' && incoming.method === 'GET') {
      const gateway = await fetch('http://gateway:3000/api/sessions', {
        headers: { 'X-Api-Key': apiKey }, redirect: 'error', signal: AbortSignal.timeout(5000),
      }).catch(() => null);
      outgoing.writeHead(gateway?.ok ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      outgoing.end(JSON.stringify({ gatewayReachable: !!gateway?.ok })); return;
    }
    const headers = new Headers();
    for (const name of ['content-type', 'content-length', 'x-app-proxy-secret']) {
      const value = incoming.headers[name]; if (typeof value === 'string') headers.set(name, value);
    }
    if (!incoming.url?.startsWith('/waha/api/') || !['GET', 'POST', 'PUT', 'DELETE'].includes(incoming.method ?? '')) {
      outgoing.writeHead(404); outgoing.end(); return;
    }
    // No known tenant key, no body read: the relay may share a server with a database, so an unauthenticated
    // request is refused before any of it is buffered (proxyWaha checks the key again).
    if (!tenantForKey(tenants, incoming.headers['x-app-proxy-secret'])) {
      outgoing.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' });
      outgoing.end(JSON.stringify({ error: 'Unauthorized' }));
      incoming.resume();
      return;
    }
    // A declared body over the cap gets its 413 at once, instead of a reset part-way through.
    const declared = Number(incoming.headers['content-length'] ?? 0);
    if (!Number.isFinite(declared) || declared > limit) {
      outgoing.writeHead(413, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' });
      outgoing.end(JSON.stringify({ error: 'Body too large' }));
      incoming.resume();
      return;
    }
    const parts = []; let size = 0;
    for await (const part of incoming) {
      size += part.length;
      if (size > limit) { outgoing.writeHead(413); outgoing.end(); incoming.destroy(); return; }
      parts.push(part);
    }
    const request = new Request('https://relay.invalid' + incoming.url, {
      method: incoming.method, headers,
      ...(!['GET', 'HEAD'].includes(incoming.method) ? { body: Buffer.concat(parts) } : {}),
    });
    const response = await proxyWaha(request, {
      gatewayOrigin: 'http://gateway:3000', internalGateway: true, apiKey, tenants, rateLimiter, onEvent, rawUrl: incoming.url,
    });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing); else outgoing.end();
  } catch {
    if (!outgoing.headersSent) outgoing.writeHead(502);
    outgoing.end();
  }
});
server.requestTimeout = 30_000;
server.headersTimeout = 10_000;
server.listen(Number(process.env.RELAY_PORT ?? 8080), '0.0.0.0');
process.on('SIGTERM', () => server.close());
