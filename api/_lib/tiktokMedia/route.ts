// /api/tiktok-media (TT-D2): the address TikTok downloads a Direct Post video from, and TikTok's
// URL-prefix verification file (src/lib/isolation/tiktokMedia.ts, docs/app-review/tiktok.md "Video address").
//
// No account: TikTok's servers call it. A link opens one approved video while TikTok posting is on,
// until its expiry, and only while its signature still matches the file's row (./link.ts). Every
// other name answers the same 404. The video is streamed from this deployment's own storage through a
// one-minute storage address the downloader never sees: TikTok takes no redirects, and the bucket
// stays private. A single byte range is passed on, so a downloader can fetch the file in parts.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adPlatformEnabled } from '../../../src/lib/isolation/adPlatforms.js';
import { TIKTOK_MEDIA_ROUTE } from '../../../src/lib/isolation/tiktokMedia.js';
import { makeServiceClient } from '../serviceClient.js';
import {
  parseTikTokMediaToken, tiktokMediaProject, tiktokMediaSignatureMatches,
  TIKTOK_MEDIA_LIFETIME_SECONDS, TIKTOK_VIDEO_TYPES, type TikTokMediaFile,
} from './link.js';

type Environment = Record<string, string | undefined>;
type MediaDatabase = Pick<SupabaseClient, 'from' | 'storage'>;

export interface TikTokMediaDeps {
  env?: Environment;
  db?: () => MediaDatabase | null;
  fetch?: typeof fetch;
  nowSeconds?: () => number;
  /** TikTok posting on this deployment: config/ad-platforms.json organicEnabled and APP_TIKTOK_ENABLED. */
  postingOn?: () => boolean;
}

/** How long the storage address behind one request lives; the downloader never sees it. */
export const STORAGE_OPEN_SECONDS = 60;
const CLOCK_SKEW_SECONDS = 300;
const NAME = /^[A-Za-z0-9._~-]{1,200}$/;
const VERIFY_NAME = /^[A-Za-z0-9_-]{1,120}\.txt$/;
const SINGLE_RANGE = /^bytes=(\d{0,15})-(\d{0,15})$/;
const BASE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
};

function text(status: number, body: string, extra: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { ...BASE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', ...extra } });
}

/** The answer for every name that opens nothing: the same whatever the reason. */
function notAvailable(): Response {
  return text(404, 'Not available');
}

function temporarilyUnavailable(): Response {
  return text(502, 'Temporarily unavailable');
}

/**
 * The name asked for: the path segment after /api/tiktok-media/ or, once the middleware has handed the
 * request over, its f parameter. Vercel may give the function either address; the path wins, so a
 * visitor's own f never replaces the name the middleware used.
 */
export function requestedName(url: URL): string | null {
  const prefix = `${TIKTOK_MEDIA_ROUTE}/`;
  const name = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length)
    : url.pathname === TIKTOK_MEDIA_ROUTE ? url.searchParams.get('f') : null;
  return name && NAME.test(name) ? name : null;
}

/** TikTok's URL-prefix verification file, from APP_TIKTOK_VERIFY_FILE_NAME and APP_TIKTOK_VERIFY_FILE_CONTENT. */
export function verificationFile(env: Environment): { name: string; content: string } | null {
  const name = env.APP_TIKTOK_VERIFY_FILE_NAME?.trim() ?? '';
  const content = env.APP_TIKTOK_VERIFY_FILE_CONTENT?.trim() ?? '';
  if (!VERIFY_NAME.test(name) || !content || content.length > 1024 || /[\u0000-\u001f\u007f]/.test(content)) return null;
  return { name, content };
}

/** One byte range as asked for, or null to send the whole file (several ranges or a malformed one). */
export function singleRange(value: string | null): string | null {
  const range = value?.trim() ?? '';
  const match = SINGLE_RANGE.exec(range);
  if (!match || (!match[1] && !match[2])) return null;
  if (match[1] && match[2] && Number(match[1]) > Number(match[2])) return null;
  return range;
}

function totalLength(contentRange: string | null): number {
  const match = /^bytes \d+-\d+\/(\d+)$/.exec(contentRange ?? '');
  return match ? Number(match[1]) : Number.NaN;
}

export async function handleTikTokMedia(req: Request, deps: TikTokMediaDeps = {}): Promise<Response> {
  const env = deps.env ?? process.env;
  if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'Method not allowed', { Allow: 'GET, HEAD' });
  const head = req.method === 'HEAD';
  const name = requestedName(new URL(req.url));
  if (!name) return notAvailable();

  const verification = verificationFile(env);
  if (verification && name === verification.name) {
    return new Response(head ? null : verification.content, { status: 200, headers: { ...BASE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  const token = parseTikTokMediaToken(name);
  const postingOn = deps.postingOn ?? (() => adPlatformEnabled('tiktok', 'organic', env));
  if (!token || !postingOn()) return notAvailable();
  const now = deps.nowSeconds?.() ?? Math.floor(Date.now() / 1000);
  if (token.expiresAt < now || token.expiresAt > now + TIKTOK_MEDIA_LIFETIME_SECONDS + CLOCK_SKEW_SECONDS) return notAvailable();
  const secret = env.APP_CONNECT_STATE_SECRET ?? '';
  const project = tiktokMediaProject(env);
  if (!secret || !project) return notAvailable();

  const db = (deps.db ?? (() => makeServiceClient('api:tiktok-media')))();
  if (!db) return text(500, 'Server database settings are missing.');
  const found = await db.from('files')
    .select('id, storage_bucket, storage_path, mime_type, size_bytes, content_etag, archived_at')
    .eq('id', token.fileId).maybeSingle();
  if (found.error) {
    console.error('[tiktok-media] could not read the file:', found.error.message);
    return temporarilyUnavailable();
  }
  const row = found.data as Record<string, unknown> | null;
  if (!row || row.archived_at) return notAvailable();
  const file: TikTokMediaFile = {
    fileId: String(row.id), bucket: String(row.storage_bucket ?? ''), path: String(row.storage_path ?? ''),
    mimeType: String(row.mime_type ?? ''), sizeBytes: row.size_bytes as number | string, etag: (row.content_etag as string | null) ?? null,
  };
  if (!TIKTOK_VIDEO_TYPES.includes(file.mimeType) || !await tiktokMediaSignatureMatches(secret, project, token, file)) return notAvailable();
  return streamStoredVideo(db, file, req, deps.fetch ?? fetch);
}

async function streamStoredVideo(db: MediaDatabase, file: TikTokMediaFile, req: Request, fetchImpl: typeof fetch): Promise<Response> {
  const signed = await db.storage.from(file.bucket).createSignedUrl(file.path, STORAGE_OPEN_SECONDS);
  if (signed.error || !signed.data?.signedUrl) {
    console.error('[tiktok-media] could not make the storage address:', signed.error?.message ?? 'no address');
    return temporarilyUnavailable();
  }
  const head = req.method === 'HEAD';
  // HEAD reads one byte to learn the size, so the answer carries the whole file's length and no body.
  const range = head ? 'bytes=0-0' : singleRange(req.headers.get('range'));
  let upstream: Response;
  try {
    upstream = await fetchImpl(signed.data.signedUrl, { method: 'GET', headers: range ? { Range: range } : {}, signal: req.signal });
  } catch (error) {
    console.error('[tiktok-media] storage did not answer:', (error as Error).message);
    return temporarilyUnavailable();
  }
  if (upstream.status === 416 && !head) {
    await upstream.body?.cancel();
    return new Response(null, { status: 416, headers: { ...BASE_HEADERS, 'Content-Range': upstream.headers.get('content-range') ?? `bytes */${Number(file.sizeBytes)}` } });
  }
  if (upstream.status !== 200 && upstream.status !== 206) {
    await upstream.body?.cancel();
    if (upstream.status === 400 || upstream.status === 404) return notAvailable();
    console.error('[tiktok-media] storage answered', upstream.status);
    return temporarilyUnavailable();
  }
  const headers = new Headers({
    ...BASE_HEADERS,
    'Content-Type': file.mimeType,
    'Accept-Ranges': 'bytes',
    // A video, never a page: even a mislabelled file cannot run anything on the app's address.
    'Content-Security-Policy': "default-src 'none'; sandbox",
  });
  for (const name of ['etag', 'last-modified']) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (head) {
    await upstream.body?.cancel();
    const total = upstream.status === 206 ? totalLength(upstream.headers.get('content-range')) : Number(upstream.headers.get('content-length'));
    if (Number.isSafeInteger(total) && total > 0) headers.set('Content-Length', String(total));
    return new Response(null, { status: 200, headers });
  }
  const length = upstream.headers.get('content-length');
  if (length) headers.set('Content-Length', length);
  const contentRange = upstream.headers.get('content-range');
  if (upstream.status === 206 && contentRange) headers.set('Content-Range', contentRange);
  return new Response(upstream.body, { status: upstream.status, headers });
}

/**
 * Vercel's Node runtime calls a default export with Node's request and response. This hands the
 * handler a web Request and streams its answer back as it arrives, so a large video never sits in
 * memory, and stops reading storage when the downloader goes away.
 */
export function streamingNodeRoute(handler: (req: Request) => Promise<Response>) {
  return async (nodeReq: IncomingMessage, nodeRes: ServerResponse): Promise<void> => {
    const method = (nodeReq.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      nodeRes.statusCode = 405;
      for (const [name, value] of Object.entries({ ...BASE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' })) nodeRes.setHeader(name, value);
      nodeRes.end('Method not allowed');
      return;
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(nodeReq.headers)) {
      if (Array.isArray(value)) for (const one of value) headers.append(name, one);
      else if (value !== undefined) headers.set(name, value);
    }
    const gone = new AbortController();
    nodeRes.on('close', () => { if (!nodeRes.writableFinished) gone.abort(); });
    const url = new URL(nodeReq.url ?? '/', `https://${nodeReq.headers.host ?? 'app.invalid'}`);
    const response = await handler(new Request(url, { method, headers, signal: gone.signal }));
    nodeRes.statusCode = response.status;
    response.headers.forEach((value, name) => nodeRes.setHeader(name, value));
    if (!response.body || method === 'HEAD') {
      await response.body?.cancel();
      nodeRes.end();
      return;
    }
    try {
      await pipeline(Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>), nodeRes);
    } catch {
      // The downloader went away, or storage stopped mid-file: nothing more can be sent on this answer.
      if (!nodeRes.destroyed) nodeRes.destroy();
    }
  };
}
