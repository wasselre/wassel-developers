import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { nodeRoute } from './nodeRoute';

function nodeRequest(method: string, url: string, headers: Record<string, string>, body = ''): IncomingMessage {
  return Object.assign(Readable.from(body ? [Buffer.from(body)] : []), { method, url, headers }) as unknown as IncomingMessage;
}

function nodeResponse() {
  const sent = { status: 0, headers: {} as Record<string, string>, body: '' };
  const res = {
    set statusCode(value: number) { sent.status = value; },
    setHeader(name: string, value: string) { sent.headers[name.toLowerCase()] = value; },
    end(chunk: Buffer) { sent.body = chunk.toString('utf8'); },
  } as unknown as ServerResponse;
  return { res, sent };
}

describe('nodeRoute', () => {
  it('hands a web handler the method, address, headers and body, and writes its answer back', async () => {
    const route = nodeRoute(async (req) => Response.json({
      method: req.method, path: new URL(req.url).pathname, query: new URL(req.url).searchParams.get('id'),
      auth: req.headers.get('authorization'), body: await req.text(),
    }, { status: 202, headers: { 'X-Seen': 'yes' } }));
    const { res, sent } = nodeResponse();
    await route(nodeRequest('POST', '/api/whatsapp/cloud-tick?id=7', { host: 'test.example', authorization: 'Bearer x' }, '{"a":1}'), res);
    expect(sent.status).toBe(202);
    expect(sent.headers['x-seen']).toBe('yes');
    expect(JSON.parse(sent.body)).toEqual({ method: 'POST', path: '/api/whatsapp/cloud-tick', query: '7', auth: 'Bearer x', body: '{"a":1}' });
  });

  it('sends no body with a GET', async () => {
    const route = nodeRoute(async (req) => new Response(req.body === null ? 'no body' : 'body'));
    const { res, sent } = nodeResponse();
    await route(nodeRequest('GET', '/api/whatsapp/cloud-media?id=wc_1', { host: 'test.example' }), res);
    expect(sent.body).toBe('no body');
  });
});
