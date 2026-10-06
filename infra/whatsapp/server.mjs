import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { proxyWaha } from './proxy.mjs';

const limit = 25 * 1024 * 1024;
const apiKey = process.env.ALK_WAHA_API_KEY;
const proxySecret = process.env.ALK_WHATSAPP_PROXY_SECRET;
if (!apiKey || !proxySecret || proxySecret.length < 32) throw new Error('Independent gateway secrets are required');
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
    for (const name of ['content-type', 'content-length', 'x-alkhoyool-proxy-secret']) {
      const value = incoming.headers[name]; if (typeof value === 'string') headers.set(name, value);
    }
    if (!incoming.url?.startsWith('/waha/api/') || !['GET', 'POST', 'PUT', 'DELETE'].includes(incoming.method ?? '')) {
      outgoing.writeHead(404); outgoing.end(); return;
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
      gatewayOrigin: 'http://gateway:3000', internalGateway: true, apiKey, proxySecret,
    });
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing); else outgoing.end();
  } catch {
    // Never print headers, phone codes, message bodies or provider config.
    if (!outgoing.headersSent) outgoing.writeHead(502);
    outgoing.end();
  }
});
server.requestTimeout = 30_000;
server.headersTimeout = 10_000;
server.listen(8080, '0.0.0.0');
process.on('SIGTERM', () => server.close());
