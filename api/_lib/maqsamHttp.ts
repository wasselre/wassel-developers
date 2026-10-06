import type { IncomingMessage, ServerResponse } from 'node:http';
import { MaqsamError, assertMaqsamConfigured } from './maqsam.js';

export async function maqsamHttp(req: IncomingMessage, res: ServerResponse, methods: string[], handler: (request: Request) => Promise<unknown>): Promise<void> {
  res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (!methods.includes(req.method ?? '')) { res.setHeader('Allow', methods.join(', ')); throw new MaqsamError(405, 'Method not allowed.'); }
    assertMaqsamConfigured();
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) if (value != null) headers.set(name, Array.isArray(value) ? value.join(',') : value);
    let body = '';
    if (req.method !== 'GET') {
      // Vercel may parse JSON before invoking Node handlers; Vite supplies the raw stream.
      const parsed = (req as IncomingMessage & { body?: unknown }).body;
      if (parsed !== undefined) body = typeof parsed === 'string' ? parsed : Buffer.isBuffer(parsed) ? parsed.toString() : JSON.stringify(parsed);
      else for await (const chunk of req) { body += chunk.toString(); if (Buffer.byteLength(body) > 8192) throw new MaqsamError(413, 'Request is too large.'); }
      if (Buffer.byteLength(body) > 8192) throw new MaqsamError(413, 'Request is too large.');
    }
    const request = new Request(new URL(req.url ?? '/', 'https://alkhoyool.invalid'), { method: req.method, headers, ...(body ? { body } : {}) });
    const output = await handler(request);
    res.statusCode = 200; res.end(JSON.stringify(output));
  } catch (error) {
    res.statusCode = error instanceof MaqsamError ? error.status : 500;
    res.end(JSON.stringify({ error: error instanceof MaqsamError ? error.message : 'Maqsam operation failed. Please retry the sync.', code: 'MAQSAM_ERROR' }));
  }
}
export async function requestBody(req: Request): Promise<Record<string, unknown>> {
  try { const value = await req.json(); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value; }
  catch { throw new MaqsamError(400, 'Invalid request body.'); }
}
