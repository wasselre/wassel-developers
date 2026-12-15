import { next, rewrite } from '@vercel/functions';
import { apiPathEnabled, deploymentBound, UNBOUND_RESPONSE } from './src/lib/isolation/policy.js';
import { isAppHost, isSiteStaticPath, PREVIEW_BASE, SITE_BASE_PARAM, SITE_PATH_PARAM } from './src/lib/site/host.js';
import { TIKTOK_MEDIA_ROUTE } from './src/lib/isolation/tiktokMedia.js';
import { campaignLinkCode, isCampaignLinkPath } from './src/lib/isolation/campaignLinks.js';

/** The company website (docs/website.md): one of its pages, rendered by /api/site. */
function sitePage(url: URL, preview: boolean): Response {
  const target = new URL('/api/site', url);
  url.searchParams.forEach((value, key) => {
    if (key !== SITE_PATH_PARAM && key !== SITE_BASE_PARAM) target.searchParams.append(key, value);
  });
  target.searchParams.set(SITE_PATH_PARAM, preview ? url.pathname.slice(PREVIEW_BASE.length) || '/' : url.pathname);
  if (preview) target.searchParams.set(SITE_BASE_PARAM, PREVIEW_BASE);
  return rewrite(target);
}

/**
 * TikTok downloads a video, or reads its verification file, by one name under /api/tiktok-media/ (TT-D2):
 * one function serves them, with the name in f. Nothing the downloader adds to the address is passed on.
 */
function tiktokMedia(url: URL): Response {
  const target = new URL(TIKTOK_MEDIA_ROUTE, url);
  target.searchParams.set('f', url.pathname.slice(TIKTOK_MEDIA_ROUTE.length + 1));
  return rewrite(target);
}

export default function middleware(request: Request) {
  let url = new URL(request.url);
  let path = url.pathname;
  // A printed campaign code (/c/<code>, docs/marketing/campaigns.md) is served by /api/campaign-link on the app's
  // address, through the same capability checks as any /api path. Only the code is passed on, never the query; an
  // address in /c/ that is not a code goes there too, with no code, and is answered 404.
  const linkPath = isAppHost(url.hostname, process.env.APP_ORIGIN) && isCampaignLinkPath(path);
  if (linkPath) {
    url = new URL(`/api/campaign-link?code=${campaignLinkCode(path) ?? ''}`, url);
    path = url.pathname;
  }
  if (!isAppHost(url.hostname, process.env.APP_ORIGIN)) {
    // A company's own domain shows only its site: the pages, the form endpoint and the fonts.
    if (isSiteStaticPath(path)) return next();
    if (path !== '/api/site') return path.startsWith('/api/') ? new Response('Not found', { status: 404 }) : sitePage(url, false);
  } else if (path === PREVIEW_BASE || path.startsWith(`${PREVIEW_BASE}/`)) {
    return sitePage(url, true);
  } else if (!path.startsWith('/api/')) {
    return next();
  }
  // Share the capability boundary with Node handlers using native ESM imports.
  // Enabled routes continue to their authenticated handlers; version stays public.
  if (path !== '/api/version' && !deploymentBound()) return Response.json(UNBOUND_RESPONSE, { status: 503 });
  if (!apiPathEnabled(path)) {
    return Response.json({ error: 'This capability is disabled for this deployment.', code: 'CAPABILITY_DISABLED' }, { status: 503 });
  }
  if (path.startsWith(`${TIKTOK_MEDIA_ROUTE}/`)) return tiktokMedia(url);
  if (linkPath) return rewrite(url);
  if (path !== '/api/version') return next();
  const raw = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.APP_COMMIT_SHA ?? '').trim();
  return Response.json({
    sha: raw && !/^0+$/.test(raw) ? raw.slice(0, 12) : 'unknown',
    deployedAt: process.env.VERCEL_DEPLOYMENT_CREATED_AT ?? process.env.APP_DEPLOYED_AT ?? null,
  }, { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', 'CDN-Cache-Control': 'no-store' } });
}

// Every path but the app's built files and the fonts: a company domain's pages need the
// middleware too. The app's own pages pass straight through (next()).
export const config = { matcher: ['/((?!assets/|brand/fonts/).*)'] };
