import { describe, expect, it } from 'vitest';
import middleware, { config } from '../../../middleware';

// The test deployment's APP_ORIGIN is https://app.invalid (vite.config.ts FAKE_DEPLOYMENT).
const rewriteOf = (res: Response) => {
  const to = res.headers.get('x-middleware-rewrite');
  return to ? new URL(to) : null;
};

describe('company website routing', () => {
  it('rewrites a company domain to the site, keeping the ad tags', () => {
    const to = rewriteOf(middleware(new Request('https://example.sa/ar/projects/tower-52?utm_source=meta')))!;
    expect(to.pathname).toBe('/api/site');
    expect(to.host).toBe('example.sa');
    expect(to.searchParams.get('__site')).toBe('/ar/projects/tower-52');
    expect(to.searchParams.get('utm_source')).toBe('meta');
    expect(to.searchParams.get('__base')).toBeNull();
  });

  it('never lets a visitor set the internal parameters', () => {
    const to = rewriteOf(middleware(new Request('https://example.sa/ar?__base=/site&__site=/evil')))!;
    expect(to.searchParams.get('__site')).toBe('/ar');
    expect(to.searchParams.get('__base')).toBeNull();
  });

  it('keeps the app\'s API off a company domain, except the form endpoint', async () => {
    expect(middleware(new Request('https://example.sa/api/version')).status).toBe(404);
    expect(middleware(new Request('https://example.sa/api/whatsapp/session')).status).toBe(404);
    const form = middleware(new Request('https://example.sa/api/site', { method: 'POST' }));
    expect(form.status).toBe(200);
    expect(form.headers.get('x-middleware-next')).toBe('1');
    expect(middleware(new Request('https://example.sa/brand/fonts/Tajawal-Bold.woff2')).headers.get('x-middleware-next')).toBe('1');
  });

  it('serves the staff preview under /site on the app address, and the app everywhere else', () => {
    const to = rewriteOf(middleware(new Request('https://app.invalid/site/en/projects?x=1')))!;
    expect(to.searchParams.get('__site')).toBe('/en/projects');
    expect(to.searchParams.get('__base')).toBe('/site');
    expect(rewriteOf(middleware(new Request('https://app.invalid/site')))!.searchParams.get('__site')).toBe('/');
    expect(middleware(new Request('https://app.invalid/sales-workspace')).headers.get('x-middleware-next')).toBe('1');
    expect(middleware(new Request('https://app.invalid/sitemap')).headers.get('x-middleware-next')).toBe('1');
    expect(middleware(new Request('https://wd-test-wassel1.vercel.app/m')).headers.get('x-middleware-next')).toBe('1');
  });

  it('runs on every path but the app\'s built files and the fonts', () => {
    const [matcher] = config.matcher;
    const pattern = new RegExp(`^${matcher!.replace('(?!assets/|brand/fonts/).*', '(?!assets/|brand/fonts/).*')}$`);
    expect(pattern.test('/ar/projects/x')).toBe(true);
    expect(pattern.test('/api/site')).toBe(true);
    expect(pattern.test('/assets/index-abc.js')).toBe(false);
    expect(pattern.test('/brand/fonts/Tajawal-Medium.woff2')).toBe(false);
  });
});
