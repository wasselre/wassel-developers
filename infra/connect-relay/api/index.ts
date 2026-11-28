import { isRelayPlatform, verifyRelayState } from './state.js';

// Pinned to Mumbai, where every company's server and database already run. Unpinned, Vercel runs an Edge
// function in whichever of its regions is closest to the caller, and Meta's data-handling answers would have
// to name every country Vercel has a region in.
export const config = { runtime: 'edge', regions: ['bom1'] };

function plainPage(status: number): Response {
  const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>تعذر إكمال الربط</title></head><body><main><h1>تعذر إكمال الربط</h1><p>ارجع إلى وصل وابدأ ربط الحساب من جديد.</p><section lang="en" dir="ltr"><h2>Connection could not be completed</h2><p>Return to Wassel and start the account connection again.</p></section></main></body></html>';
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function canonicalOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash || value !== url.origin) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function relayOriginAllowed(origin: string, allowedOrigins = ''): boolean {
  const canonical = canonicalOrigin(origin);
  if (!canonical) return false;
  if (/^https:\/\/[a-z0-9-]+\.app\.wassel\.re$/.test(canonical)) return true;
  return allowedOrigins.split(',').some(value => {
    const trimmed = value.trim();
    return trimmed.length > 0 && canonicalOrigin(trimmed) === canonical;
  });
}

async function xStateCookieName(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return `__Host-wassel-x-ads-${hash}`;
}

function xToken(url: URL): string | null {
  const denied = url.searchParams.get('denied');
  const token = url.searchParams.get('oauth_token');
  const verifier = url.searchParams.get('oauth_verifier');
  if (url.searchParams.has('denied') ? (!denied || url.searchParams.has('oauth_token') || url.searchParams.has('oauth_verifier')) : (!token || !verifier)) return null;
  if ([denied, token, verifier].some(value => value && value.length > 2048)) return null;
  return denied ?? token;
}

export async function connectRelayHandler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return plainPage(405);
  if (process.env.APP_CONNECT_ENABLED !== 'true' || !process.env.APP_CONNECT_STATE_SECRET) return plainPage(503);
  try {
    const requestUrl = new URL(req.url);
    if (requestUrl.pathname === '/start/x_ads') {
      if ([...requestUrl.searchParams.keys()].some(key => !['state', 'oauth_token'].includes(key) || requestUrl.searchParams.getAll(key).length !== 1)) return plainPage(400);
      const serialized = requestUrl.searchParams.get('state') ?? '';
      const token = requestUrl.searchParams.get('oauth_token');
      if (!token || token.length > 2048) return plainPage(400);
      const state = await verifyRelayState(serialized, process.env.APP_CONNECT_STATE_SECRET, 'x_ads');
      if (!relayOriginAllowed(state.origin, process.env.CONNECT_ALLOWED_ORIGINS ?? '')) return plainPage(400);
      const authorization = new URL('https://api.x.com/oauth/authorize');
      authorization.searchParams.set('oauth_token', token);
      const ttl = Math.min(600, state.exp - Math.floor(Date.now() / 1000));
      return new Response(null, { status: 302, headers: {
        Location: authorization.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'Set-Cookie': `${await xStateCookieName(token)}=${serialized}; Max-Age=${ttl}; Path=/; Secure; HttpOnly; SameSite=Lax`,
      } });
    }
    const match = /^\/callback\/([^/]+)$/.exec(requestUrl.pathname);
    if (!match || !isRelayPlatform(match[1])) return plainPage(404);
    const platform = match[1];
    let serialized: string;
    let xCookieName: string | undefined;
    if (platform === 'x_ads') {
      if ([...requestUrl.searchParams.keys()].some(key => !['oauth_token', 'oauth_verifier', 'denied'].includes(key) || requestUrl.searchParams.getAll(key).length !== 1)) return plainPage(400);
      const token = xToken(requestUrl);
      if (!token) return plainPage(400);
      xCookieName = await xStateCookieName(token);
      const cookies = (req.headers.get('Cookie') ?? '').split(';').map(value => value.trim()).filter(value => value.startsWith(`${xCookieName}=`));
      if (cookies.length !== 1) return plainPage(400);
      serialized = cookies[0]!.slice(xCookieName.length + 1);
    } else {
      if (requestUrl.searchParams.getAll('state').length !== 1) return plainPage(400);
      serialized = requestUrl.searchParams.get('state') ?? '';
    }
    const state = await verifyRelayState(serialized, process.env.APP_CONNECT_STATE_SECRET, platform);
    if (!relayOriginAllowed(state.origin, process.env.CONNECT_ALLOWED_ORIGINS ?? '')) return plainPage(400);

    if (platform === 'x_ads') {
      const keys=[...requestUrl.searchParams.keys()];
      if(keys.some(key=>!['oauth_token','oauth_verifier','denied'].includes(key)||requestUrl.searchParams.getAll(key).length!==1))return plainPage(400);
      const denied=requestUrl.searchParams.get('denied');
      const token=requestUrl.searchParams.get('oauth_token'),verifier=requestUrl.searchParams.get('oauth_verifier');
      if(denied ? (!denied||!!token||!!verifier) : (!token||!verifier))return plainPage(400);
      if([denied,token,verifier].some(value=>value&&value.length>2048))return plainPage(400);
      const destination=new URL('/api/connect/callback',state.origin);
      destination.searchParams.set('platform','x_ads');destination.searchParams.set('state',serialized);
      if(denied)destination.searchParams.set('denied',denied);
      else {destination.searchParams.set('oauth_token',token!);destination.searchParams.set('oauth_verifier',verifier!);}
      return new Response(null,{status:302,headers:{Location:destination.href,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
        'Set-Cookie':`${xCookieName}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax`}});
    }

    // TikTok's advertiser redirect carries both `code` and `auth_code`; its docs say to exchange `auth_code`
    // (docs/marketing/platforms/tiktok.md §3.2), so only that one is forwarded for tiktok_ads.
    const codeName = platform === 'tiktok_ads' ? 'auth_code' : 'code';
    const codes = requestUrl.searchParams.getAll(codeName);
    const errors = requestUrl.searchParams.getAll('error');
    if (codes.length > 1 || errors.length > 1 || (codes.length === 0 && errors.length === 0) || (codes.length === 1 && errors.length === 1)) return plainPage(400);
    const code = codes[0] ?? '';
    if (codes.length === 1 && (!code || code.length > 8192)) return plainPage(400);
    const providerError = errors[0] ?? '';
    if (errors.length === 1 && (!providerError || providerError.length > 256)) return plainPage(400);

    const destination = new URL('/api/connect/callback', state.origin);
    destination.searchParams.set('platform', platform);
    destination.searchParams.set('state', serialized);
    if (code) destination.searchParams.set(codeName, code);
    if (providerError) {
      destination.searchParams.set('error', providerError);
      for (const name of ['error_reason', 'error_description']) {
        const values = requestUrl.searchParams.getAll(name);
        if (values.length > 1 || (values[0] ?? '').length > 1024) return plainPage(400);
        if (values[0]) destination.searchParams.set(name, values[0]);
      }
    }
    return new Response(null, {
      status: 302,
      headers: { Location: destination.toString(), 'Cache-Control': 'no-store' },
    });
  } catch {
    return plainPage(400);
  }
}

export default connectRelayHandler;
