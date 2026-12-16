/**
 * The official lines' Node routes (cloud-media, cloud-tick) are written against the web
 * Request/Response, but Vercel's Node runtime calls a default export with Node's request and
 * response. This turns one into the other, with the product's body cap (api/_lib/httpBody.ts).
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { PayloadTooLargeError, readNodeBodyLimited, sendPayloadTooLarge } from '../httpBody.js';

/** `maxBodyBytes`: a route that takes files (payment account papers) may allow a larger body than the default cap. */
export function nodeRoute(handler: (req: Request) => Promise<Response>, options: { maxBodyBytes?: number } = {}) {
  return async (nodeReq: IncomingMessage, nodeRes: ServerResponse): Promise<void> => {
    const method = (nodeReq.method ?? 'GET').toUpperCase();
    let body: Buffer | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      try {
        body = await readNodeBodyLimited(nodeReq, options.maxBodyBytes);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) { sendPayloadTooLarge(nodeRes); return; }
        throw err;
      }
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(nodeReq.headers)) {
      if (Array.isArray(value)) for (const one of value) headers.append(name, one);
      else if (value !== undefined) headers.set(name, value);
    }
    const url = new URL(nodeReq.url ?? '/', `https://${nodeReq.headers.host ?? 'app.invalid'}`);
    const response = await handler(new Request(url, { method, headers, body: body && body.length > 0 ? new Uint8Array(body) : undefined }));
    nodeRes.statusCode = response.status;
    response.headers.forEach((value, name) => nodeRes.setHeader(name, value));
    nodeRes.end(Buffer.from(await response.arrayBuffer()));
  };
}
