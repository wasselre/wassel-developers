import { describe, expect, it } from 'vitest';
import middleware from '../../../middleware';
import { moduleForApiPath } from '../modules/manifest';
import { apiPathEnabled } from './policy';
import { isTikTokMediaUrl, tiktokMediaPathEnabled, tiktokMediaPrefix } from './tiktokMedia';

// The test deployment's APP_ORIGIN is https://app.invalid (vite.config.ts FAKE_DEPLOYMENT).
const rewriteOf = (res: Response) => {
  const to = res.headers.get('x-middleware-rewrite');
  return to ? new URL(to) : null;
};

describe('TikTok media address (TT-D2)', () => {
  it('serves the route and single names under it, nothing deeper or beside it', () => {
    for (const path of ['/api/tiktok-media', '/api/tiktok-media/tiktokAbc123.txt', `/api/tiktok-media/00000000-0000-4000-8000-000000000008.1795003600.${'A'.repeat(43)}`]) {
      expect(tiktokMediaPathEnabled(path), path).toBe(true);
      expect(apiPathEnabled(path), path).toBe(true);
    }
    for (const path of ['/api/tiktok-media/', '/api/tiktok-media/a/b', '/api/tiktok-media/a%2Fb', '/api/tiktok-mediax', '/api/tiktok-media-x/a', '/api/tiktok-media/a b']) {
      expect(tiktokMediaPathEnabled(path), path).toBe(false);
    }
    expect(tiktokMediaPathEnabled('/api/tiktok-media', { enabled: false })).toBe(false);
  });

  it('belongs to social publishing, as the posts it serves do', () => {
    expect(moduleForApiPath('/api/tiktok-media')).toBe('social_publishing');
    expect(moduleForApiPath('/api/tiktok-media/tiktokAbc123.txt')).toBe('social_publishing');
  });

  it('names the prefix TikTok verifies for a deployment', () => {
    expect(tiktokMediaPrefix('https://test.app.example')).toBe('https://test.app.example/api/tiktok-media/');
    expect(tiktokMediaPrefix('https://test.app.example/')).toBe('https://test.app.example/api/tiktok-media/');
  });

  it('accepts only https addresses under this deployment\'s own prefix', () => {
    const origin = 'https://app.invalid';
    expect(isTikTokMediaUrl('https://app.invalid/api/tiktok-media/x.y.z', origin)).toBe(true);
    for (const url of [
      'https://app.invalid/api/tiktok-media/', 'https://app.invalid/api/tiktok-media/a/b', 'https://app.invalid/api/tiktok-media/x?y=1',
      'https://app.invalid/api/tiktok-media/x#y', 'http://app.invalid/api/tiktok-media/x', 'https://other.invalid/api/tiktok-media/x',
      'https://user:pass@app.invalid/api/tiktok-media/x', 'https://app.invalid.evil/api/tiktok-media/x', 'not a url', 42,
    ]) expect(isTikTokMediaUrl(url, origin), String(url)).toBe(false);
    expect(isTikTokMediaUrl('https://app.invalid/api/tiktok-media/x', null)).toBe(false);
  });

  it('hands one name to the route function and drops anything the downloader adds', () => {
    const to = rewriteOf(middleware(new Request('https://app.invalid/api/tiktok-media/tiktokAbc123.txt?f=other.txt&x=1')))!;
    expect(to.pathname).toBe('/api/tiktok-media');
    expect(to.host).toBe('app.invalid');
    expect([...to.searchParams.entries()]).toEqual([['f', 'tiktokAbc123.txt']]);
    const name = `00000000-0000-4000-8000-000000000008.1795003600.${'A'.repeat(43)}`;
    expect(rewriteOf(middleware(new Request(`https://app.invalid/api/tiktok-media/${name}`, { method: 'HEAD', headers: { Range: 'bytes=0-1' } })))!.searchParams.get('f')).toBe(name);
  });

  it('refuses deeper paths at the edge, and keeps the route off a company\'s own domain', () => {
    const deeper = middleware(new Request('https://app.invalid/api/tiktok-media/a/b'));
    expect(deeper.status).toBe(503);
    expect(rewriteOf(deeper)).toBeNull();
    expect(middleware(new Request('https://example.sa/api/tiktok-media/tiktokAbc123.txt')).status).toBe(404);
    // The route itself passes straight on to its function.
    expect(middleware(new Request('https://app.invalid/api/tiktok-media?f=tiktokAbc123.txt')).headers.get('x-middleware-next')).toBe('1');
  });
});
