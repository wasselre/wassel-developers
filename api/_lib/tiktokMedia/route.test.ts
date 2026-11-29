import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { signTikTokMedia, tiktokMediaUrl, type TikTokMediaFile } from './link';
import { handleTikTokMedia, requestedName, singleRange, streamingNodeRoute, verificationFile, STORAGE_OPEN_SECONDS, type TikTokMediaDeps } from './route';

const NOW = 1_795_000_000;
const env = {
  APP_ORIGIN: 'https://app.invalid', APP_PROJECT_REF: 'faketestproject00000', APP_CONNECT_STATE_SECRET: 'synthetic-connect-secret',
  APP_TIKTOK_VERIFY_FILE_NAME: 'tiktokSynthetic123.txt', APP_TIKTOK_VERIFY_FILE_CONTENT: '  tiktok-developers-site-verification=Synthetic123\n',
};
const VIDEO = new Uint8Array(Array.from({ length: 64 }, (_, index) => index));
const row = {
  id: '00000000-0000-4000-8000-000000000008', storage_bucket: 'test', storage_path: 'approved/video.mp4',
  mime_type: 'video/mp4', size_bytes: String(VIDEO.byteLength), content_etag: '"etag-1"', archived_at: null as string | null,
};
const approved: TikTokMediaFile = { fileId: row.id, bucket: row.storage_bucket, path: row.storage_path, mimeType: row.mime_type, sizeBytes: VIDEO.byteLength, etag: row.content_etag };
const SIGNED = 'https://faketestproject00000.supabase.co/storage/v1/object/sign/test/approved/video.mp4?token=synthetic';

/** The files row, storage and the storage download, each recording what it was asked. */
function fixture(options: { file?: Record<string, unknown> | null; upstream?: (range: string | null) => Response | Promise<Response>; signError?: boolean; readError?: boolean } = {}) {
  const reads: string[] = [];
  const signs: Array<[string, string, number]> = [];
  const downloads: Array<{ url: string; range: string | null }> = [];
  const db = {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: (_key: string, value: string) => { reads.push(`${table}:${value}`); return query; },
        maybeSingle: async () => options.readError ? { data: null, error: { message: 'synthetic read failure' } }
          : { data: options.file === undefined ? row : options.file, error: null },
      };
      return query;
    },
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, seconds: number) => {
          signs.push([bucket, path, seconds]);
          return options.signError ? { data: null, error: { message: 'synthetic sign failure' } } : { data: { signedUrl: SIGNED }, error: null };
        },
      }),
    },
  };
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('range');
    downloads.push({ url: String(url), range });
    if (options.upstream) return options.upstream(range);
    const match = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
    if (match) {
      const start = Number(match[1] || 0);
      const end = Math.min(Number(match[2] || VIDEO.byteLength - 1), VIDEO.byteLength - 1);
      return new Response(VIDEO.slice(start, end + 1), { status: 206, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${VIDEO.byteLength}`, ETag: '"etag-1"', 'Cache-Control': 'max-age=3600' } });
    }
    return new Response(VIDEO, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(VIDEO.byteLength), ETag: '"etag-1"', 'Cache-Control': 'max-age=3600' } });
  }) as unknown as typeof fetch;
  const deps: TikTokMediaDeps = { env, db: () => db as never, fetch: fetchImpl, nowSeconds: () => NOW, postingOn: () => true };
  return { deps, reads, signs, downloads };
}

const linkFor = (file: TikTokMediaFile = approved, nowSeconds = NOW) => tiktokMediaUrl(file, { env, nowSeconds });
const nameOf = (url: string) => new URL(url).pathname.split('/').pop()!;
/** As the middleware hands it over: /api/tiktok-media?f=<name>. */
const handed = (name: string) => `https://app.invalid/api/tiktok-media?f=${encodeURIComponent(name)}`;

afterEach(() => { vi.restoreAllMocks(); });

describe('TikTok media route: the verification file (TT-D2)', () => {
  it('serves TikTok\'s file at the prefix, its name and text from the environment', async () => {
    const f = fixture();
    for (const url of ['https://app.invalid/api/tiktok-media/tiktokSynthetic123.txt', handed('tiktokSynthetic123.txt')]) {
      const res = await handleTikTokMedia(new Request(url), f.deps);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      expect(await res.text()).toBe('tiktok-developers-site-verification=Synthetic123');
    }
    const head = await handleTikTokMedia(new Request(handed('tiktokSynthetic123.txt'), { method: 'HEAD' }), f.deps);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect(f.reads).toEqual([]);
  });

  it('serves nothing when the environment names no file, another file, or an unsafe one', async () => {
    const without = fixture();
    without.deps.env = { ...env, APP_TIKTOK_VERIFY_FILE_NAME: undefined, APP_TIKTOK_VERIFY_FILE_CONTENT: undefined };
    expect((await handleTikTokMedia(new Request(handed('tiktokSynthetic123.txt')), without.deps)).status).toBe(404);
    const f = fixture();
    expect((await handleTikTokMedia(new Request(handed('tiktokOther.txt')), f.deps)).status).toBe(404);
    expect(verificationFile({ APP_TIKTOK_VERIFY_FILE_NAME: '../tiktok.txt', APP_TIKTOK_VERIFY_FILE_CONTENT: 'x' })).toBeNull();
    expect(verificationFile({ APP_TIKTOK_VERIFY_FILE_NAME: 'tiktok.html', APP_TIKTOK_VERIFY_FILE_CONTENT: 'x' })).toBeNull();
    expect(verificationFile({ APP_TIKTOK_VERIFY_FILE_NAME: 'tiktok.txt', APP_TIKTOK_VERIFY_FILE_CONTENT: '' })).toBeNull();
    expect(verificationFile({ APP_TIKTOK_VERIFY_FILE_NAME: 'tiktok.txt', APP_TIKTOK_VERIFY_FILE_CONTENT: 'a\u0000b' })).toBeNull();
    expect(verificationFile({ APP_TIKTOK_VERIFY_FILE_NAME: 'tiktok.txt', APP_TIKTOK_VERIFY_FILE_CONTENT: 'x'.repeat(1025) })).toBeNull();
  });

  it('serves the file while TikTok posting is off, so the prefix can be verified first', async () => {
    const f = fixture();
    f.deps.postingOn = () => false;
    expect((await handleTikTokMedia(new Request(handed('tiktokSynthetic123.txt')), f.deps)).status).toBe(200);
  });
});

describe('TikTok media route: one approved video by a signed link (TT-D2)', () => {
  it('streams the approved video with no redirect, from a one-minute storage address TikTok never sees', async () => {
    const f = fixture();
    const name = nameOf(await linkFor());
    const res = await handleTikTokMedia(new Request(handed(name)), f.deps);
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('content-length')).toBe(String(VIDEO.byteLength));
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(res.headers.get('etag')).toBe('"etag-1"');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(VIDEO);
    expect(f.reads).toEqual([`files:${row.id}`]);
    expect(f.signs).toEqual([['test', 'approved/video.mp4', STORAGE_OPEN_SECONDS]]);
    expect(STORAGE_OPEN_SECONDS).toBe(60);
    expect(f.downloads).toEqual([{ url: SIGNED, range: null }]);
  });

  it('opens the same link by its path, as Vercel may hand the function the downloader\'s own address', async () => {
    const f = fixture();
    const url = await linkFor();
    expect((await handleTikTokMedia(new Request(url), f.deps)).status).toBe(200);
  });

  it('passes one byte range on and answers with the part', async () => {
    const f = fixture();
    const res = await handleTikTokMedia(new Request(handed(nameOf(await linkFor())), { headers: { Range: 'bytes=10-19' } }), f.deps);
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe(`bytes 10-19/${VIDEO.byteLength}`);
    expect(res.headers.get('content-length')).toBe('10');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(VIDEO.slice(10, 20));
    expect(f.downloads[0]!.range).toBe('bytes=10-19');
  });

  it('sends the whole file for several ranges or a malformed one', async () => {
    for (const range of ['bytes=0-1,4-5', 'bytes=5-1', 'items=0-1', 'bytes=-']) {
      const f = fixture();
      const res = await handleTikTokMedia(new Request(handed(nameOf(await linkFor())), { headers: { Range: range } }), f.deps);
      expect(res.status).toBe(200);
      expect(f.downloads[0]!.range).toBeNull();
    }
    expect(singleRange('bytes=0-')).toBe('bytes=0-');
    expect(singleRange('bytes=-500')).toBe('bytes=-500');
    expect(singleRange(null)).toBeNull();
  });

  it('answers HEAD with the whole file\'s length and no body', async () => {
    const f = fixture();
    const res = await handleTikTokMedia(new Request(handed(nameOf(await linkFor())), { method: 'HEAD' }), f.deps);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe(String(VIDEO.byteLength));
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(await res.text()).toBe('');
    expect(f.downloads[0]!.range).toBe('bytes=0-0');
  });

  it('passes on a range the file cannot satisfy', async () => {
    const f = fixture({ upstream: () => new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */64' } }) });
    const res = await handleTikTokMedia(new Request(handed(nameOf(await linkFor())), { headers: { Range: 'bytes=100-200' } }), f.deps);
    expect(res.status).toBe(416);
    expect(res.headers.get('content-range')).toBe('bytes */64');
  });
});

describe('TikTok media route: refusals', () => {
  async function refused(name: string | Promise<string>, f = fixture(), init?: RequestInit) {
    const res = await handleTikTokMedia(new Request(handed(await name), init), f.deps);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('Not available');
    expect(f.signs).toEqual([]);
    expect(f.downloads).toEqual([]);
    return f;
  }

  it('refuses an expired link, and one that claims to live longer than links do, before reading the file', async () => {
    const expired = await refused(nameOf(await linkFor(approved, NOW - 5401)));
    expect(expired.reads).toEqual([]);
    const tooLong = await refused(nameOf(await linkFor(approved, NOW + 600)));
    expect(tooLong.reads).toEqual([]);
  });

  it('refuses every link while TikTok posting is off on the deployment', async () => {
    const f = fixture();
    f.deps.postingOn = () => false;
    await refused(nameOf(await linkFor()), f);
    expect(f.reads).toEqual([]);
  });

  it('refuses a changed signature, file id or expiry', async () => {
    const [id, expiry, signature] = nameOf(await linkFor()).split('.') as [string, string, string];
    await refused(`${id}.${expiry}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`);
    await refused(`00000000-0000-4000-8000-000000000009.${expiry}.${signature}`);
    await refused(`${id}.${Number(expiry) - 1}.${signature}`);
  });

  it('refuses a link once its file is archived, moved, replaced or retyped', async () => {
    const name = nameOf(await linkFor());
    await refused(name, fixture({ file: null }));
    await refused(name, fixture({ file: { ...row, archived_at: '2026-11-29T10:00:00Z' } }));
    await refused(name, fixture({ file: { ...row, storage_path: 'approved/other.mp4' } }));
    await refused(name, fixture({ file: { ...row, size_bytes: '65' } }));
    await refused(name, fixture({ file: { ...row, content_etag: '"etag-2"' } }));
    await refused(name, fixture({ file: { ...row, mime_type: 'video/webm' } }));
  });

  it('serves no file TikTok would not take, even with a matching signature', async () => {
    const page = { ...approved, mimeType: 'text/html' };
    const signature = await signTikTokMedia(env.APP_CONNECT_STATE_SECRET, env.APP_PROJECT_REF, NOW + 600, page);
    await refused(`${approved.fileId}.${NOW + 600}.${signature}`, fixture({ file: { ...row, mime_type: 'text/html' } }));
  });

  it('refuses a link made for another company\'s deployment, or with another secret', async () => {
    const elsewhere = await tiktokMediaUrl(approved, { env: { ...env, APP_PROJECT_REF: 'otherprojectref00001' }, nowSeconds: NOW });
    await refused(nameOf(elsewhere));
    const otherSecret = await tiktokMediaUrl(approved, { env: { ...env, APP_CONNECT_STATE_SECRET: 'another-secret' }, nowSeconds: NOW });
    await refused(nameOf(otherSecret));
    const unsigned = fixture();
    unsigned.deps.env = { ...env, APP_CONNECT_STATE_SECRET: '' };
    await refused(nameOf(await linkFor()), unsigned);
  });

  it('opens nothing at any other path or name', async () => {
    const f = fixture();
    for (const url of [
      'https://app.invalid/api/tiktok-media', 'https://app.invalid/api/tiktok-media/', 'https://app.invalid/api/tiktok-media/a/b',
      'https://app.invalid/api/tiktok-media/..%2Fsecret', handed('../secret'), handed('approved/video.mp4'), handed('tiktok.html'),
      'https://app.invalid/api/tiktok-mediax?f=tiktokSynthetic123.txt',
    ]) {
      const res = await handleTikTokMedia(new Request(url), f.deps);
      expect(res.status, url).toBe(404);
    }
    expect(f.reads).toEqual([]);
    // The path wins over a visitor's own f.
    expect(requestedName(new URL('https://app.invalid/api/tiktok-media/tiktokSynthetic123.txt?f=other.txt'))).toBe('tiktokSynthetic123.txt');
  });

  it('takes GET and HEAD only', async () => {
    const res = await handleTikTokMedia(new Request(handed('tiktokSynthetic123.txt'), { method: 'POST', body: 'x' }), fixture().deps);
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD');
  });

  it('says not available when storage no longer has the file, and temporarily unavailable when storage fails', async () => {
    const name = nameOf(await linkFor());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const status of [400, 404]) {
      const res = await handleTikTokMedia(new Request(handed(name)), fixture({ upstream: () => new Response('{}', { status }) }).deps);
      expect(res.status).toBe(404);
    }
    expect((await handleTikTokMedia(new Request(handed(name)), fixture({ upstream: () => new Response('{}', { status: 500 }) }).deps)).status).toBe(502);
    expect((await handleTikTokMedia(new Request(handed(name)), fixture({ upstream: () => { throw new Error('reset'); } }).deps)).status).toBe(502);
    expect((await handleTikTokMedia(new Request(handed(name)), fixture({ signError: true }).deps)).status).toBe(502);
    expect((await handleTikTokMedia(new Request(handed(name)), fixture({ readError: true }).deps)).status).toBe(502);
  });
});

describe('TikTok media route on Vercel\'s Node runtime', () => {
  let server: Server | undefined;
  afterEach(async () => { await new Promise<void>(resolve => (server ? server.close(() => resolve()) : resolve())); server = undefined; });

  async function serve(handler: (req: Request) => Promise<Response>) {
    server = createServer(streamingNodeRoute(handler));
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    return (server.address() as AddressInfo).port;
  }

  function call(port: number, path: string, method = 'GET', headers: Record<string, string> = {}) {
    return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, path, method, headers: { Host: 'app.invalid', ...headers } }, res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(chunk as Buffer));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on('error', reject);
      req.end();
    });
  }

  it('streams the answer through, with its status and headers', async () => {
    const f = fixture();
    const name = nameOf(await linkFor());
    const port = await serve(req => handleTikTokMedia(req, f.deps));
    const whole = await call(port, `/api/tiktok-media?f=${name}`);
    expect(whole.status).toBe(200);
    expect(whole.headers['content-type']).toBe('video/mp4');
    expect(new Uint8Array(whole.body)).toEqual(VIDEO);
    const part = await call(port, `/api/tiktok-media/${name}`, 'GET', { Range: 'bytes=0-3' });
    expect(part.status).toBe(206);
    expect(new Uint8Array(part.body)).toEqual(VIDEO.slice(0, 4));
    const head = await call(port, `/api/tiktok-media/${name}`, 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers['content-length']).toBe(String(VIDEO.byteLength));
    expect(head.body.byteLength).toBe(0);
  });

  it('refuses other methods before reading anything', async () => {
    const handler = vi.fn(async () => new Response('unexpected'));
    const port = await serve(handler);
    const res = await call(port, '/api/tiktok-media?f=x', 'DELETE');
    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe('GET, HEAD');
    expect(handler).not.toHaveBeenCalled();
  });

  it('streams a large answer in parts rather than holding it', async () => {
    const chunk = new Uint8Array(256 * 1024).fill(7);
    let sent = 0;
    const port = await serve(async () => new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 16) { controller.close(); return; }
        sent += 1;
        controller.enqueue(chunk);
      },
    }), { status: 200, headers: { 'Content-Type': 'video/mp4' } }));
    const res = await call(port, '/api/tiktok-media?f=x');
    expect(res.status).toBe(200);
    expect(res.body.byteLength).toBe(16 * chunk.byteLength);
  });
});
